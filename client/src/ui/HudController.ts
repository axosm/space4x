import type { GameState, Unit, PlanetTile } from '../net/api';

export class HudController {
  private turnNum = 1;
  private selectedUnitId: number | null = null;
  private onEndTurn: (() => void) | null = null;
  private onUnitSelect: ((unit: Unit) => void) | null = null;

  constructor() {
    document.getElementById('end-turn')!.addEventListener('click', () => {
      this.turnNum++;
      (document.getElementById('turn-num') as HTMLElement).textContent = String(this.turnNum);
      this.onEndTurn?.();
    });
  }

  setEndTurnHandler(fn: () => void)         { this.onEndTurn = fn; }
  setUnitSelectHandler(fn: (u: Unit) => void) { this.onUnitSelect = fn; }

  show() {
    (document.getElementById('hud') as HTMLElement).style.display = 'block';
  }

  setPlayerName(name: string) {
    (document.getElementById('player-name') as HTMLElement).textContent = name;
  }

  updateResources(resources: Record<string, number>) {
    const map: Record<string, string> = {
      food: 'res-food', wood: 'res-wood', stone: 'res-stone', water: 'res-water',
    };
    for (const [res, elId] of Object.entries(map)) {
      const el = document.getElementById(elId);
      if (el) el.textContent = Math.floor(resources[res] ?? 0).toLocaleString();
    }
  }

  renderUnits(units: Unit[]) {
    const bar = document.getElementById('unit-bar')!;
    bar.innerHTML = '';
    units.forEach(unit => {
      const card = document.createElement('div');
      card.className = 'unit-card' + (unit.id === this.selectedUnitId ? ' selected' : '');
      card.dataset['unitId'] = String(unit.id);

      const icon = unit.unit_type === 'settler' ? '🏕️' : unit.unit_type === 'warrior' ? '⚔️' : '🔵';
      const maxHp = unit.unit_type === 'settler' ? 100 : 80;
      const hpPct = Math.max(0, Math.min(100, (unit.hp / maxHp) * 100));

      card.innerHTML = `
        <div class="unit-type-icon">${icon}</div>
        <div class="unit-name">${unit.unit_type}</div>
        <div class="hp-bar"><div class="hp-fill" style="width:${hpPct}%"></div></div>
      `;
      card.addEventListener('click', () => {
        this.selectedUnitId = unit.id;
        this.renderUnits(units); // re-render to update selected state
        this.onUnitSelect?.(unit);
      });
      bar.appendChild(card);
    });
  }

  showTileInfo(tile: PlanetTile) {
    const panel = document.getElementById('tile-info')!;
    panel.style.display = 'block';

    const typeEl = document.getElementById('ti-type')!;
    typeEl.textContent = tile.tile_type;

    // Colour the type label
    const colors: Record<string, string> = {
      plains: '#4a7', forest: '#1a5', mountain: '#aaa', desert: '#ca5',
      snow: '#acf', lava: '#f44', water: '#49a', ocean: '#247',
    };
    typeEl.style.color = colors[tile.tile_type] ?? '#c8e8ff';

    (document.getElementById('ti-yield') as HTMLElement).textContent =
      `${Math.round(tile.yield_quality * 100)}%`;

    (document.getElementById('ti-owner') as HTMLElement).textContent =
      tile.owner_player_id ? `Player ${tile.owner_player_id}` : 'Unclaimed';

    const depositEl = document.getElementById('ti-deposit')!;
    if (tile.rare_deposit) {
      depositEl.style.display = 'block';
      depositEl.textContent = `⚗ ${tile.rare_deposit.replace('_', ' ')} deposit`;
    } else {
      depositEl.style.display = 'none';
    }
  }

  hideTileInfo() {
    (document.getElementById('tile-info') as HTMLElement).style.display = 'none';
  }

  getSelectedUnitId() { return this.selectedUnitId; }
}
