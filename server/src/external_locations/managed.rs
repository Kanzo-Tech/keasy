//! The managed storage: where keasy writes graphs. Unity Catalog's managed
//! location of a catalog, with the workspace in the catalog's place: a
//! read-write external location and a path within it. A graph keeps the
//! location and the path it was created under, so moving the managed storage
//! moves no graph's output.
//!
//! *What would reverse it:* a graph with a managed location of its own, as a
//! schema has in Unity Catalog. Then a graph names one, and this is its default.

use object_store::path::Path as ObjectPath;
use sqlx::Row;

use crate::authentication::permission::Authorized;
use crate::database::{DbError, DbResult, Tx};
use crate::domain::{ManagedStorage, StorageLocation};
use crate::workspaces::Settings;

/// The managed storage, if the workspace has one: its location's name and
/// the path within it.
pub async fn get(tx: &mut Tx) -> DbResult<Option<(String, String)>> {
    let row = sqlx::query("SELECT managed_location, managed_path FROM workspaces")
        .fetch_one(&mut **tx)
        .await?;
    let location: Option<String> = row.try_get("managed_location")?;
    Ok(location.map(|l| (l, row.try_get("managed_path").unwrap_or_default())))
}

/// A path within a location, as written: whole segments, no `.`, `..` or
/// empty one, no leading or trailing `/`.
pub fn path(written: &str) -> Result<String, String> {
    let trimmed = written.trim_matches('/');
    if trimmed.is_empty() {
        return Ok(String::new());
    }
    let parsed = ObjectPath::parse(trimmed).map_err(|e| e.to_string())?;
    if parsed.parts().any(|p| matches!(p.as_ref(), "." | "..")) {
        return Err(format!("{written:?} names a `.` or `..` segment"));
    }
    Ok(parsed.to_string())
}

/// `path` below `location`, segment by segment.
pub fn under(location: &StorageLocation, path: &str) -> StorageLocation {
    path.split('/')
        .filter(|s| !s.is_empty())
        .fold(location.clone(), |l, s| l.child(s))
}

/// Make `location`, at `path` within it, the managed storage.
pub async fn put(tx: &mut Tx, _: Authorized<Settings>, location: &str, path: &str) -> DbResult<()> {
    sqlx::query("UPDATE workspaces SET managed_location = $1, managed_path = $2")
        .bind(location)
        .bind(path)
        .execute(&mut **tx)
        .await
        .map_err(|e| match crate::database::violated(&e) {
            Some(crate::database::Violated::ForeignKey) => {
                DbError::Invalid(format!("no external location is named {location:?}"))
            }
            _ => e.into(),
        })?;
    Ok(())
}

/// The managed storage as a view: its prefix worked out.
pub fn view(location: &str, path: &str, url: &StorageLocation) -> ManagedStorage {
    ManagedStorage {
        external_location: location.into(),
        path: path.into(),
        url: under(url, path).to_string(),
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_path_is_whole_segments_and_lies_under_its_location() {
        assert_eq!(path("").unwrap(), "");
        assert_eq!(path("/graphs/").unwrap(), "graphs");
        assert_eq!(path("a/b").unwrap(), "a/b");
        for bad in ["a//b", "a/../b", "./a"] {
            assert!(path(bad).is_err(), "{bad}");
        }
        let root = StorageLocation::parse("s3://b/keasy/").unwrap();
        assert_eq!(
            under(&root, "graphs/v1").to_string(),
            "s3://b/keasy/graphs/v1/"
        );
        assert_eq!(under(&root, "").to_string(), "s3://b/keasy/");
    }
}
