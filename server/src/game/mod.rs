use anyhow::Result;
use rand::{Rng, SeedableRng};
use rand::rngs::SmallRng;
use sqlx::SqlitePool;
use tracing::info;

/// Unit type definitions
pub struct UnitDef {
    pub unit_type: &'static str,
    pub hp:        i64,
}

pub const SETTLER:  UnitDef = UnitDef { unit_type: "settler",  hp: 100 };
pub const WARRIOR:  UnitDef = UnitDef { unit_type: "warrior",  hp: 80  };

/// Tile types by terrain weight
const TILE_TYPES: &[(&str, u32)] = &[
    ("plains",   30),
    ("forest",   25),
    ("mountain", 15),
    ("desert",   10),
    ("water",    10),
    ("snow",      5),
    ("lava",      3),
    ("ocean",     2),
];

const RARE_DEPOSITS: &[Option<&str>] = &[
    None, None, None, None, None, None, None, // 70% no deposit
    Some("coal"), Some("iron"), Some("gold"),
    Some("gems"), Some("silicon"),
];

/// Generate all tiles for a planet face (a flat 2D grid of u×v for each face).
/// We use a seeded RNG so terrain is deterministic per planet.
/// Face 0..5 (cube-style), each N×N.
pub async fn ensure_planet_tiles(
    pool: &SqlitePool,
    planet_id: i64,
    seed: i64,
    subdivision: i64,
) -> Result<()> {
    // Check if tiles already generated
    let count: i64 = sqlx::query_scalar(
        "SELECT COUNT(*) FROM planet_tiles WHERE planet_id = ?"
    )
    .bind(planet_id)
    .fetch_one(pool)
    .await?;

    if count > 0 {
        return Ok(());
    }

    info!("Generating tiles for planet {planet_id} (seed={seed}, N={subdivision})");

    let n = subdivision as usize;
    let mut rng = SmallRng::seed_from_u64(seed as u64 ^ 0xDEADBEEF_CAFEBABE);

    let mut rows: Vec<(i64, i64, i64, i64, String, f64, Option<String>)> = Vec::new();

    for face in 0..6i64 {
        for u in 0..n as i64 {
            for v in 0..n as i64 {
                let tile_type = weighted_pick(&mut rng, TILE_TYPES);
                let yield_quality = (rng.gen::<f64>() * 0.8 + 0.2 * 100.0).round() / 100.0;
                let rare_deposit_idx = rng.gen_range(0..RARE_DEPOSITS.len());
                let rare_deposit = RARE_DEPOSITS[rare_deposit_idx].map(|s| s.to_string());

                rows.push((planet_id, face, u, v, tile_type.to_string(), yield_quality, rare_deposit));
            }
        }
    }

    // Batch insert
    let mut tx = pool.begin().await?;
    for (pid, face, u, v, tt, yq, rd) in &rows {
        sqlx::query(
            "INSERT OR IGNORE INTO planet_tiles
             (planet_id, face, u, v, tile_type, yield_quality, rare_deposit)
             VALUES (?, ?, ?, ?, ?, ?, ?)"
        )
        .bind(pid).bind(face).bind(u).bind(v).bind(tt).bind(yq).bind(rd)
        .execute(&mut *tx)
        .await?;
    }
    tx.commit().await?;

    info!("Generated {} tiles for planet {planet_id}", rows.len());
    Ok(())
}

fn weighted_pick<'a>(rng: &mut SmallRng, options: &[(&'a str, u32)]) -> &'a str {
    let total: u32 = options.iter().map(|(_, w)| w).sum();
    let mut roll = rng.gen_range(0..total);
    for (name, weight) in options {
        if roll < *weight { return name; }
        roll -= weight;
    }
    options[0].0
}

/// Return all (face, u, v) neighbours of a tile within manhattan distance `radius`.
pub fn neighbours_within(face: i64, u: i64, v: i64, n: i64, radius: i64) -> Vec<(i64, i64, i64)> {
    let mut out = Vec::new();
    for du in -radius..=radius {
        for dv in -radius..=radius {
            if du.abs() + dv.abs() > radius { continue; } // hex-ish, can relax to square
            let nu = u + du;
            let nv = v + dv;
            if nu >= 0 && nu < n && nv >= 0 && nv < n {
                out.push((face, nu, nv));
            }
        }
    }
    out
}

