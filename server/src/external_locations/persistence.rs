//! The `external_locations` table: a name, a URL and the credential that
//! reaches it, and nothing that opens it.

use sqlx::Row;
use sqlx::postgres::PgRow;

use crate::authentication::permission::{Authorized, Files, Kind};
use crate::database::{
    DbError, DbResult, Tx, Violated, json_column_opt, owner_columns, provenance_columns, violated,
};
use crate::domain::{Actor, ExternalLocationView, ValidationReport};

/// Who a location is read for: whose grants count, and whether the Members'
/// do — a guest's never.
#[derive(Clone, Copy)]
pub struct Holder<'a> {
    pub sub: &'a str,
    pub member: bool,
}

impl Holder<'_> {
    /// Nobody: what bootstrap and the tests read with, where no grant matters.
    pub const NOBODY: Holder<'static> = Holder {
        sub: "",
        member: false,
    };
}

/// The columns, the location's managed flag, and the holder's privileges:
/// `$1` is their `sub`, `$2` whether they are a member.
const SELECT: &str = "
    SELECT l.name, l.url, l.credential, l.read_only, l.comment, l.owner, l.owner_name,
           l.created_by, l.created_by_name, l.created_at, l.updated_by, l.updated_by_name,
           l.updated_at, l.validation,
           EXISTS (SELECT 1 FROM workspaces w
                   WHERE w.id = l.workspace_id AND w.managed_location = l.name) AS managed,
           EXISTS (SELECT 1 FROM external_location_grants g
                   WHERE g.location = l.name AND g.privilege = 'read_files'
                     AND ((g.principal_kind = 'members' AND $2)
                          OR (g.principal_kind = 'person' AND g.principal_sub = $1))) AS read_files,
           EXISTS (SELECT 1 FROM external_location_grants g
                   WHERE g.location = l.name AND g.privilege = 'write_files'
                     AND ((g.principal_kind = 'members' AND $2)
                          OR (g.principal_kind = 'person' AND g.principal_sub = $1))) AS write_files
    FROM external_locations l";

fn row(r: &PgRow) -> sqlx::Result<ExternalLocationView> {
    Ok(ExternalLocationView {
        name: r.try_get("name")?,
        url: r.try_get("url")?,
        credential: r.try_get("credential")?,
        read_only: r.try_get("read_only")?,
        managed: r.try_get("managed")?,
        comment: r.try_get("comment")?,
        owner: owner_columns(r)?,
        provenance: provenance_columns(r)?,
        validation: json_column_opt(r, "validation")?,
        can: Default::default(),
        granted: Files {
            read: r.try_get("read_files")?,
            write: r.try_get("write_files")?,
            ..Files::default()
        },
    })
}

/// A write the schema refused is the caller's to fix, not a failure of the store.
fn refused(location: &ExternalLocationView, e: sqlx::Error) -> DbError {
    match violated(&e) {
        Some(Violated::Unique(_)) => DbError::AlreadyExists(format!(
            "an external location named {:?} exists already",
            location.name
        )),
        Some(Violated::ForeignKey) => DbError::Invalid(format!(
            "no storage credential is named {:?}",
            location.credential
        )),
        _ => e.into(),
    }
}

/// Store `location` as it stands, created by `by` and owned as
/// [`Actor::as_owner`] says, with READ FILES for the workspace's Members: a
/// location someone creates is usable at once (decided 31 Dec 2026), and an
/// Owner revokes it to restrict it.
pub async fn insert(
    tx: &mut Tx,
    _: &Authorized<Kind>,
    location: &ExternalLocationView,
    by: &Actor,
) -> DbResult<()> {
    let owner = by.as_owner();
    sqlx::query(
        "INSERT INTO external_locations
             (name, url, credential, read_only, comment, owner, owner_name, created_by,
              created_by_name, created_at, validation)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11)",
    )
    .bind(&location.name)
    .bind(&location.url)
    .bind(&location.credential)
    .bind(location.read_only)
    .bind(&location.comment)
    .bind(&owner.id)
    .bind(&owner.name)
    .bind(&by.id)
    .bind(&by.name)
    .bind(crate::domain::now_iso8601())
    .bind(
        location
            .validation
            .as_ref()
            .map(serde_json::to_value)
            .transpose()?,
    )
    .execute(&mut **tx)
    .await
    .map_err(|e| refused(location, e))?;
    sqlx::query(
        "INSERT INTO external_location_grants
             (location, principal_kind, privilege, granted_by, granted_by_name, granted_at)
         VALUES ($1, 'members', 'read_files', $2, $3, $4)",
    )
    .bind(&location.name)
    .bind(&by.id)
    .bind(&by.name)
    .bind(crate::domain::now_iso8601())
    .execute(&mut **tx)
    .await?;
    Ok(())
}

