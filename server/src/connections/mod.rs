//! Connections: a storage location, by name. Nothing here opens one: every
//! credential is the storage service's, vended for one request.

pub mod persistence;
pub mod probe;

use crate::authentication::permission::{Authorized, Kind};
use crate::authentication::role::AccessToken;
use crate::database::Tx;
use crate::domain::{
    Actor, ConnectionView, Direction, Provenance, ResourceName, StorageLocation, StorageTarget,
};
use crate::error::{Refusal, ServerCode};
use crate::storage_client::StorageService;

/// The connection `name`, or 404.
pub async fn named(tx: &mut Tx, name: &str) -> Result<ConnectionView, Refusal> {
    persistence::get(tx, name)
        .await?
        .ok_or_else(|| Refusal::new(ServerCode::ConnectionNotFound, "No such connection"))
}

/// Refuse a storage location that shares a prefix with another connection's,
/// the sink's included — Unity Catalog's rule that external locations never
/// overlap. With it, every object has at most one connection over it, and a
/// source can never reach into the sink.
async fn disjoint(tx: &mut Tx, mine: &StorageLocation, name: Option<&str>) -> Result<(), Refusal> {
    let mut overlapping = Vec::new();
    for other in persistence::list(tx)
        .await?
        .iter()
        .filter(|o| Some(o.name.as_str()) != name)
    {
        if location(other)?.overlaps(mine) {
            overlapping.push(other.name.clone());
        }
    }
    if overlapping.is_empty() {
        return Ok(());
    }
    Err(Refusal::overlaps(
        format!(
            "{mine} overlaps the location of {}: a prefix belongs to one connection",
            overlapping.join(", ")
        ),
        overlapping,
    ))
}

/// Who checks a connection before it is stored: the person saving it, whose
/// token the storage service vends to. `None` stores it untested — what the
/// instance declares at boot, before anyone has signed in.
pub struct Prober<'a> {
    pub service: &'a StorageService,
    pub token: &'a AccessToken,
}

/// Whether [`save`] keeps what it checked. A dry run answers as the save
/// would, every refusal included, and rolls the write back — Kubernetes'
/// `dryRun`.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Commit {
    Store,
    DryRun,
}

/// What a save writes over: a new connection its creator may create, or a
/// stored one its caller may manage.
pub enum Over<'a> {
    New(&'a Authorized<Kind>),
    Stored(Authorized<&'a ConnectionView>),
}

impl Over<'_> {
    fn name(&self) -> Option<&str> {
        match self {
            Over::New(_) => None,
            Over::Stored(stored) => Some(&stored.object().name),
        }
    }
}

/// Check, probe and store `connection` over `over`. A connection that does not
/// validate is not stored. The URL is stored in its canonical form, which is
/// the form every reader expands. A dry run answers as the save would, every
/// refusal included, and leaves the transaction as it found it.
pub async fn save(
    tx: &mut Tx,
    over: Over<'_>,
    mut connection: ConnectionView,
    by: &Actor,
    prober: Option<Prober<'_>>,
    commit: Commit,
) -> Result<ConnectionView, Refusal> {
    ResourceName::parse(&connection.name).map_err(|e| Refusal::invalid_field("name", e))?;
    let canonical = StorageLocation::parse(&connection.target.url)
        .map_err(|e| Refusal::invalid_field("url", e))?;
    connection.target.url = canonical.to_string();
    if connection.target.uploads && connection.target.is_sink() {
        return Err(Refusal::invalid_field(
            "uploads",
            "a sink is written by its graphs, never uploaded to",
        ));
    }
    disjoint(tx, &canonical, over.name()).await?;
    if let Some(Prober { service, token }) = prober {
        let report = probe::connection(service, token, &connection.target).await?;
        if !report.passed() {
            return Err(Refusal::probe_failed(report.failures()));
        }
        connection.validation = Some(report.taken_by(by));
    }

    if commit == Commit::DryRun {
        sqlx::query("SAVEPOINT dry_run")
            .execute(&mut **tx)
            .await
            .map_err(crate::database::DbError::from)?;
    }
    let written = match over {
        Over::New(may) => persistence::insert(tx, may, &connection, by).await,
        Over::Stored(stored) => persistence::update(tx, stored, &connection, by).await,
    };
    let saved = match written {
        Ok(()) => persistence::get(tx, &connection.name)
            .await
            .map_err(Refusal::from),
        Err(e) => Err(e.into()),
    };
    if commit == Commit::DryRun {
        sqlx::query("ROLLBACK TO SAVEPOINT dry_run")
            .execute(&mut **tx)
            .await
            .map_err(crate::database::DbError::from)?;
    }
    saved?.ok_or_else(|| Refusal::new(ServerCode::ConnectionNotFound, "No such connection"))
}

pub async fn create(
    tx: &mut Tx,
    may: &Authorized<Kind>,
    name: String,
    target: StorageTarget,
    by: &Actor,
    prober: Option<Prober<'_>>,
    commit: Commit,
) -> Result<ConnectionView, Refusal> {
    let connection = ConnectionView {
        name,
        target,
        owner: by.as_owner(),
        provenance: Provenance::created(by.clone()),
        validation: None,
        can: Default::default(),
    };
    save(tx, Over::New(may), connection, by, prober, commit).await
}

/// A storage connection's location.
pub fn location(connection: &ConnectionView) -> Result<StorageLocation, Refusal> {
    StorageLocation::parse(&connection.target.url).map_err(Refusal::invalid)
}

/// The source connection `name`: what a member reads, and writes only where it
/// accepts uploads. The sink is reached only through its graphs.
pub async fn source(tx: &mut Tx, name: &str) -> Result<ConnectionView, Refusal> {
    let connection = persistence::get(tx, name)
        .await?
        .ok_or_else(|| Refusal::new(ServerCode::ConnectionNotFound, "No such connection"))?;
    if connection.target.direction != Direction::Source {
        return Err(Refusal::invalid(format!(
            "{name:?} is not a storage source"
        )));
    }
    Ok(connection)
}
