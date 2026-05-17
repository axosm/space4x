pub mod auth;
pub mod game;
pub mod universe;
pub mod units;

use serde::{Deserialize, Serialize};

// ── Shared primitives ─────────────────────────────────────────

#[derive(Debug, Clone, Serialize, Deserialize, sqlx::FromRow)]
pub struct Player {
    pub id:            i64,
    pub username:      String,
    pub email:         String,
    pub password_hash: String,
    pub created_at:    String,
    pub updated_at:    String,
    pub last_login_at: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize, sqlx::FromRow)]
pub struct Galaxy {
    pub id:   i64,
    pub seed: i64,
    pub x:    f64,
    pub y:    f64,
    pub z:    f64,
}

#[derive(Debug, Clone, Serialize, Deserialize, sqlx::FromRow)]
pub struct StarSystem {
    pub id:        i64,
    pub galaxy_id: i64,
    pub seed:      i64,
    pub x:         i64,
    pub y:         i64,
    pub z:         i64,
}

#[derive(Debug, Clone, Serialize, Deserialize, sqlx::FromRow)]
pub struct Planet {
    pub id:             i64,
    pub star_system_id: i64,
    pub seed:           i64,
    pub x:              f64,
    pub y:              f64,
    pub subdivision:    i64,
}

#[derive(Debug, Clone, Serialize, Deserialize, sqlx::FromRow)]
pub struct PlanetTile {
    pub id:                      i64,
    pub planet_id:               i64,
    pub face:                    i64,
    pub u:                       i64,
    pub v:                       i64,
    pub tile_type:               String,
    pub yield_quality:           f64,
    pub rare_deposit:            Option<String>,
    pub owner_player_id:         Option<i64>,
    pub influence_recalc_needed: i64,
}

#[derive(Debug, Clone, Serialize, Deserialize, sqlx::FromRow)]
pub struct Unit {
    pub id:            i64,
    pub unit_type:     String,
    pub is_squad:      i64,
    pub count:         i64,
    pub hp:            i64,
    pub player_id:     i64,
    pub in_battle:     i64,
    pub location_mode: String,
    pub planet_id:     Option<i64>,
    pub planet_face:   Option<i64>,
    pub planet_u:      Option<i64>,
    pub planet_v:      Option<i64>,
    pub customization: Option<String>,
}
