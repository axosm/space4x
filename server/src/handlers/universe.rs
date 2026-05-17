use axum::{extract::{Path, State}, http::StatusCode, Json};
use std::sync::Arc;

use crate::{AppState, models::{StarSystem, universe::StarSystemsResponse}};

pub async fn get_star_systems(
    State(state): State<Arc<AppState>>,
    Path(galaxy_id): Path<i64>,
) -> Result<Json<StarSystemsResponse>, (StatusCode, String)> {
    let systems = sqlx::query_as::<_, StarSystem>(
        "SELECT id, galaxy_id, seed, x, y, z FROM star_systems WHERE galaxy_id = ?"
    )
    .bind(galaxy_id)
    .fetch_all(&state.db)
    .await
    .map_err(|e| (StatusCode::INTERNAL_SERVER_ERROR, e.to_string()))?;

    Ok(Json(StarSystemsResponse { galaxy_id, systems }))
}
