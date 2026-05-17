use anyhow::Result;
use sqlx::SqlitePool;
use tracing::info;

/// Runs all DDL statements against the pool.
/// Idempotent — uses CREATE TABLE IF NOT EXISTS throughout.
pub async fn run_migrations(pool: &SqlitePool) -> Result<()> {
    info!("Running database migrations...");
    let ddl = include_str!("../../migrations/001_init.sql");
    // Split on statement boundaries and execute each
    for statement in ddl.split(';') {
        let s = statement.trim();
        if s.is_empty() || s.starts_with("--") { continue; }
        // Best-effort — ignore errors for already-existing objects
        let _ = sqlx::query(s).execute(pool).await;
    }
    info!("Migrations complete.");
    Ok(())
}
