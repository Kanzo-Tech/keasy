pub mod dashboards;
pub mod grants;
pub mod persistence;
pub mod rules;

use crate::authentication::permission::{Action, Authorized};
use crate::authentication::role::Caller;
use crate::database::Tx;
use crate::domain::{Graph, StorageLocation};
use crate::error::{Refusal, ServerCode};
use crate::external_locations::Holder;
use crate::storage_client::Reach;

/// End the graphs no runner holds ([`persistence::sweep`]). Every read of graphs
/// calls it first, so no one is ever shown a run that has stopped as running.
pub async fn sweep(tx: &mut Tx) -> Result<(), Refusal> {
    let swept = persistence::sweep(tx, jiff::Timestamp::now()).await?;
    if swept > 0 {
        tracing::info!(swept, "graphs abandoned by their runner marked failed");
    }
    Ok(())
}

/// The graph, whoever may see it: what `caller` may do to it is asked of it
/// next. Not swept: a caller whose answer turns on whether a run is still held
/// sweeps first.
pub async fn any(tx: &mut Tx, id: &str) -> Result<Graph, Refusal> {
    persistence::get(tx, id)
        .await?
        .ok_or_else(|| Refusal::new(ServerCode::GraphNotFound, "No such graph"))
}

/// The graph, if `caller` may read it, or `rbac/forbidden`: what a guest meets
/// on any graph not shared with them (#238).
pub async fn readable(tx: &mut Tx, caller: &Caller, id: &str) -> Result<Graph, Refusal> {
    let graph = any(tx, id).await?;
    caller.check(Action::Read, &graph)?;
    Ok(graph)
}

/// The graph as `caller` is shown it: what they may do to it, and where its
/// output lands, as its location's URL spells it.
pub async fn present(tx: &mut Tx, caller: &Caller, mut graph: Graph) -> Result<Graph, Refusal> {
    let location =
        crate::external_locations::persistence::get(tx, Holder::NOBODY, &graph.location).await?;
    graph.output = location
        .and_then(|l| StorageLocation::parse(&l.url).ok())
        .and_then(|l| graph.output_under(&l))
        .map(|output| output.to_string());
    Ok(graph.seen_by(caller))
}

/// Move the graph `authorized` names as `step` says, from what is stored: read
/// it, step it, and write it back only if no one moved it meanwhile; if someone
/// did, step what they left. `step` refuses what the state no longer allows —
/// the second of two runs started at once meets the first's `running`.
pub async fn transition(
    tx: &mut Tx,
    authorized: &Authorized<&Graph>,
    mut step: impl FnMut(&mut Graph) -> Result<(), Refusal>,
) -> Result<Graph, Refusal> {
    let id = &authorized.object().id;
    for _ in 0..3 {
        let was = any(tx, id).await?;
        let mut graph = was.clone();
        step(&mut graph)?;
        if persistence::write(tx, &graph, &was).await? {
            return Ok(graph);
        }
    }
    tracing::warn!(graph = %id, "a graph kept moving under three tries to move it");
    Err(Refusal::internal())
}

/// Where `graph`'s output lives, `{location}/{path}/{folder}/`, and the
/// storage credential that reaches it: its location's.
pub async fn output(tx: &mut Tx, graph: &Graph) -> Result<Reach, Refusal> {
    let location = crate::external_locations::persistence::get(tx, Holder::NOBODY, &graph.location)
        .await?
        .ok_or_else(|| {
            Refusal::new(
                ServerCode::GraphNoDestination,
                "The graph's external location no longer exists",
            )
        })?;
    let reach = crate::external_locations::reach(tx, &location).await?;
    // Only a draft has no folder, and a draft has no output.
    let output = graph
        .output_under(&reach.location)
        .ok_or_else(|| Refusal::invalid("The graph has no output folder"))?;
    Ok(reach.at(output))
}