pub async fn get(
    tx: &mut Tx,
    holder: Holder<'_>,
    name: &str,
) -> DbResult<Option<ExternalLocationView>> {
    Ok(sqlx::query(&format!("{SELECT} WHERE l.name = $3"))
        .bind(holder.sub)
        .bind(holder.member)
        .bind(name)
        .try_map(|r: PgRow| row(&r))
        .fetch_optional(&mut **tx)
        .await?)
}

/// Every external location.
pub async fn list(tx: &mut Tx, holder: Holder<'_>) -> DbResult<Vec<ExternalLocationView>> {
    Ok(sqlx::query(&format!("{SELECT} ORDER BY l.name"))
        .bind(holder.sub)
        .bind(holder.member)
        .try_map(|r: PgRow| row(&r))
        .fetch_all(&mut **tx)
        .await?)
}

/// Replace the location `name` with `updated`. A rename cascades to its
/// grants, to the graphs that wrote under it and to the managed storage.
pub async fn update(
    tx: &mut Tx,
    name: Authorized<&ExternalLocationView>,
    updated: &ExternalLocationView,
    by: &Actor,
) -> DbResult<()> {
    sqlx::query(
        "UPDATE external_locations
         SET name = $1, url = $2, credential = $3, read_only = $4, comment = $5,
             updated_by = $6, updated_by_name = $7, updated_at = $8, validation = $9
         WHERE name = $10",
    )
    .bind(&updated.name)
    .bind(&updated.url)
    .bind(&updated.credential)
    .bind(updated.read_only)
    .bind(&updated.comment)
    .bind(&by.id)
    .bind(&by.name)
    .bind(crate::domain::now_iso8601())
    .bind(
        updated
            .validation
            .as_ref()
            .map(serde_json::to_value)
            .transpose()?,
    )
    .bind(&name.object().name)
    .execute(&mut **tx)
    .await
    .map_err(|e| refused(updated, e))?;
    Ok(())
}

pub async fn set_validation(
    tx: &mut Tx,
    location: Authorized<&ExternalLocationView>,
    report: &ValidationReport,
) -> DbResult<()> {
    sqlx::query("UPDATE external_locations SET validation = $1 WHERE name = $2")
        .bind(serde_json::to_value(report)?)
        .bind(&location.object().name)
        .execute(&mut **tx)
        .await?;
    Ok(())
}

/// Delete a location no graph wrote under and that is not the managed
/// storage, naming what holds it.
pub async fn delete(tx: &mut Tx, location: Authorized<&ExternalLocationView>) -> DbResult<()> {
    let name = &location.object().name;
    if location.object().managed {
        return Err(DbError::InUse {
            message: format!("{name:?} is the workspace's managed storage; move it first"),
            dependents: Vec::new(),
        });
    }
    let graphs: Vec<String> =
        sqlx::query_scalar("SELECT id FROM graphs WHERE location = $1 ORDER BY created_at")
            .bind(name)
            .fetch_all(&mut **tx)
            .await?;
    if !graphs.is_empty() {
        return Err(DbError::InUse {
            message: format!(
                "{} graph(s) wrote their output under {name:?}; delete them first",
                graphs.len()
            ),
            dependents: graphs,
        });
    }
    sqlx::query("DELETE FROM external_locations WHERE name = $1")
        .bind(name)
        .execute(&mut **tx)
        .await
        .map_err(|e| match violated(&e) {
            Some(Violated::ForeignKey) => DbError::InUse {
                message: format!("external location {name:?} is in use"),
                dependents: Vec::new(),
            },
            _ => e.into(),
        })?;
    Ok(())
}

