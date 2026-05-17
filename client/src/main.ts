import { api, type AuthResponse, type GameState, type Unit, type PlanetTile } from './net/api';
import { PlanetRenderer } from './game/PlanetRenderer';
import { HudController } from './ui/HudController';
import { AuthController } from './ui/AuthController';

// ── Loading helper ─────────────────────────────────────────────
function setLoading(pct: number, text: string) {
  (document.getElementById('loading-bar') as HTMLElement).style.width = `${pct}%`;
  (document.getElementById('loading-text') as HTMLElement).textContent = text;
}

function hideLoading() {
  const el = document.getElementById('loading')!;
  el.classList.add('fade-out');
  setTimeout(() => el.remove(), 700);
}

// ── Game class ─────────────────────────────────────────────────
class Game {
  private renderer!: PlanetRenderer;
  private hud: HudController;
  private auth: AuthController;
  private gameState: GameState | null = null;
  private selectedUnit: Unit | null = null;
  private username = '';

  constructor() {
    this.hud  = new HudController();
    this.auth = new AuthController();

    this.auth.setSuccessHandler(res => this.onAuthSuccess(res));
    this.hud.setEndTurnHandler(()  => this.onEndTurn());
    this.hud.setUnitSelectHandler(u => this.onUnitSelected(u));
  }

  async boot() {
    setLoading(10, 'Checking session…');

    const token = api.loadToken();
    if (token) {
      // Try resuming session
      try {
        setLoading(30, 'Resuming session…');
        const state = await api.getGameState();
        this.username = `Player ${state.player_id}`;
        setLoading(60, 'Loading world…');
        await this.startGame(state);
        return;
      } catch {
        api.clearToken();
      }
    }

    // Show auth
    setLoading(100, 'Ready');
    hideLoading();
    this.auth.show();
  }

  private async onAuthSuccess(res: AuthResponse) {
    this.username = res.username;
    this.auth.hide();

    const loading = document.createElement('div');
    loading.id = 'loading';
    loading.innerHTML = `
      <div class="loading-logo">Space 4X</div>
      <div class="loading-bar-wrap"><div class="loading-bar" id="loading-bar" style="width:0%"></div></div>
      <div class="loading-text" id="loading-text">Initializing…</div>
    `;
    document.getElementById('app')!.appendChild(loading);

    try {
      setLoading(20, 'Contacting server…');
      const initRes = await api.initGame();

      if (initRes.is_new_player) {
        setLoading(50, 'Generating your world…');
        await new Promise(r => setTimeout(r, 400));
      }

      setLoading(80, 'Rendering planet…');
      await this.startGame(initRes.state);
    } catch (err) {
      console.error(err);
      setLoading(100, 'Error — please refresh.');
    }
  }

  private async startGame(state: GameState) {
    this.gameState = state;

    setLoading(85, 'Building Three.js scene…');
    const container = document.getElementById('canvas-container')!;
    this.renderer = new PlanetRenderer(container);

    // Load tiles
    this.renderer.loadTiles(state.visible_tiles, state.subdivision);
    this.renderer.placeUnits(state.units, state.subdivision, state.planet_id);

    // Tile click → info panel + move selected unit
    this.renderer.setTileClickHandler(({ tile }) => {
      this.hud.showTileInfo(tile);
      if (this.selectedUnit) {
        this.tryMoveUnit(this.selectedUnit, tile);
      }
    });

    // Draw minimap
    this.renderer.drawMinimap(
      document.getElementById('minimap-canvas') as HTMLCanvasElement,
      state.visible_tiles,
      state.subdivision
    );

    // HUD
    this.hud.show();
    this.hud.setPlayerName(this.username);
    this.hud.renderUnits(state.units);
    // Starter resources (will be empty on first load, filled from DB)
    this.hud.updateResources({ food: 200, wood: 150, stone: 100, water: 200 });

    // Select first unit by default
    if (state.units.length) {
      this.selectedUnit = state.units[0];
      this.hud.renderUnits(state.units); // trigger selection highlight
    }

    setLoading(100, 'Done!');
    await new Promise(r => setTimeout(r, 200));
    hideLoading();
  }

  private onUnitSelected(unit: Unit) {
    this.selectedUnit = unit;
    if (!this.gameState) return;

    // Highlight unit's current tile
    if (unit.planet_face != null && unit.planet_u != null && unit.planet_v != null) {
      this.renderer.clearHighlights();
      this.renderer.highlightTile(unit.planet_face, unit.planet_u, unit.planet_v, 0xff6b2b);
    }
  }

  private async tryMoveUnit(unit: Unit, tile: PlanetTile) {
    if (unit.location_mode !== 'planet_surface') return;
    if (tile.tile_type === 'ocean') return;

    try {
      const res = await api.moveUnit(unit.id, tile.face, tile.u, tile.v);
      console.log(`Unit ${unit.id} moving, arriving at ${res.arrival_time}`);

      // Optimistic update
      unit.planet_face = tile.face;
      unit.planet_u    = tile.u;
      unit.planet_v    = tile.v;

      if (this.gameState) {
        // Fetch fresh state to get new fog data
        const fresh = await api.getVisibleTiles(this.gameState.planet_id);
        this.gameState.visible_tiles = fresh;
        this.renderer.loadTiles(fresh, this.gameState.subdivision);
        this.renderer.placeUnits(this.gameState.units, this.gameState.subdivision, this.gameState.planet_id);
        this.renderer.drawMinimap(
          document.getElementById('minimap-canvas') as HTMLCanvasElement,
          fresh,
          this.gameState.subdivision
        );
        this.renderer.highlightTile(tile.face, tile.u, tile.v, 0xff6b2b);
      }
    } catch (err) {
      console.error('Move failed:', err);
    }
  }

  private onEndTurn() {
    // In future: call /game/end-turn, process yields, etc.
    console.log('Turn ended');
  }
}

// ── Bootstrap ──────────────────────────────────────────────────
const game = new Game();
game.boot();
