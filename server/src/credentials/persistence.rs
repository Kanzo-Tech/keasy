//! The `storage_credentials` table.

use sqlx::Row;
use sqlx::postgres::PgRow;

use crate::authentication::permission::{Authorized, Kind};
use crate::database::{
    DbError, DbResult, Tx, Violated, json_column, json_column_opt, owner_columns,
    provenance_columns, violated,
};
use crate::domain::{Actor, CredentialView, Identity, ValidationReport, now_iso8601};

const SELECT: &str = "
    SELECT c.name, c.identity, c.external_id, c.comment, c.owner, c.owner_name, c.created_by,
           c.created_by_name, c.created_at, c.updated_by, c.updated_by_name, c.updated_at,
           c.validation,
           (SELECT count(*) FROM external_locations l WHERE l.credential = c.name) AS used_by
    FROM storage_credentials c";

/// The identity as a request may write it, and the external ID keasy
/// generated, which is kept apart because a request never sets it.
fn stored(identity: &Identity) -> serde_json::Result<(serde_json::Value, Option<&str>)> {
    let mut value = serde_json::to_value(identity)?;
    let external_id = match identity {
        Identity::Aws(role) => {
            if let Some(aws) = value.get_mut("aws").and_then(|v| v.as_object_mut()) {
                aws.remove("external_id");
            }
            Some(role.external_id.as_str())
        }
        _ => None,
    };
    Ok((value, external_id))
}

fn row(r: &PgRow) -> sqlx::Result<CredentialView> {
    let mut identity: Identity = json_column(r, "identity")?;
    if let Identity::Aws(role) = &mut identity {
        role.external_id = r
            .try_get::<Option<String>, _>("external_id")?
            .unwrap_or_default();
    }
    Ok(CredentialView {
        name: r.try_get("name")?,
        cloud: identity.cloud(),
        identity,
        comment: r.try_get("comment")?,
        used_by: r.try_get("used_by")?,
        owner: owner_columns(r)?,
        provenance: provenance_columns(r)?,
        validation: json_column_opt(r, "validation")?,
    })
}

fn refused(name: &str, e: sqlx::Error) -> DbError {
    match violated(&e) {
        Some(Violated::Unique(_)) => DbError::AlreadyExists(format!(
            "a storage credential named {name:?} exists already"
        )),
        _ => e.into(),
    }
}

pub async fn insert(
    tx: &mut Tx,
    _: &Authorized<Kind>,
    name: &str,
    identity: &Identity,
    comment: Option<&str>,
    by: &Actor,
) -> DbResult<()> {
    let owner = by.as_owner();
    let (identity, external_id) = stored(identity)?;
    sqlx::query(
        "INSERT INTO storage_credentials
             (name, identity, comment, owner, owner_name, created_by, created_by_name, created_at,
              external_id)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9)",
    )
    .bind(name)
    .bind(identity)
    .bind(comment)
    .bind(&owner.id)
    .bind(&owner.name)
    .bind(&by.id)
    .bind(&by.name)
    .bind(now_iso8601())
    .bind(external_id)
    .execute(&mut **tx)
    .await
    .map_err(|e| refused(name, e))?;
    Ok(())
}

pub async fn get(tx: &mut Tx, name: &str) -> DbResult<Option<CredentialView>> {
    Ok(sqlx::query(&format!("{SELECT} WHERE c.name = $1"))
        .bind(name)
        .try_map(|r: PgRow| row(&r))
        .fetch_optional(&mut **tx)
        .await?)
}

pub async fn list(tx: &mut Tx) -> DbResult<Vec<CredentialView>> {
    Ok(sqlx::query(&format!("{SELECT} ORDER BY c.name"))
        .try_map(|r: PgRow| row(&r))
        .fetch_all(&mut **tx)
        .await?)
}

/// Replace the credential `current` with `updated`: a rename cascades to the
/// locations that name it. Its test is cleared, since what it was tested as
/// may have changed.
pub async fn update(
    tx: &mut Tx,
    current: Authorized<&CredentialView>,
    updated: &CredentialView,
    by: &Actor,
) -> DbResult<()> {
    let (identity, external_id) = stored(&updated.identity)?;
    sqlx::query(
        "UPDATE storage_credentials
         SET name = $1, identity = $2, comment = $3, validation = NULL,
             updated_by = $4, updated_by_name = $5, updated_at = $6, external_id = $8
         WHERE name = $7",
    )
    .bind(&updated.name)
    .bind(identity)
    .bind(&updated.comment)
    .bind(&by.id)
    .bind(&by.name)
    .bind(now_iso8601())
    .bind(&current.object().name)
    .bind(external_id)
    .execute(&mut **tx)
    .await
    .map_err(|e| refused(&updated.name, e))?;
    Ok(())
}

pub async fn set_validation(
    tx: &mut Tx,
    credential: Authorized<&CredentialView>,
    report: &ValidationReport,
) -> DbResult<()> {
    sqlx::query("UPDATE storage_credentials SET validation = $1 WHERE name = $2")
        .bind(serde_json::to_value(report)?)
        .bind(&credential.object().name)
        .execute(&mut **tx)
        .await?;
    Ok(())
}

/// Delete a credential no external location names, naming those that do.
pub async fn delete(tx: &mut Tx, credential: Authorized<&CredentialView>) -> DbResult<()> {
    let name = &credential.object().name;
    let locations: Vec<String> = sqlx::query_scalar(
        "SELECT name FROM external_locations WHERE credential = $1 ORDER BY name",
    )
    .bind(name)
    .fetch_all(&mut **tx)
    .await?;
    if !locations.is_empty() {
        return Err(DbError::InUse {
            message: format!(
                "{} external location(s) use {name:?}; point them elsewhere first",
                locations.len()
            ),
            dependents: locations,
        });
    }
    sqlx::query("DELETE FROM storage_credentials WHERE name = $1")
        .bind(name)
        .execute(&mut **tx)
        .await?;
    Ok(())
}
