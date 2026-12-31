use std::process::ExitCode;

use keasy_server::configuration;
use keasy_server::startup::Application;
use keasy_server::telemetry;

#[tokio::main]
async fn main() -> ExitCode {
    telemetry::init_subscriber(telemetry::get_subscriber("info", std::io::stdout));

    match serve().await {
        Ok(()) => ExitCode::SUCCESS,
        Err(e) => {
            eprintln!("FATAL: {e}");
            ExitCode::FAILURE
        }
    }
}

/// `keasy-server migrate`: apply this release's migrations to the database
/// `KEASY_DATABASE_URL` names — the migrator's URL, the role that owns the
/// tables — and exit. Anything else: configure from the environment, open the
/// database and serve until Ctrl+C.
async fn serve() -> Result<(), String> {
    if std::env::args().nth(1).as_deref() == Some("migrate") {
        use secrecy::ExposeSecret;
        let url = configuration::database_url()?;
        keasy_server::database::migrate(url.expose_secret()).await?;
        tracing::info!("migrations applied");
        return Ok(());
    }
    let settings = configuration::get_configuration()?;
    let ctrl_c = async {
        if tokio::signal::ctrl_c().await.is_ok() {
            tracing::info!("Shutdown signal received");
        }
    };
    Application::build(settings)
        .await?
        .run_until_stopped(ctrl_c)
        .await
}
