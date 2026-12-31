//! `external_location_grants`: who holds READ FILES or WRITE FILES on a
//! location beyond an Owner, who holds both and is never a row. A grant names
//! the workspace's Members as a group, or one person the workspace has seen.

use std::collections::BTreeMap;

use sqlx::Row;
use sqlx::postgres::PgRow;

use crate::authentication::permission::Authorized;
use crate::database::{DbError, DbResult, Tx, Violated, violated};
use crate::domain::{
    Actor, ExternalLocationView, Permissions, PermissionsChange, Principal, Privilege,
    PrivilegeAssignment, now_iso8601,
};

fn principal(r: &PgRow) -> sqlx::Result<Principal> {
    let kind: String = r.try_get("principal_kind")?;
    Ok(match kind.as_str() {
        "members" => Principal::Members,
        _ => Principal::Person {
            id: r.try_get("principal_sub")?,
            display_name: r.try_get::<Option<String>, _>("name")?.unwrap_or_default(),
        },
    })
}

/// The grants on `location`, one assignment per principal: the Members first,
/// then people by name.
pub async fn on(tx: &mut Tx, location: &str) -> DbResult<Permissions> {
    let rows = sqlx::query(
        "SELECT g.principal_kind, g.principal_sub, p.name, g.privilege
         FROM external_location_grants g
         LEFT JOIN people p ON p.workspace_id = g.workspace_id AND p.sub = g.principal_sub
         WHERE g.location = $1",
    )
    .bind(location)
    .fetch_all(&mut **tx)
    .await?;
    let mut by: BTreeMap<Principal, Vec<Privilege>> = BTreeMap::new();
    for r in &rows {
        let privilege: String = r.try_get("privilege")?;
        let privilege = privilege
            .parse()
            .map_err(|_| DbError::Invalid(format!("unknown privilege {privilege:?}")))?;
        by.entry(principal(r)?).or_default().push(privilege);
    }
    let mut assignments: Vec<PrivilegeAssignment> = by
        .into_iter()
        .map(|(principal, mut privileges)| {
            privileges.sort();
            PrivilegeAssignment {
                principal,
                privileges,
            }
        })
        .collect();
    assignments.sort_by_key(|a| match &a.principal {
        Principal::Members => (0, String::new()),
        Principal::Person { display_name, id } => (1, format!("{display_name}\0{id}")),
    });
    Ok(Permissions {
        privilege_assignments: assignments,
    })
}

/// Apply `changes` to `location`'s grants, as `by`: each adds and removes
/// privileges of one principal. WRITE FILES is refused on a read-only
/// location, and a person the workspace has never seen cannot be named.
pub async fn change(
    tx: &mut Tx,
    location: Authorized<&ExternalLocationView>,
    changes: &[PermissionsChange],
    by: &Actor,
) -> DbResult<()> {
    let location = location.object();
    for change in changes {
        if location.read_only && change.add.contains(&Privilege::WriteFiles) {
            return Err(DbError::Invalid(format!(
                "{:?} is read-only: nobody writes files under it",
                location.name
            )));
        }
        let (kind, sub) = change.principal.columns();
        for privilege in &change.remove {
            sqlx::query(
                "DELETE FROM external_location_grants
                 WHERE location = $1 AND principal_kind = $2
                   AND principal_sub IS NOT DISTINCT FROM $3 AND privilege = $4",
            )
            .bind(&location.name)
            .bind(kind)
            .bind(sub)
            .bind(privilege.as_ref())
            .execute(&mut **tx)
            .await?;
        }
        for privilege in &change.add {
            sqlx::query(
                "INSERT INTO external_location_grants
                     (location, principal_kind, principal_sub, privilege,
                      granted_by, granted_by_name, granted_at)
                 VALUES ($1, $2, $3, $4, $5, $6, $7)
                 ON CONFLICT DO NOTHING",
            )
            .bind(&location.name)
            .bind(kind)
            .bind(sub)
            .bind(privilege.as_ref())
            .bind(&by.id)
            .bind(&by.name)
            .bind(now_iso8601())
            .execute(&mut **tx)
            .await
            .map_err(|e| match violated(&e) {
                Some(Violated::ForeignKey) => DbError::Invalid(format!(
                    "nobody called {:?} has been seen in this workspace",
                    sub.unwrap_or_default()
                )),
                _ => e.into(),
            })?;
        }
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::database::scratch;
    use crate::external_locations::persistence::{Holder, get, tests::seed_managed, tests::user};

    #[tokio::test]
    async fn a_grant_reaches_the_person_it_names_and_a_revoked_one_reaches_nobody() {
        let db = scratch::open().await;
        let acme = scratch::workspace(&db, "acme").await;
        let mut tx = scratch::tx(&db, acme, "u-1").await;
        crate::workspaces::seen(&mut tx, "u-2", "Bea", None)
            .await
            .unwrap();
        seed_managed(&mut tx, "out").await;
        let out = get(&mut tx, Holder::NOBODY, "out").await.unwrap().unwrap();
        let bea = Principal::Person {
            id: "u-2".into(),
            display_name: String::new(),
        };
        change(
            &mut tx,
            scratch::authorized(&out),
            &[
                PermissionsChange {
                    principal: bea.clone(),
                    add: vec![Privilege::ReadFiles, Privilege::WriteFiles],
                    remove: vec![],
                },
                PermissionsChange {
                    principal: Principal::Members,
                    add: vec![],
                    remove: vec![Privilege::ReadFiles],
                },
            ],
            &user(),
        )
        .await
        .unwrap();
        let granted = on(&mut tx, "out").await.unwrap().privilege_assignments;
        assert_eq!(granted.len(), 1);
        assert_eq!(
            granted[0].privileges,
            vec![Privilege::ReadFiles, Privilege::WriteFiles]
        );
        assert!(
            matches!(&granted[0].principal, Principal::Person { display_name, .. } if display_name == "Bea")
        );
        let member = get(
            &mut tx,
            Holder {
                sub: "u-3",
                member: true,
            },
            "out",
        )
        .await
        .unwrap()
        .unwrap();
        assert!(!member.granted.read, "the Members' READ FILES is revoked");
        let her = get(
            &mut tx,
            Holder {
                sub: "u-2",
                member: true,
            },
            "out",
        )
        .await
        .unwrap()
        .unwrap();
        assert!(her.granted.read && her.granted.write);
        let stranger = change(
            &mut tx,
            scratch::authorized(&out),
            &[PermissionsChange {
                principal: Principal::Person {
                    id: "u-never".into(),
                    display_name: String::new(),
                },
                add: vec![Privilege::ReadFiles],
                remove: vec![],
            }],
            &user(),
        )
        .await
        .unwrap_err();
        assert!(matches!(stranger, DbError::Invalid(_)), "{stranger}");
    }
}
