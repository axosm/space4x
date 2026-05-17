mod db;
mod game;
mod handlers;
mod models;

use anyhow::Result;
use axum::{
    Router,
    routing::{get, post},
    http::Method,
};
use sqlx::sqlite::{SqlitePool, SqlitePoolOptions};
use tower_http::cors::{Any, CorsLayer};
use tower_http::fs::ServeDir;
use tracing::info;
use tracing_subscriber::{layer::SubscriberExt, util::SubscriberInitExt};
use std::sync::Arc;

pub struct AppState {
    pub db: SqlitePool,
}

#[tokio::main]
async fn main() -> Result<()> {
    dotenvy::dotenv().ok();

    tracing_subscriber::registry()
        .with(tracing_subscriber::EnvFilter::new(
            std::env::var("RUST_LOG").unwrap_or_else(|_| "space4x=debug,tower_http=debug".into()),
        ))
        .with(tracing_subscriber::fmt::layer())
        .init();

    let database_url = std::env::var("DATABASE_URL")
        .unwrap_or_else(|_| "sqlite:space4x.db?mode=rwc".to_string());

    info!("Connecting to database: {}", database_url);

    let pool = SqlitePoolOptions::new()
        .max_connections(16)
        .connect(&database_url)
        .await?;

    // Run migrations (schema)
    sqlx::query("PRAGMA journal_mode = WAL").execute(&pool).await?;
    sqlx::query("PRAGMA foreign_keys = ON").execute(&pool).await?;
    db::run_migrations(&pool).await?;

    let state = Arc::new(AppState { db: pool });

    let cors = CorsLayer::new()
        .allow_methods([Method::GET, Method::POST, Method::PUT, Method::DELETE])
        .allow_headers(Any)
        .allow_origin(Any);

    let api = Router::new()
        // Auth
        .route("/auth/register", post(handlers::auth::register))
        .route("/auth/login",    post(handlers::auth::login))
        // Game init / state
        .route("/game/init",          post(handlers::game::init_player))
        .route("/game/state",         get(handlers::game::get_game_state))
        .route("/game/visible-tiles", get(handlers::game::get_visible_tiles))
        // Units
        .route("/units/:unit_id/move", post(handlers::units::move_unit))
        // Universe
        .route("/galaxy/:galaxy_id/systems", get(handlers::universe::get_star_systems))
        .with_state(state);

    let app = Router::new()
        .nest("/api", api)
        .nest_service("/", ServeDir::new("../client/dist"))
        .layer(cors);

    let listener = tokio::net::TcpListener::bind("0.0.0.0:3000").await?;
    info!("Server running on http://0.0.0.0:3000");
    axum::serve(listener, app).await?;
    Ok(())
}
