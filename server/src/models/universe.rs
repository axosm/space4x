use serde::Serialize;
use super::StarSystem;

#[derive(Debug, Serialize)]
pub struct StarSystemsResponse {
    pub galaxy_id: i64,
    pub systems:   Vec<StarSystem>,
}