/// Mark tiles as explored for a player given a unit position.
pub async fn reveal_fog(
    pool: &SqlitePool,
    player_id: i64,
    planet_id: i64,
    face: i64,
    u: i64,
    v: i64,
    subdivision: i64,
    vision_radius: i64,
) -> Result<()> {
    let candidates = neighbours_within(face, u, v, subdivision, vision_radius);
    let mut tx = pool.begin().await?;

    for (f, nu, nv) in &candidates {
        // Get tile id
        let tile_id: Option<i64> = sqlx::query_scalar(
            "SELECT id FROM planet_tiles WHERE planet_id=? AND face=? AND u=? AND v=?"
        )
        .bind(planet_id).bind(f).bind(nu).bind(nv)
        .fetch_optional(&mut *tx)
        .await?;

        if let Some(tid) = tile_id {
            sqlx::query(
                "INSERT OR IGNORE INTO player_explored_tiles (player_id, tile_id) VALUES (?, ?)"
            )
            .bind(player_id).bind(tid)
            .execute(&mut *tx)
            .await?;
        }
    }
    tx.commit().await?;
    Ok(())
}

/// Initialize a brand-new player: pick a galaxy/system/planet, place starter units.
pub async fn init_new_player(pool: &SqlitePool, player_id: i64) -> Result<crate::models::game::GameState> {
    use crate::models::{Unit, PlanetTile};
    use crate::models::game::{GameState, VisibleTile};

    // 1. Find or create the default galaxy
    let galaxy_id: i64 = match sqlx::query_scalar::<_, i64>("SELECT id FROM galaxies LIMIT 1")
        .fetch_optional(pool).await? {
        Some(id) => id,
        None => {
            let mut rng = SmallRng::seed_from_u64(42);
            let seed: i64 = rng.gen();
            sqlx::query_scalar(
                "INSERT INTO galaxies (seed, x, y, z) VALUES (?, 0, 0, 0) RETURNING id"
            )
            .bind(seed)
            .fetch_one(pool).await?
        }
    };

    // 2. Find or create a star system
    let system_id: i64 = match sqlx::query_scalar::<_, i64>(
        "SELECT id FROM star_systems WHERE galaxy_id = ? LIMIT 1"
    )
    .bind(galaxy_id)
    .fetch_optional(pool).await? {
        Some(id) => id,
        None => {
            let seed: i64 = rand::thread_rng().gen();
            sqlx::query_scalar(
                "INSERT INTO star_systems (galaxy_id, seed, x, y, z) VALUES (?, ?, 0, 0, 0) RETURNING id"
            )
            .bind(galaxy_id).bind(seed)
            .fetch_one(pool).await?
        }
    };

    // 3. Find or create a planet
    let (planet_id, planet_seed, subdivision): (i64, i64, i64) = match sqlx::query_as::<_, (i64, i64, i64)>(
        "SELECT id, seed, subdivision FROM planets WHERE star_system_id = ? LIMIT 1"
    )
    .bind(system_id)
    .fetch_optional(pool).await? {
        Some(row) => row,
        None => {
            let seed: i64 = rand::thread_rng().gen();
            let subdivision = 8i64;
            let id = sqlx::query_scalar::<_, i64>(
                "INSERT INTO planets (star_system_id, seed, x, y, subdivision) VALUES (?, ?, 0, 0, ?) RETURNING id"
            )
            .bind(system_id).bind(seed).bind(subdivision)
            .fetch_one(pool).await?;
            (id, seed, subdivision)
        }
    };

    // 4. Generate tiles lazily
    ensure_planet_tiles(pool, planet_id, planet_seed, subdivision).await?;

    // 5. Pick a random starting tile (face=0 for simplicity, random u/v)
    let n = subdivision;
    let mut rng = rand::thread_rng();
    let start_face = 0i64;
    let start_u = rng.gen_range(2..n - 2);
    let start_v = rng.gen_range(2..n - 2);

    // Ensure the starting tile is land (not ocean/water)
    let start_tile_id: i64 = sqlx::query_scalar(
        "SELECT id FROM planet_tiles WHERE planet_id=? AND face=? AND u=? AND v=?
         AND tile_type NOT IN ('water','ocean') LIMIT 1"
    )
    .bind(planet_id).bind(start_face).bind(start_u).bind(start_v)
    .fetch_optional(pool).await?
    .unwrap_or_else(|| {
        // fallback: get any non-water tile on face 0
        0 // handled below
    });

    let start_tile_id = if start_tile_id == 0 {
        sqlx::query_scalar::<_, i64>(
            "SELECT id FROM planet_tiles WHERE planet_id=? AND face=0 AND tile_type NOT IN ('water','ocean') LIMIT 1"
        )
        .bind(planet_id)
        .fetch_one(pool).await?
    } else {
        start_tile_id
    };

    // Get actual u,v for that tile
    let (actual_u, actual_v): (i64, i64) = sqlx::query_as(
        "SELECT u, v FROM planet_tiles WHERE id=?"
    )
    .bind(start_tile_id)
    .fetch_one(pool).await?;

    // 6. Spawn settler + warrior
    let settler_id = sqlx::query_scalar::<_, i64>(
        "INSERT INTO units (unit_type, hp, player_id, location_mode, planet_id, planet_face, planet_u, planet_v)
         VALUES ('settler', 100, ?, 'planet_surface', ?, ?, ?, ?) RETURNING id"
    )
    .bind(player_id).bind(planet_id).bind(start_face).bind(actual_u).bind(actual_v)
    .fetch_one(pool).await?;

    let warrior_id = sqlx::query_scalar::<_, i64>(
        "INSERT INTO units (unit_type, hp, player_id, location_mode, planet_id, planet_face, planet_u, planet_v)
         VALUES ('warrior', 80, ?, 'planet_surface', ?, ?, ?, ?) RETURNING id"
    )
    .bind(player_id).bind(planet_id).bind(start_face).bind(actual_u).bind(actual_v)
    .fetch_one(pool).await?;

    // 7. Reveal fog of war for starting position
    reveal_fog(pool, player_id, planet_id, start_face, actual_u, actual_v, subdivision, 2).await?;

    // 8. Seed starting resources
    let starter_resources = [
        ("food", 200.0), ("wood", 150.0), ("stone", 100.0), ("water", 200.0),
    ];
    for (res, amount) in &starter_resources {
        sqlx::query(
            "INSERT OR IGNORE INTO player_resources (player_id, resource_type, amount) VALUES (?, ?, ?)"
        )
        .bind(player_id).bind(res).bind(amount)
        .execute(pool).await?;
    }

    // 9. Assemble game state
    let units: Vec<Unit> = sqlx::query_as(
        "SELECT id, unit_type, is_squad, count, hp, player_id, in_battle, location_mode,
                planet_id, planet_face, planet_u, planet_v, customization
         FROM units WHERE player_id = ?"
    )
    .bind(player_id)
    .fetch_all(pool).await?;

    let visible_tile_rows: Vec<PlanetTile> = sqlx::query_as(
        "SELECT pt.id, pt.planet_id, pt.face, pt.u, pt.v, pt.tile_type, pt.yield_quality,
                pt.rare_deposit, pt.owner_player_id, pt.influence_recalc_needed
         FROM planet_tiles pt
         JOIN player_explored_tiles pet ON pet.tile_id = pt.id
         WHERE pet.player_id = ?"
    )
    .bind(player_id)
    .fetch_all(pool).await?;

    let visible_tiles = visible_tile_rows.into_iter()
        .map(|t| VisibleTile { tile: t, explored: true })
        .collect();

    Ok(GameState {
        player_id,
        planet_id,
        galaxy_id,
        system_id,
        planet_seed,
        subdivision,
        units,
        visible_tiles,
    })
}
