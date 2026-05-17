use axum::{
    extract::{Path, State},
    http::StatusCode,
    Json,
};
use std::sync::Arc;

use crate::{
    AppState,
    game::reveal_fog,
    handlers::AuthPlayer,
    models::units::{MoveUnitRequest, MoveUnitResponse},
};

pub async fn move_unit(
    State(state): State<Arc<AppState>>,
    auth: AuthPlayer,
    Path(unit_id): Path<i64>,
    Json(req): Json<MoveUnitRequest>,
) -> Result<Json<MoveUnitResponse>, (StatusCode, String)> {
    let player_id = auth.0;

    // Verify unit belongs to player
    let unit = sqlx::query_as::<_, (i64, i64, i64, i64, i64, i64, String)>(
        "SELECT id, planet_id, planet_face, planet_u, planet_v,
                (SELECT subdivision FROM planets WHERE id = planet_id),
                location_mode
         FROM units WHERE id = ? AND player_id = ?"
    )
    .bind(unit_id).bind(player_id)
    .fetch_optional(&state.db)
    .await
    .map_err(|e| (StatusCode::INTERNAL_SERVER_ERROR, e.to_string()))?
    .ok_or((StatusCode::NOT_FOUND, "Unit not found".to_string()))?;

    let (_, planet_id, _, _, _, subdivision, _) = unit;

    // Validate destination tile exists and is passable
    let dest_tile = sqlx::query_as::<_, (i64, String)>(
        "SELECT id, tile_type FROM planet_tiles WHERE planet_id=? AND face=? AND u=? AND v=?"
    )
    .bind(planet_id).bind(req.to_face).bind(req.to_u).bind(req.to_v)
    .fetch_optional(&state.db)
    .await
    .map_err(|e| (StatusCode::INTERNAL_SERVER_ERROR, e.to_string()))?
    .ok_or((StatusCode::BAD_REQUEST, "Destination tile not found".to_string()))?;

    let (_tile_id, tile_type) = dest_tile;

    // Mountains and ocean are impassable for ground units (basic rule)
    if tile_type == "ocean" {
        return Err((StatusCode::BAD_REQUEST, "Cannot move to ocean tile".to_string()));
    }

    let now = chrono::Utc::now().timestamp();
    // 1 second per tile for now — hook into move speed later
    let move_duration = match tile_type.as_str() {
        "mountain" => 3,
        "forest"   => 2,
        _          => 1,
    };
    let arrival_time = now + move_duration;

    // Create move order
    sqlx::query(
        "INSERT INTO move_orders
         (unit_id, mover_type, move_type, from_planet_id, from_planet_face, from_planet_u, from_planet_v,
          to_planet_id, to_planet_face, to_planet_u, to_planet_v, start_time, arrival_time)
         SELECT ?, 'unit', 'tile_walk', planet_id, planet_face, planet_u, planet_v,
                planet_id, ?, ?, ?, ?, ?
         FROM units WHERE id = ?"
    )
    .bind(unit_id)
    .bind(req.to_face).bind(req.to_u).bind(req.to_v)
    .bind(now).bind(arrival_time)
    .bind(unit_id)
    .execute(&state.db)
    .await
    .map_err(|e| (StatusCode::INTERNAL_SERVER_ERROR, e.to_string()))?;

    // Immediately update unit position (instant movement — for turn-based feel)
    sqlx::query(
        "UPDATE units SET planet_face=?, planet_u=?, planet_v=? WHERE id=?"
    )
    .bind(req.to_face).bind(req.to_u).bind(req.to_v).bind(unit_id)
    .execute(&state.db)
    .await
    .map_err(|e| (StatusCode::INTERNAL_SERVER_ERROR, e.to_string()))?;

    // Reveal fog of war from new position
    reveal_fog(
        &state.db,
        player_id,
        planet_id as i64,
        req.to_face,
        req.to_u,
        req.to_v,
        subdivision,
        2,
    )
    .await
    .map_err(|e| (StatusCode::INTERNAL_SERVER_ERROR, e.to_string()))?;

    Ok(Json(MoveUnitResponse { unit_id, arrival_time }))
}
