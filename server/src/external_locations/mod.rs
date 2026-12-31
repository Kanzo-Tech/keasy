//! External locations: a path in object storage, the storage credential that
//! reaches it, and who reads and writes files there. Nothing here opens one:
//! every credential is the storage service's, vended for one request as the
//! location's storage credential.

pub mod grants;
pub mod managed;
pub mod persistence;
pub mod probe;

use crate::authentication::permission::{Authorized, Kind};
use crate::authentication::role::{Caller, Role};
use crate::database::Tx;
use crate::domain::{
    Actor, Cloud, ExternalLocationView, Provenance, ResourceName, StorageLocation, StoreKind,
};
use crate::error::{Refusal, ServerCode};
use crate::storage_client::{Asker, Reach};
pub use persistence::Holder;

/// Whose grants count when `caller` reads a location.
pub fn holder(caller: &Caller) -> Holder<'_> {
    Holder {
        sub: &caller.user_id,
        member: caller.holds(Role::Member),
    }
}

fn not_found() -> Refusal {
    Refusal::new(ServerCode::LocationNotFound, "No such external location")
}

/// The location `name`, as `holder` holds it, or 404.
pub async fn named(
    tx: &mut Tx,
    holder: Holder<'_>,
    name: &str,
) -> Result<ExternalLocationView, Refusal> {
    persistence::get(tx, holder, name)
        .await?
        .ok_or_else(not_found)
}

/// Refuse a URL that shares a prefix with another location's — Unity
/// Catalog's rule that external locations never overlap. With it, every
/// object has at most one location over it, and one set of grants.
async fn disjoint(tx: &mut Tx, mine: &StorageLocation, name: Option<&str>) -> Result<(), Refusal> {
    let mut overlapping = Vec::new();
    for other in persistence::list(tx, Holder::NOBODY)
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
            "{mine} overlaps the location of {}: a prefix belongs to one external location",
            overlapping.join(", ")
        ),
        overlapping,
    ))
}

/// Whether [`save`] keeps what it checked. A dry run answers as the save
/// would, every refusal included, and rolls the write back — Kubernetes'
/// `dryRun`.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Commit {
    Store,
    DryRun,
}

/// What a save writes over: a new location its creator may create, or a
/// stored one its caller may manage.
pub enum Over<'a> {
    New(&'a Authorized<Kind>),
    Stored(Authorized<&'a ExternalLocationView>),
}

impl Over<'_> {
    fn name(&self) -> Option<&str> {
        match self {
            Over::New(_) => None,
            Over::Stored(stored) => Some(&stored.object().name),
        }
    }
}

/// The cloud a URL is in.
fn cloud_of(location: &StorageLocation) -> Cloud {
    match location.kind() {
        StoreKind::S3 => Cloud::Aws,
        StoreKind::Azure => Cloud::Azure,
        StoreKind::Gcs => Cloud::Gcp,
    }
}

/// What opens `location`: its URL and its credential's identity.
pub async fn reach(tx: &mut Tx, location: &ExternalLocationView) -> Result<Reach, Refusal> {
    let credential = crate::credentials::persistence::get(tx, &location.credential)
        .await?
        .ok_or_else(|| {
            Refusal::invalid_field(
                "credential",
                format!("no storage credential is named {:?}", location.credential),
            )
        })?;
    let url = self::location(location)?;
    if credential.cloud != cloud_of(&url) {
        return Err(Refusal::field(
            ServerCode::StoreUndeclared,
            "url",
            format!(
                "{url} is not in {}, the cloud of {:?}",
                credential.cloud.as_ref(),
                credential.name
            ),
        ));
    }
    Ok(Reach {
        location: url,
        identity: credential.identity,
    })
}

/// Check, test and store `location` over `over`. A location that does not
/// pass its test is not stored. The URL is stored in its canonical form,
/// which is the form every reader expands. A dry run answers as the save
/// would, every refusal included, and leaves the transaction as it found it.
pub async fn save(
    tx: &mut Tx,
    over: Over<'_>,
    mut location: ExternalLocationView,
    by: &Actor,
    tester: Option<Asker<'_>>,
    commit: Commit,
) -> Result<ExternalLocationView, Refusal> {
    ResourceName::parse(&location.name).map_err(|e| Refusal::invalid_field("name", e))?;
    let canonical =
        StorageLocation::parse(&location.url).map_err(|e| Refusal::invalid_field("url", e))?;
    location.url = canonical.to_string();
    if location.read_only && location.managed {
        return Err(Refusal::invalid_field(
            "read_only",
            "the managed storage is where graphs are written: it cannot be read-only",
        ));
    }
    let reach = reach(tx, &location).await?;
    disjoint(tx, &canonical, over.name()).await?;
    if let Some(asker) = tester {
        let report = probe::location(asker, &reach, location.read_only).await?;
        if !report.passed() {
            return Err(Refusal::probe_failed(report.failures()));
        }
        location.validation = Some(report.taken_by(by));
    }

    if commit == Commit::DryRun {
        sqlx::query("SAVEPOINT dry_run")
            .execute(&mut **tx)
            .await
            .map_err(crate::database::DbError::from)?;
    }
    let written = match over {
        Over::New(may) => persistence::insert(tx, may, &location, by).await,
        Over::Stored(stored) => persistence::update(tx, stored, &location, by).await,
    };
    let saved = match written {
        Ok(()) => persistence::get(tx, Holder::NOBODY, &location.name)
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
    saved?.ok_or_else(not_found)
}

/// What a new location is: its name, URL, credential and whether it is
/// read-only.
pub struct Proposed {
    pub name: String,
    pub url: String,
    pub credential: String,
    pub read_only: bool,
    pub comment: Option<String>,
}

pub async fn create(
    tx: &mut Tx,
    may: &Authorized<Kind>,
    proposed: Proposed,
    by: &Actor,
    tester: Option<Asker<'_>>,
    commit: Commit,
) -> Result<ExternalLocationView, Refusal> {
    let location = ExternalLocationView {
        name: proposed.name,
        url: proposed.url,
        credential: proposed.credential,
        read_only: proposed.read_only,
        managed: false,
        comment: proposed.comment,
        owner: by.as_owner(),
        provenance: Provenance::created(by.clone()),
        validation: None,
        can: Default::default(),
        granted: Default::default(),
    };
    save(tx, Over::New(may), location, by, tester, commit).await
}

/// A location's URL.
pub fn location(location: &ExternalLocationView) -> Result<StorageLocation, Refusal> {
    StorageLocation::parse(&location.url).map_err(Refusal::invalid)
}
