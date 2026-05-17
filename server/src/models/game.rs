use serde::{Deserialize, Serialize};
use super::{PlanetTile, Unit};

#[derive(Debug, Serialize)]
pub struct GameState {
    pub player_id:   i64,
    pub planet_id:   i64,
    pub galaxy_id:   i64,
    pub system_id:   i64,
    pub planet_seed: i64,
    pub subdivision: i64,
    pub units:       Vec<Unit>,
    pub visible_tiles: Vec<VisibleTile>,
}

#[derive(Debug, Serialize)]
pub struct VisibleTile {
    #[serde(flatten)]
    pub tile: PlanetTile,
    pub explored: bool,
}

#[derive(Debug, Serialize)]
pub struct InitResponse {
    pub state: GameState,
    pub is_new_player: bool,
}
