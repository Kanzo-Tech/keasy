//! A workspace's own row: its settings, and the people its tokens have named.
//!
//! The workspace itself is Keycloak's — an organization, created there and
//! provisioned here on its first member's request ([`Database::provision`]).
//! What keasy keeps of it is what the Owner decides about everyone else
//! ([`WorkspaceSettings`]), and who has been seen in it, as their token last
//! named them, for a grant to name a person and know whether they belong.
//!
//! [`Database::provision`]: crate::database::Database

use sqlx::Row;

use crate::authentication::permission::Authorized;
use crate::authentication::role::{Role, WorkspaceSettings};
use crate::database::{DbError, DbResult, Tx};
use crate::domain::{Actor, now_iso8601};

/// Proof that an Owner is changing the workspace's settings.
pub struct Settings;

/// The settings of the transaction's workspace.
pub async fn settings(tx: &mut Tx) -> DbResult<WorkspaceSettings> {
    let row = sqlx::query(
        "SELECT default_graph_access, members_create_graphs, outside_collaborators, personal_ai
         FROM workspaces",
    )
    .fetch_one(&mut **tx)
    .await?;
    let access: String = row.try_get("default_graph_access")?;
    Ok(WorkspaceSettings {
        default_graph_access: access
            .parse()
            .map_err(|_| DbError::Invalid(format!("unknown access {access:?}")))?,
        members_create_graphs: row.try_get("members_create_graphs")?,
        outside_collaborators: row.try_get("outside_collaborators")?,
        personal_ai: row.try_get("personal_ai")?,
    })
}

/// Replace the workspace's settings, as `by`.
pub async fn put_settings(
    tx: &mut Tx,
    _: Authorized<Settings>,
    settings: &WorkspaceSettings,
    by: &Actor,
) -> DbResult<()> {
    sqlx::query(
        "UPDATE workspaces SET default_graph_access = $1, members_create_graphs = $2,
             outside_collaborators = $3, personal_ai = $4,
             updated_by = $5, updated_by_name = $6, updated_at = $7",
    )
    .bind(settings.default_graph_access.as_ref())
    .bind(settings.members_create_graphs)
    .bind(settings.outside_collaborators)
    .bind(settings.personal_ai)
    .bind(&by.id)
    .bind(&by.name)
    .bind(now_iso8601())
    .execute(&mut **tx)
    .await?;
    Ok(())
}

impl Authorized<Settings> {
    /// Only an Owner changes the settings.
    pub fn of(caller: &crate::authentication::role::Caller) -> Result<Self, crate::error::Refusal> {
        caller.require(Role::Owner)?;
        Ok(Authorized::new(Settings))
    }
}

/// Record `sub` as their token names them now: their name, and their role here
/// or none. Written only when something changed, so a request is not a write.
pub async fn seen(tx: &mut Tx, sub: &str, name: &str, role: Option<Role>) -> DbResult<()> {
    sqlx::query(
        "INSERT INTO people (sub, name, role, seen_at) VALUES ($1, $2, $3, $4)
         ON CONFLICT (workspace_id, sub) DO UPDATE
             SET name = excluded.name, role = excluded.role, seen_at = excluded.seen_at
             WHERE people.name IS DISTINCT FROM excluded.name
                OR people.role IS DISTINCT FROM excluded.role",
    )
    .bind(sub)
    .bind(name)
    .bind(role.map(Role::name))
    .bind(now_iso8601())
    .execute(&mut **tx)
    .await?;
    Ok(())
}

/// Someone as this workspace last saw them: whether they belong, when known.
pub enum Known {
    /// Never seen here.
    Unknown,
    /// Seen, with the role their token named, or none: outside the workspace.
    Seen(Option<Role>),
}

/// What the workspace knows of `sub`.
pub async fn known(tx: &mut Tx, sub: &str) -> DbResult<Known> {
    let role: Option<Option<String>> = sqlx::query_scalar("SELECT role FROM people WHERE sub = $1")
        .bind(sub)
        .fetch_optional(&mut **tx)
        .await?;
    Ok(match role {
        None => Known::Unknown,
        Some(role) => Known::Seen(role.and_then(|r| r.parse().ok())),
    })
}

/// `sub`, named `name`, recorded if they were never seen: a grant names them
/// before they first open the workspace. What a later request says wins.
pub async fn introduce(tx: &mut Tx, sub: &str, name: &str) -> DbResult<()> {
    sqlx::query(
        "INSERT INTO people (sub, name, role, seen_at) VALUES ($1, $2, NULL, $3)
         ON CONFLICT (workspace_id, sub) DO NOTHING",
    )
    .bind(sub)
    .bind(name)
    .bind(now_iso8601())
    .execute(&mut **tx)
    .await?;
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::authentication::role::GraphAccess;
    use crate::database::scratch;

    #[tokio::test]
    async fn a_new_workspace_has_the_decided_defaults_and_an_owner_changes_them() {
        let db = scratch::open().await;
        let acme = scratch::workspace(&db, "acme").await;
        let mut tx = scratch::tx(&db, acme, "u-1").await;
        assert_eq!(
            settings(&mut tx).await.unwrap(),
            WorkspaceSettings::default()
        );
        let changed = WorkspaceSettings {
            default_graph_access: GraphAccess::None,
            outside_collaborators: false,
            ..WorkspaceSettings::default()
        };
        let by = Actor {
            id: "u-1".into(),
            name: "Ana".into(),
        };
        put_settings(&mut tx, Authorized::new(Settings), &changed, &by)
            .await
            .unwrap();
        assert_eq!(settings(&mut tx).await.unwrap(), changed);
    }

    #[tokio::test]
    async fn a_person_is_seen_with_their_role_and_introduced_only_if_new() {
        let db = scratch::open().await;
        let acme = scratch::workspace(&db, "acme").await;
        let mut tx = scratch::tx(&db, acme, "u-1").await;
        assert!(matches!(
            known(&mut tx, "u-1").await.unwrap(),
            Known::Unknown
        ));
        introduce(&mut tx, "u-1", "Ana").await.unwrap();
        assert!(matches!(
            known(&mut tx, "u-1").await.unwrap(),
            Known::Seen(None)
        ));
        seen(&mut tx, "u-1", "Ana", Some(Role::Owner))
            .await
            .unwrap();
        introduce(&mut tx, "u-1", "Someone else").await.unwrap();
        assert!(matches!(
            known(&mut tx, "u-1").await.unwrap(),
            Known::Seen(Some(Role::Owner))
        ));
    }
}
