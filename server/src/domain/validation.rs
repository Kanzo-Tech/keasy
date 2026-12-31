use serde::{Deserialize, Serialize};
use utoipa::ToSchema;

use super::Actor;

/// What a probe tried.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize, ToSchema)]
#[serde(rename_all = "snake_case")]
pub enum Operation {
    /// Listed under an external location.
    List,
    /// Wrote an object under an external location.
    Write,
    /// Acted as a storage credential: the role assumed, the app signed into,
    /// the service account impersonated.
    Assume,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize, ToSchema)]
#[serde(rename_all = "snake_case")]
pub enum Outcome {
    Pass,
    Fail,
    Skip,
}

#[derive(Debug, Clone, Serialize, Deserialize, ToSchema)]
pub struct Check {
    pub operation: Operation,
    pub result: Outcome,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub message: Option<String>,
}

/// One test of a storage credential or an external location, check by check.
#[derive(Debug, Clone, Serialize, Deserialize, ToSchema)]
pub struct ValidationReport {
    pub at: String,
    pub results: Vec<Check>,
    /// Who asked for the probe. Testing is operating, not changing: it is
    /// recorded here, never as the resource's `updated_by`. Absent from a
    /// report stored before it was kept.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub by: Option<Actor>,
}

impl ValidationReport {
    /// The report, as asked for by `by`.
    pub fn taken_by(self, by: &Actor) -> Self {
        Self {
            by: Some(by.clone()),
            ..self
        }
    }

    /// No check failed.
    pub fn passed(&self) -> bool {
        self.results.iter().all(|c| c.result != Outcome::Fail)
    }

    /// The failed checks, one line each.
    pub fn failures(&self) -> String {
        self.results
            .iter()
            .filter(|c| c.result == Outcome::Fail)
            .map(|c| {
                format!(
                    "{:?} failed: {}",
                    c.operation,
                    c.message.as_deref().unwrap_or("no detail")
                )
            })
            .collect::<Vec<_>>()
            .join("; ")
    }
}
