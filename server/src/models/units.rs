use serde::{Deserialize, Serialize};

#[derive(Debug, Deserialize)]
pub struct MoveUnitRequest {
    pub to_face: i64,
    pub to_u:    i64,
    pub to_v:    i64,
}

#[derive(Debug, Serialize)]
pub struct MoveUnitResponse {
    pub unit_id:     i64,
    pub arrival_time: i64,
}
