//! Unity Catalog's privileges on an external location, its names kept: who
//! may read files under it, and who may write them. A workspace's Owners hold
//! both implicitly and are never a row; a new location grants `read_files` to
//! the workspace's Members (decided 31 Dec 2026, so that a location someone
//! creates is usable at once), and an Owner revokes it to restrict it.
//!
//! What would reverse it: a location made for one team, where readable by all
//! is the wrong default. Then a location is born closed, as in Databricks, and
//! the screen that creates it asks who reads it.

use serde::{Deserialize, Serialize};
use utoipa::ToSchema;

#[derive(
    Debug,
    Clone,
    Copy,
    PartialEq,
    Eq,
    PartialOrd,
    Ord,
    Hash,
    Serialize,
    Deserialize,
    ToSchema,
    strum::AsRefStr,
    strum::EnumString,
)]
#[serde(rename_all = "snake_case")]
#[strum(serialize_all = "snake_case")]
pub enum Privilege {
    ReadFiles,
    WriteFiles,
}