#[cfg(test)]
pub(crate) mod tests {
    use super::*;
    use crate::authentication::permission::Authorized;
    use crate::database::scratch;
    use crate::domain::{AwsRole, Identity, Provenance};

    /// A credential and a read-write location `name` at `s3://b/{name}/`, made
    /// the managed storage: a fixture nobody tests.
    pub(crate) async fn seed_managed(tx: &mut Tx, name: &str) {
        if crate::credentials::persistence::get(tx, "cred")
            .await
            .unwrap()
            .is_some()
        {
            return seed_location(tx, name).await;
        }
        crate::credentials::persistence::insert(
            tx,
            &Authorized::new(Kind::Credential),
            "cred",
            &Identity::Aws(AwsRole {
                role_arn: "arn:aws:iam::1:role/r".into(),
                external_id: "x".into(),
                region: "us-east-1".into(),
                sts_endpoint: None,
                s3_endpoint: None,
            }),
            None,
            &user(),
        )
        .await
        .unwrap();
        seed_location(tx, name).await;
    }

    async fn seed_location(tx: &mut Tx, name: &str) {
        insert(
            tx,
            &Authorized::new(Kind::ExternalLocation),
            &location(name, &format!("s3://b/{name}/")),
            &user(),
        )
        .await
        .unwrap();
        super::super::managed::put(tx, Authorized::new(crate::workspaces::Settings), name, "")
            .await
            .unwrap();
    }

    pub(crate) fn location(name: &str, url: &str) -> ExternalLocationView {
        ExternalLocationView {
            name: name.into(),
            url: url.into(),
            credential: "cred".into(),
            read_only: false,
            managed: false,
            comment: None,
            owner: user(),
            provenance: Provenance::created(user()),
            validation: None,
            can: Default::default(),
            granted: Files::default(),
        }
    }

    pub(crate) fn user() -> Actor {
        Actor {
            id: "u-1".into(),
            name: "Ana Duarte".into(),
        }
    }

    /// A new location reads for every Member and for no guest, and a name is
    /// one location's.
    #[tokio::test]
    async fn a_new_location_reads_for_the_members() {
        let db = scratch::open().await;
        let acme = scratch::workspace(&db, "acme").await;
        let mut tx = scratch::tx(&db, acme, "u-1").await;
        seed_managed(&mut tx, "out").await;
        let member = get(
            &mut tx,
            Holder {
                sub: "u-9",
                member: true,
            },
            "out",
        )
        .await
        .unwrap()
        .unwrap();
        assert!(member.granted.read && !member.granted.write && member.managed);
        let guest = get(
            &mut tx,
            Holder {
                sub: "u-9",
                member: false,
            },
            "out",
        )
        .await
        .unwrap()
        .unwrap();
        assert!(!guest.granted.read);
        let again = insert(
            &mut tx,
            &Authorized::new(Kind::ExternalLocation),
            &location("out", "s3://b/else/"),
            &user(),
        )
        .await
        .unwrap_err();
        assert!(matches!(again, DbError::AlreadyExists(_)), "{again}");
    }

    /// Two workspaces each have their own locations, and their own names.
    #[tokio::test]
    async fn names_are_per_workspace() {
        let db = scratch::open().await;
        for alias in ["acme", "globex"] {
            let ws = scratch::workspace(&db, alias).await;
            let mut tx = scratch::tx(&db, ws, "u-1").await;
            seed_managed(&mut tx, "out").await;
            assert_eq!(list(&mut tx, Holder::NOBODY).await.unwrap().len(), 1);
            tx.commit().await.unwrap();
        }
    }
}
