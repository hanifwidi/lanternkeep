// render.js — everything the player sees: the canvas board
// (terrain, translucent overlays, code-drawn unit silhouettes,
// HP bars, intent arrows, floating damage numbers) and the DOM
// side rail (status strip, turn order, unit card, damage
// forecast with stay-vs-move comparison, battle log). Overlays
// stay light: blue move at 16%, magenta threat chevrons instead
// of a pink wash, red outlines instead of red fill — the board
// must read at thumbnail size.

import { W, H, key, terrainAt, isHigh, cellName } from './grid.js';
import { defOf, HERO_ORDER } from './units.js';
import { nextWave, wavesPlaced, enemiesAlive } from './state.js';

export const TILE = 84;
export const BOARD_W = W * TILE, BOARD_H = H * TILE;

const PALETTE = {
  stone: '#46536b', stoneAlt: '#4e5c76', sand: '#9a855c', high: '#7d8f66',
  water: '#14507e', waterHi: '#2b7fb8', crate: '#8a6238', grid: 'rgba(8,12,22,0.4)',
};

export function drawBoard(ctx, state, ui, now) {
  ctx.clearRect(0, 0, BOARD_W, BOARD_H);
  drawTerrain(ctx, state, now);
  drawLighthouseGlow(ctx, state);
  drawWaveWarnings(ctx, state, ui);
  drawThreat(ctx, state, ui);
  drawMoveTiles(ctx, ui);
  drawBandPerimeter(ctx, ui);
  drawNovaArea(ctx, ui);
  drawPath(ctx, ui);
  drawLighthouse(ctx, state, now);
  drawIntentArrows(ctx, state, ui);
  drawUnits(ctx, state, ui, now);
  drawShoveArrow(ctx, ui);
  drawCursor(ctx, ui);
  drawFloaters(ctx, ui, now);
}

function tileXY(x, y) { return [x * TILE, y * TILE]; }

function drawTerrain(ctx, state, now) {
  for (let y = 0; y < H; y++) {
    for (let x = 0; x < W; x++) {
      const [px, py] = tileXY(x, y);
      const t = terrainAt(state.grid, x, y);
      if (t.water) {
        ctx.fillStyle = PALETTE.water; ctx.fillRect(px, py, TILE, TILE);
        ctx.strokeStyle = PALETTE.waterHi; ctx.lineWidth = 2.5;
        for (const off of [26, 54]) {
          ctx.beginPath();
          const wob = Math.sin((now / 900) + x * 1.3 + y * 2.1 + off) * 2;
          ctx.moveTo(px + 10, py + off + wob);
          ctx.quadraticCurveTo(px + 30, py + off - 8 + wob, px + 48, py + off + wob);
          ctx.quadraticCurveTo(px + 62, py + off + 6 + wob, px + 74, py + off + wob);
          ctx.stroke();
        }
      } else if (t.lighthouse) {
        ctx.fillStyle = '#3d4a63'; ctx.fillRect(px, py, TILE, TILE);
      } else if (t.cover) {
        ctx.fillStyle = PALETTE.stone; ctx.fillRect(px, py, TILE, TILE);
        ctx.fillStyle = PALETTE.crate;
        ctx.fillRect(px + 12, py + 14, TILE - 24, TILE - 28);
        ctx.strokeStyle = '#4d3717'; ctx.lineWidth = 4;
        ctx.strokeRect(px + 12, py + 14, TILE - 24, TILE - 28);
        ctx.beginPath();
        ctx.moveTo(px + 12, py + 14); ctx.lineTo(px + TILE - 12, py + TILE - 14);
        ctx.moveTo(px + TILE - 12, py + 14); ctx.lineTo(px + 12, py + TILE - 14);
        ctx.stroke();
      } else if (t.high) {
        ctx.fillStyle = PALETTE.high; ctx.fillRect(px, py, TILE, TILE);
        ctx.fillStyle = 'rgba(255,255,255,0.28)';
        ctx.fillRect(px + 3, py + 3, TILE - 6, 6); // bright lip
        ctx.beginPath();
        ctx.moveTo(px + TILE / 2, py + 14); ctx.lineTo(px + TILE / 2 + 13, py + 32); ctx.lineTo(px + TILE / 2 - 13, py + 32);
        ctx.closePath(); ctx.fill();
        ctx.strokeStyle = 'rgba(0,0,0,0.3)'; ctx.lineWidth = 2;
        ctx.strokeRect(px + 4, py + 4, TILE - 8, TILE - 8);
      } else if (state.grid.tiles[y * W + x] === 's') {
        ctx.fillStyle = PALETTE.sand; ctx.fillRect(px, py, TILE, TILE);
        ctx.fillStyle = 'rgba(70,56,30,0.55)';
        for (let i = 0; i < 7; i++) ctx.fillRect(px + 10 + ((x * 13 + y * 7 + i * 11) % 60), py + 12 + ((x * 7 + y * 17 + i * 9) % 52), 3.5, 3.5);
      } else {
        ctx.fillStyle = (x + y) % 2 ? PALETTE.stone : PALETTE.stoneAlt;
        ctx.fillRect(px, py, TILE, TILE);
        ctx.strokeStyle = 'rgba(255,255,255,0.05)'; ctx.lineWidth = 1;
        ctx.beginPath(); ctx.moveTo(px, py + TILE / 2); ctx.lineTo(px + TILE, py + TILE / 2); ctx.stroke();
      }
      ctx.strokeStyle = PALETTE.grid; ctx.lineWidth = 1;
      ctx.strokeRect(px + 0.5, py + 0.5, TILE - 1, TILE - 1);
      // Subtle coordinate label.
      ctx.fillStyle = 'rgba(255,255,255,0.32)';
      ctx.font = 'bold 9px system-ui, sans-serif';
      ctx.textAlign = 'left';
      ctx.fillText(cellName(x, y), px + 3, py + 11);
    }
  }
}

// One-round-ahead landing warnings: exact tiles + classes.
function drawWaveWarnings(ctx, state, ui) {
  if (state.phase !== 'player') return;
  const nw = nextWave(state);
  if (!nw || nw.round !== state.turn + 1) return;
  ctx.font = 'bold 13px system-ui, sans-serif';
  ctx.textAlign = 'center';
  for (const u of nw.units) {
    const [px, py] = tileXY(u.x, u.y);
    ctx.strokeStyle = 'rgba(251,191,36,0.95)'; ctx.lineWidth = 2.5;
    ctx.setLineDash([7, 5]);
    ctx.strokeRect(px + 3, py + 3, TILE - 6, TILE - 6);
    ctx.setLineDash([]);
    ctx.fillStyle = 'rgba(251,191,36,0.95)';
    ctx.fillText('R' + nw.round + ' ' + defOf(u.kind).name[0], px + TILE / 2, py + TILE - 14);
  }
}

// Threat, default view: no markers on empty tiles — one 14px
// pink chevron above each hero a raider currently targets. The
// full tile viz (corner chevrons + 10% diagonal hatch) lives
// behind the Threat toggle or an inspected raider.
function drawThreat(ctx, state, ui) {
  if (state.phase !== 'player') return;
  if (ui.threatHatch || ui.inspectedId) {
    const tiles = ui.inspectedId && ui.possible ? ui.possible.get(ui.inspectedId) : ui.threat;
    if (tiles) {
      ctx.fillStyle = 'rgba(232,121,249,0.9)';
      for (const k of tiles) {
        const [x, y] = k.split(',').map(Number);
        const [px, py] = tileXY(x, y);
        ctx.beginPath();
        ctx.moveTo(px + 4, py + 14); ctx.lineTo(px + 14, py + 4); ctx.lineTo(px + 14, py + 10); ctx.lineTo(px + 10, py + 14);
        ctx.closePath(); ctx.fill();
        ctx.beginPath();
        ctx.moveTo(px + TILE - 4, py + TILE - 14); ctx.lineTo(px + TILE - 14, py + TILE - 4); ctx.lineTo(px + TILE - 14, py + TILE - 10); ctx.lineTo(px + TILE - 10, py + TILE - 14);
        ctx.closePath(); ctx.fill();
        ctx.strokeStyle = 'rgba(232,121,249,0.35)'; ctx.lineWidth = 2;
        ctx.beginPath();
        ctx.moveTo(px + 6, py + TILE - 6); ctx.lineTo(px + TILE - 6, py + 6);
        ctx.stroke();
      }
    }
  }
  if (ui.intents) {
    const seen = new Set();
    for (const plan of ui.intents.values()) {
      if (!plan.attack || plan.attack.kind === 'lighthouse') continue;
      // A previewed hero is threatened at its destination tile.
      const gx = ui.ghost && ui.selected && plan.attack.id === ui.selected.id ? ui.ghost.x : plan.attack.x;
      const gy = ui.ghost && ui.selected && plan.attack.id === ui.selected.id ? ui.ghost.y : plan.attack.y;
      const k = gx + ',' + gy;
      if (seen.has(k)) continue;
      seen.add(k);
      const cx = gx * TILE + TILE / 2, cy = gy * TILE + 4;
      ctx.beginPath();
      ctx.moveTo(cx - 7, cy); ctx.lineTo(cx + 7, cy); ctx.lineTo(cx, cy + 9);
      ctx.closePath();
      ctx.fillStyle = '#e879f9'; ctx.fill();
      ctx.strokeStyle = 'rgba(6,10,20,0.85)'; ctx.lineWidth = 1.5; ctx.stroke();
    }
  }
}

function drawMoveTiles(ctx, ui) {
  if (!ui.moveTiles || !ui.selected) return;
  for (const node of ui.moveTiles.values()) {
    if (node.x === ui.selected.x && node.y === ui.selected.y) continue;
    const [px, py] = tileXY(node.x, node.y);
    ctx.fillStyle = 'rgba(96,165,250,0.16)';
    ctx.fillRect(px + 1, py + 1, TILE - 2, TILE - 2);
    ctx.strokeStyle = 'rgba(147,197,253,0.55)'; ctx.lineWidth = 1.5;
    ctx.strokeRect(px + 1, py + 1, TILE - 2, TILE - 2);
  }
}

// Thin red perimeter around the weapon band; red corner brackets
// on legal targets; double outline on the chosen foe.
function drawBandPerimeter(ctx, ui) {
  if (!ui.bandTiles || !ui.selected || ui.selected.acted) return;
  const inBand = new Set(ui.bandTiles.map((t) => key(t.x, t.y)));
  ctx.strokeStyle = 'rgba(248,113,113,0.5)'; ctx.lineWidth = 2;
  for (const t of ui.bandTiles) {
    const [px, py] = tileXY(t.x, t.y);
    ctx.beginPath();
    if (!inBand.has(key(t.x, t.y - 1))) { ctx.moveTo(px, py); ctx.lineTo(px + TILE, py); }
    if (!inBand.has(key(t.x, t.y + 1))) { ctx.moveTo(px, py + TILE); ctx.lineTo(px + TILE, py + TILE); }
    if (!inBand.has(key(t.x - 1, t.y))) { ctx.moveTo(px, py); ctx.lineTo(px, py + TILE); }
    if (!inBand.has(key(t.x + 1, t.y))) { ctx.moveTo(px + TILE, py); ctx.lineTo(px + TILE, py + TILE); }
    ctx.stroke();
  }
  ctx.strokeStyle = 'rgba(248,113,113,0.98)'; ctx.lineWidth = 3.5;
  for (const t of ui.attackTiles || []) {
    const [px, py] = tileXY(t.x, t.y);
    const L = 16;
    ctx.beginPath();
    ctx.moveTo(px + 3, py + 3 + L); ctx.lineTo(px + 3, py + 3); ctx.lineTo(px + 3 + L, py + 3);
    ctx.moveTo(px + TILE - 3 - L, py + 3); ctx.lineTo(px + TILE - 3, py + 3); ctx.lineTo(px + TILE - 3, py + 3 + L);
    ctx.moveTo(px + TILE - 3, py + TILE - 3 - L); ctx.lineTo(px + TILE - 3, py + TILE - 3); ctx.lineTo(px + TILE - 3 - L, py + TILE - 3);
    ctx.moveTo(px + 3 + L, py + TILE - 3); ctx.lineTo(px + 3, py + TILE - 3); ctx.lineTo(px + 3, py + TILE - 3 - L);
    ctx.stroke();
  }
  if (ui.previewTarget) {
    const [px, py] = tileXY(ui.previewTarget.x, ui.previewTarget.y);
    ctx.strokeStyle = '#fbbf24'; ctx.lineWidth = 3;
    ctx.strokeRect(px + 2, py + 2, TILE - 4, TILE - 4);
    ctx.strokeRect(px + 7, py + 7, TILE - 14, TILE - 14);
  }
}

function drawNovaArea(ctx, ui) {
  if (!ui.novaArea || !ui.novaArea.length) return;
  const xs = ui.novaArea.map((t) => t.x), ys = ui.novaArea.map((t) => t.y);
  const x0 = Math.min(...xs) * TILE, y0 = Math.min(...ys) * TILE;
  const x1 = (Math.max(...xs) + 1) * TILE, y1 = (Math.max(...ys) + 1) * TILE;
  ctx.fillStyle = 'rgba(251,146,60,0.08)';
  ctx.fillRect(x0, y0, x1 - x0, y1 - y0);
  ctx.strokeStyle = 'rgba(253,186,116,0.98)'; ctx.lineWidth = 6;
  ctx.strokeRect(x0 + 2, y0 + 2, x1 - x0 - 4, y1 - y0 - 4);
}

function drawPath(ctx, ui) {
  if (!ui.path || ui.path.length < 2) return;
  ctx.strokeStyle = '#22d3ee'; ctx.lineWidth = 5; ctx.lineCap = 'round'; ctx.lineJoin = 'round';
  ctx.beginPath();
  ui.path.forEach((p, i) => {
    const cx = p.x * TILE + TILE / 2, cy = p.y * TILE + TILE / 2 + 8;
    if (i === 0) ctx.moveTo(cx, cy); else ctx.lineTo(cx, cy);
  });
  ctx.stroke();
  const end = ui.path[ui.path.length - 1];
  ctx.strokeStyle = '#fff'; ctx.lineWidth = 3;
  ctx.beginPath(); ctx.arc(end.x * TILE + TILE / 2, end.y * TILE + TILE / 2 + 8, 13, 0, Math.PI * 2); ctx.stroke();
}

// Warm glow + narrow beam, painted under every overlay and
// unit at 8–12% so the light reads without hiding the board.
function drawLighthouseGlow(ctx, state) {
  const lh = state.grid.lighthouse;
  const cx = lh.x * TILE + TILE / 2, cy = lh.y * TILE + TILE / 2 - 22;
  const grad = ctx.createRadialGradient(cx, cy, 6, cx, cy, TILE * 2.1);
  grad.addColorStop(0, 'rgba(255,214,120,0.11)');
  grad.addColorStop(1, 'rgba(255,214,120,0)');
  ctx.fillStyle = grad;
  ctx.beginPath(); ctx.arc(cx, cy, TILE * 2.1, 0, Math.PI * 2); ctx.fill();
  ctx.fillStyle = 'rgba(255,214,120,0.08)';
  ctx.beginPath();
  ctx.moveTo(cx, cy);
  ctx.lineTo(BOARD_W, TILE * 0.4);
  ctx.lineTo(BOARD_W, TILE * 1.7);
  ctx.closePath(); ctx.fill();
}

function drawLighthouse(ctx, state, now) {
  const lh = state.grid.lighthouse;
  const cx = lh.x * TILE + TILE / 2, cy = lh.y * TILE + TILE / 2;
  ctx.fillStyle = '#e8e4d8';
  ctx.beginPath();
  ctx.moveTo(cx - 15, cy + 30); ctx.lineTo(cx - 9, cy - 16); ctx.lineTo(cx + 9, cy - 16); ctx.lineTo(cx + 15, cy + 30);
  ctx.closePath(); ctx.fill();
  ctx.fillStyle = '#c0392b';
  ctx.fillRect(cx - 12.5, cy + 4, 25, 9);
  ctx.fillRect(cx - 10.5, cy - 12, 21, 7);
  ctx.fillStyle = '#ffd678';
  ctx.beginPath(); ctx.arc(cx, cy - 22, 7.5, 0, Math.PI * 2); ctx.fill();
  ctx.strokeStyle = '#7a5a1d'; ctx.lineWidth = 2; ctx.stroke();
  ctx.fillStyle = '#2c3e50';
  ctx.beginPath(); ctx.moveTo(cx - 11, cy - 28); ctx.lineTo(cx, cy - 37); ctx.lineTo(cx + 11, cy - 28); ctx.closePath(); ctx.fill();
  drawHpBar(ctx, lh.x * TILE + 6, lh.y * TILE + TILE - 11, TILE - 12, state.lighthouse.hp, state.lighthouse.maxHp, '#ffd678');
  ctx.fillStyle = '#fff';
  ctx.font = 'bold 12px system-ui, sans-serif';
  ctx.textAlign = 'center';
  ctx.fillText(state.lighthouse.hp + '/' + state.lighthouse.maxHp, cx, cy + 44);
}

function drawHpBar(ctx, x, y, w, hp, maxHp, color) {
  ctx.fillStyle = 'rgba(0,0,0,0.6)';
  ctx.fillRect(x - 1, y - 1, w + 2, 9);
  ctx.fillStyle = '#3a3f4a';
  ctx.fillRect(x, y, w, 7);
  const frac = Math.max(0, hp / maxHp);
  ctx.fillStyle = frac > 0.5 ? (color || '#7fd08a') : frac > 0.25 ? '#f2c14e' : '#e06c5a';
  ctx.fillRect(x, y, Math.round(w * frac), 7);
  ctx.strokeStyle = 'rgba(255,255,255,0.55)'; ctx.lineWidth = 1;
  ctx.strokeRect(x - 0.5, y - 0.5, w + 1, 8);
}

function drawIntentArrows(ctx, state, ui) {
  if (!ui.intents || state.phase !== 'player') return;
  // A committed preview (attack, Shove, Nova…) owns the frame:
  // unrelated enemy intent lines step aside until it resolves.
  if (ui.shovePreview || ui.novaArea || (ui.preview && ui.preview.action)) return;
  for (const e of state.units) {
    if (!e.alive || e.role !== 'enemy') continue;
    const plan = ui.intents.get(e.id);
    if (!plan || plan.kind === 'stunned') continue;
    const x1 = e.x * TILE + TILE / 2, y1 = e.y * TILE + TILE / 2 + 8;
    const x2 = plan.moveTo.x * TILE + TILE / 2, y2 = plan.moveTo.y * TILE + TILE / 2 + 8;
    ctx.strokeStyle = 'rgba(232,121,249,0.65)'; ctx.lineWidth = 2.5;
    ctx.setLineDash([6, 5]);
    ctx.beginPath(); ctx.moveTo(x1, y1); ctx.lineTo(x2, y2); ctx.stroke();
    ctx.setLineDash([]);
    if (plan.attack) {
      const tx = plan.attack.x * TILE + TILE / 2, ty = plan.attack.y * TILE + TILE / 2 + 8;
      ctx.strokeStyle = 'rgba(248,113,113,0.85)'; ctx.lineWidth = 2.5;
      ctx.beginPath(); ctx.moveTo(x2, y2); ctx.lineTo(tx, ty); ctx.stroke();
      const ang = Math.atan2(ty - y2, tx - x2);
      ctx.fillStyle = 'rgba(248,113,113,0.9)';
      ctx.beginPath();
      ctx.moveTo(tx - 14 * Math.cos(ang), ty - 14 * Math.sin(ang));
      ctx.lineTo(tx - 24 * Math.cos(ang - 0.4), ty - 24 * Math.sin(ang - 0.4));
      ctx.lineTo(tx - 24 * Math.cos(ang + 0.4), ty - 24 * Math.sin(ang + 0.4));
      ctx.closePath(); ctx.fill();
    }
  }
}

function drawUnits(ctx, state, ui, now) {
  const sorted = [...state.units].filter((u) => u.alive).sort((a, b) => a.y - b.y);
  for (const u of sorted) {
    const rp = ui.renderPos.get(u.id) || { x: u.x, y: u.y };
    // While a destination is previewed the origin holds only a
    // hollow 42px cyan ring — never a second character.
    const hollow = ui.ghost && ui.selected && u.id === ui.selected.id && !u.moved;
    if (hollow) {
      ctx.strokeStyle = 'rgba(34,211,238,0.55)'; ctx.lineWidth = 3;
      ctx.beginPath(); ctx.arc(u.x * TILE + TILE / 2, u.y * TILE + TILE / 2 + 10, 21, 0, Math.PI * 2); ctx.stroke();
      continue;
    }
    drawUnit(ctx, state, ui, u, rp.x, rp.y, now, false);
  }
  // The previewed destination shows the hero at full strength.
  if (ui.ghost && ui.selected && ui.selected.alive && !ui.selected.moved) {
    drawUnit(ctx, state, ui, ui.selected, ui.ghost.x, ui.ghost.y, now, true);
  }
}

function drawUnit(ctx, state, ui, u, gx, gy, now, ghost) {
  const cx = gx * TILE + TILE / 2, cy = gy * TILE + TILE / 2 + 6;
  const def = defOf(u.kind);
  const isSel = !ghost && ui.selected && ui.selected.id === u.id;
  ctx.save();
  ctx.fillStyle = 'rgba(0,0,0,0.35)';
  ctx.beginPath(); ctx.ellipse(cx, cy + 24, 22, 7, 0, 0, Math.PI * 2); ctx.fill();
  // Base shape differs by side: round for heroes, diamond for foes.
  ctx.fillStyle = def.dark;
  ctx.strokeStyle = u.role === 'hero' ? '#93c5fd' : '#fca5a5';
  ctx.lineWidth = isSel ? 4 : 2.5;
  ctx.beginPath();
  if (u.role === 'hero') ctx.arc(cx, cy + 4, 23, 0, Math.PI * 2);
  else { ctx.moveTo(cx, cy - 19); ctx.lineTo(cx + 23, cy + 4); ctx.lineTo(cx, cy + 27); ctx.lineTo(cx - 23, cy + 4); ctx.closePath(); }
  ctx.fill(); ctx.stroke();
  if (isSel) {
    ctx.strokeStyle = '#fff'; ctx.lineWidth = 2;
    ctx.beginPath(); ctx.arc(cx, cy + 4, 28 + Math.sin(now / 200) * 1.5, 0, Math.PI * 2); ctx.stroke();
  }
  if (ghost) {
    ctx.strokeStyle = '#22d3ee'; ctx.lineWidth = 2.5;
    ctx.beginPath(); ctx.arc(cx, cy + 4, 27, 0, Math.PI * 2); ctx.stroke();
  }
  drawSilhouette(ctx, u.kind, cx, cy, def, u.role === 'hero' && u.acted && !ghost);
  ctx.restore();
  if (ghost) return;
  // HP bar on the tile's bottom edge; number just above its right end.
  drawHpBar(ctx, gx * TILE + 6, gy * TILE + TILE - 11, TILE - 12, u.hp, u.maxHp);
  ctx.font = 'bold 12px system-ui, sans-serif';
  ctx.textAlign = 'right';
  ctx.strokeStyle = 'rgba(0,0,0,0.7)'; ctx.lineWidth = 3;
  ctx.strokeText(u.hp + '', gx * TILE + TILE - 7, gy * TILE + TILE - 14);
  ctx.fillStyle = '#fff';
  ctx.fillText(u.hp + '', gx * TILE + TILE - 7, gy * TILE + TILE - 14);
  ctx.font = 'bold 10px system-ui, sans-serif';
  ctx.textAlign = 'center';
  ctx.fillStyle = u.role === 'hero' ? '#dbeafe' : '#fecaca';
  ctx.fillText(u.role === 'enemy' ? '#' + String(u.spawnId).padStart(2, '0') + ' ' + def.name : def.name, cx, gy * TILE + 21);
  if (u.stunned) drawIcon(ctx, cx + 20, cy - 28, 'stun');
  if (u.bulwark) drawIcon(ctx, cx - 20, cy - 28, 'shield');
  if (u.role === 'enemy' && state.bulwarkMarks && state.bulwarkMarks.has(u.id)) drawIcon(ctx, cx - 20, cy - 28, 'taunt');
  if (u.role === 'enemy' && ui.intents && ui.intents.has(u.id) && state.phase === 'player' && !ui.shovePreview && !ui.novaArea) {
    const plan = ui.intents.get(u.id);
    const kind = plan.taunted ? 'taunt' : plan.kind === 'attack-lighthouse' ? 'flame' : plan.kind === 'attack-hero' ? 'sword' : plan.kind === 'stunned' ? 'stun' : 'boot';
    drawIcon(ctx, cx, cy - 50, kind);
  }
  if (u.role === 'hero' && u.acted) {
    ctx.fillStyle = 'rgba(10,14,24,0.3)';
    ctx.beginPath(); ctx.arc(cx, cy + 4, 23, 0, Math.PI * 2); ctx.fill();
  }
}

function drawSilhouette(ctx, kind, cx, cy, def, dim) {
  ctx.save();
  ctx.translate(cx, cy);
  ctx.globalAlpha = dim ? 0.7 : 1;
  ctx.fillStyle = def.color;
  ctx.strokeStyle = def.color;
  ctx.lineWidth = 3.5;
  ctx.lineCap = 'round';
  // 2.5px dark outline on every filled shape so silhouettes
  // separate from stone, sand and the lighthouse glow alike.
  const ink = () => { ctx.strokeStyle = 'rgba(6,10,20,0.9)'; ctx.lineWidth = 2.5; ctx.stroke(); ctx.strokeStyle = def.color; ctx.lineWidth = 3.5; };
  const head = () => { ctx.beginPath(); ctx.arc(0, -11, 6.5, 0, Math.PI * 2); ctx.fill(); ink(); };
  const body = (w) => { ctx.beginPath(); ctx.moveTo(-w, 17); ctx.lineTo(-w + 3, -4); ctx.lineTo(w - 3, -4); ctx.lineTo(w, 17); ctx.closePath(); ctx.fill(); ink(); };
  switch (def.shape) {
    case 'knight': // square shield
      body(11); head();
      ctx.fillRect(-2, -24, 4, 9);
      ctx.beginPath();
      ctx.moveTo(-16, -4); ctx.lineTo(-5, -4); ctx.lineTo(-5, 14); ctx.lineTo(-16, 14);
      ctx.closePath(); ctx.fill(); ink();
      ctx.strokeStyle = '#fff3c4'; ctx.lineWidth = 2; ctx.strokeRect(-14, -2, 7, 14);
      ctx.strokeStyle = def.color; ctx.lineWidth = 3.5;
      ctx.beginPath(); ctx.moveTo(9, 13); ctx.lineTo(19, -9); ctx.stroke();
      break;
    case 'archer': // curved bow
      body(9); head();
      ctx.beginPath(); ctx.moveTo(-7, -15); ctx.lineTo(0, -24); ctx.lineTo(7, -15); ctx.closePath(); ctx.fill(); ink();
      ctx.beginPath(); ctx.arc(12, 0, 14, -1.25, 1.25); ctx.stroke();
      ctx.lineWidth = 1.5;
      ctx.beginPath(); ctx.moveTo(16, -13); ctx.lineTo(16, 13); ctx.stroke();
      ctx.lineWidth = 3.5;
      ctx.beginPath(); ctx.moveTo(1, 0); ctx.lineTo(16, 0); ctx.stroke();
      break;
    case 'mage': // triangular mantle
      ctx.beginPath(); ctx.moveTo(-14, 17); ctx.lineTo(0, -8); ctx.lineTo(14, 17); ctx.closePath(); ctx.fill(); ink();
      head();
      ctx.beginPath(); ctx.moveTo(-10, -15); ctx.lineTo(0, -32); ctx.lineTo(10, -15); ctx.closePath(); ctx.fill(); ink();
      ctx.beginPath(); ctx.moveTo(14, 17); ctx.lineTo(14, -17); ctx.stroke();
      ctx.beginPath(); ctx.arc(14, -20, 5, 0, Math.PI * 2); ctx.fill(); ink();
      break;
    case 'cleric': // round halo
      body(10); head();
      ctx.strokeStyle = '#ffd678'; ctx.lineWidth = 3;
      ctx.beginPath(); ctx.ellipse(0, -24, 9, 3.5, 0, 0, Math.PI * 2); ctx.stroke();
      ctx.strokeStyle = def.color; ctx.lineWidth = 3.5;
      ctx.beginPath(); ctx.moveTo(-14, 17); ctx.lineTo(-14, -18); ctx.stroke();
      ctx.fillStyle = '#ffd678';
      ctx.fillRect(-18, -25, 8, 11);
      break;
    case 'raider':
      body(10); head();
      ctx.beginPath(); ctx.moveTo(-6, -17); ctx.lineTo(-3, -23); ctx.lineTo(0, -17); ctx.lineTo(3, -23); ctx.lineTo(6, -17); ctx.stroke();
      ctx.beginPath(); ctx.moveTo(10, 13); ctx.lineTo(17, -7); ctx.stroke();
      ctx.beginPath(); ctx.moveTo(17, -11); ctx.lineTo(24, -4); ctx.lineTo(17, 1); ctx.closePath(); ctx.fill();
      break;
    case 'slinger':
      body(9); head();
      ctx.beginPath(); ctx.arc(13, -9, 7.5, 0, Math.PI * 2); ctx.stroke();
      ctx.beginPath(); ctx.moveTo(6, -2); ctx.lineTo(13, -15); ctx.stroke();
      ctx.beginPath(); ctx.arc(-11, 9, 4.5, 0, Math.PI * 2); ctx.fill();
      break;
    case 'brute':
      body(16); head();
      ctx.beginPath(); ctx.moveTo(-8, -15); ctx.lineTo(-15, -24); ctx.stroke();
      ctx.beginPath(); ctx.moveTo(8, -15); ctx.lineTo(15, -24); ctx.stroke();
      ctx.lineWidth = 6;
      ctx.beginPath(); ctx.moveTo(15, 15); ctx.lineTo(22, -11); ctx.stroke();
      break;
    case 'torch':
      body(9); head();
      ctx.beginPath(); ctx.moveTo(12, 15); ctx.lineTo(12, -9); ctx.stroke();
      ctx.fillStyle = '#ffb03c';
      ctx.beginPath(); ctx.moveTo(12, -24); ctx.quadraticCurveTo(20, -13, 12, -7); ctx.quadraticCurveTo(4, -13, 12, -24); ctx.fill(); ink();
      ctx.fillStyle = def.color;
      break;
  }
  ctx.restore();
}

function drawIcon(ctx, x, y, kind) {
  ctx.save();
  ctx.translate(x, y);
  ctx.fillStyle = 'rgba(10,14,24,0.78)';
  ctx.beginPath(); ctx.arc(0, 0, 9.5, 0, Math.PI * 2); ctx.fill();
  ctx.strokeStyle = kind === 'taunt' ? '#e879f9' : '#fbbf24'; ctx.lineWidth = 1.5;
  ctx.beginPath(); ctx.arc(0, 0, 9.5, 0, Math.PI * 2); ctx.stroke();
  ctx.fillStyle = kind === 'taunt' ? '#e879f9' : '#fbbf24';
  ctx.strokeStyle = ctx.fillStyle; ctx.lineWidth = 2;
  if (kind === 'sword') {
    ctx.beginPath(); ctx.moveTo(-4, 5); ctx.lineTo(4, -5); ctx.stroke();
    ctx.beginPath(); ctx.moveTo(-5, 1); ctx.lineTo(-1, 5); ctx.stroke();
  } else if (kind === 'flame') {
    ctx.beginPath(); ctx.moveTo(0, -6); ctx.quadraticCurveTo(5, 0, 0, 5); ctx.quadraticCurveTo(-5, 0, 0, -6); ctx.fill();
  } else if (kind === 'boot') {
    ctx.beginPath(); ctx.moveTo(-3, -5); ctx.lineTo(1, -5); ctx.lineTo(1, 2); ctx.lineTo(5, 4); ctx.lineTo(5, 6); ctx.lineTo(-3, 6); ctx.closePath(); ctx.fill();
  } else if (kind === 'shield') {
    ctx.beginPath(); ctx.moveTo(-4, -5); ctx.lineTo(4, -5); ctx.lineTo(4, 1); ctx.lineTo(0, 6); ctx.lineTo(-4, 1); ctx.closePath(); ctx.fill();
  } else if (kind === 'taunt') {
    ctx.font = 'bold 11px system-ui, sans-serif'; ctx.textAlign = 'center'; ctx.fillText('!', 0, 4);
  } else if (kind === 'stun') {
    ctx.font = 'bold 11px system-ui, sans-serif'; ctx.textAlign = 'center'; ctx.fillText('✦', 0, 4);
  }
  ctx.restore();
}

function drawShoveArrow(ctx, ui) {
  if (!ui.shovePreview) return;
  const { from, to, kind } = ui.shovePreview;
  const x1 = from.x * TILE + TILE / 2, y1 = from.y * TILE + TILE / 2 + 8;
  const x2 = to.x * TILE + TILE / 2, y2 = to.y * TILE + TILE / 2 + 8;
  if (kind === 'drown') {
    ctx.strokeStyle = '#38bdf8'; ctx.lineWidth = 4;
    ctx.beginPath(); ctx.arc(x2, y2, 29, 0, Math.PI * 2); ctx.stroke();
  }
  ctx.strokeStyle = kind === 'drown' ? '#38bdf8' : '#fbbf24';
  ctx.lineWidth = 10; ctx.lineCap = 'round';
  ctx.beginPath(); ctx.moveTo(x1, y1); ctx.lineTo(x2, y2); ctx.stroke();
  const ang = Math.atan2(y2 - y1, x2 - x1);
  ctx.fillStyle = ctx.strokeStyle;
  ctx.beginPath();
  ctx.moveTo(x2, y2);
  ctx.lineTo(x2 - 24 * Math.cos(ang - 0.45), y2 - 24 * Math.sin(ang - 0.45));
  ctx.lineTo(x2 - 24 * Math.cos(ang + 0.45), y2 - 24 * Math.sin(ang + 0.45));
  ctx.closePath(); ctx.fill();
}

function drawCursor(ctx, ui) {
  if (!ui.cursor) return;
  const [px, py] = tileXY(ui.cursor.x, ui.cursor.y);
  ctx.strokeStyle = 'rgba(255,255,255,0.7)'; ctx.lineWidth = 2;
  ctx.setLineDash([6, 4]);
  ctx.strokeRect(px + 2, py + 2, TILE - 4, TILE - 4);
  ctx.setLineDash([]);
}

function drawFloaters(ctx, ui, now) {
  ctx.textAlign = 'center';
  for (const f of ui.floaters) {
    const t = f.frozen ? 0.3 : Math.min(1, (now - f.born) / 1100);
    if (t >= 1 && !f.frozen) continue;
    const x = f.x * TILE + TILE / 2;
    // Frozen Nova numbers sit low in the tile, clear of the
    // 3×3 perimeter and the unit name above them.
    const y = f.frozen ? f.y * TILE + 52 : f.y * TILE + 16 - t * 22;
    ctx.globalAlpha = f.frozen ? 1 : 1 - t * 0.6;
    ctx.font = 'bold ' + (f.size || 24) + 'px system-ui, sans-serif';
    ctx.strokeStyle = 'rgba(0,0,0,0.75)'; ctx.lineWidth = f.frozen ? 4 : 5;
    ctx.strokeText(f.text, x, y);
    ctx.fillStyle = f.color || '#fff';
    ctx.fillText(f.text, x, y);
    ctx.globalAlpha = 1;
  }
}

// ---- DOM rail ----------------------------------------------------

export function renderStatus(el, state, ui) {
  const s = state;
  el.innerHTML =
    'LIGHT ' + s.lighthouse.hp + '/' + s.lighthouse.maxHp +
    ' · Round ' + s.turn + '/' + s.mission.cap +
    ' · Wave ' + wavesPlaced(s) + '/' + s.totalWaves +
    ' · Defeated ' + s.kills + '/' + s.totalEnemies +
    ' · ' + (s.phase === 'player' ? 'Your phase' : s.phase === 'enemy' ? 'Enemy phase' : s.phase === 'won' ? 'Victory' : 'Defeat') +
    ' <span class="seed-dim">Seed ' + s.seed + '</span>';
}

export function renderObjective(el, state, ui) {
  const s = state;
  const nw = nextWave(s);
  let waveText = 'All waves placed — finish them!';
  if (nw) {
    const cells = nw.units.map((u) => '#' + String(u.spawnId).padStart(2, '0') + ' ' + defOf(u.kind).name + ' ' + cellName(u.x, u.y)).join(', ');
    waveText = (nw.round === s.turn + 1 ? 'NEXT ROUND ' : 'Wave ') + 'R' + nw.round + ': ' + cells;
  }
  el.innerHTML = '<b>' + escapeHtml(s.mission.name) + '</b> — ' + escapeHtml(s.mission.goal) +
    '<br><span class="wave-line">' + escapeHtml(waveText) + '</span>' +
    (ui.lastResult ? '<br><span class="last-result">Last: ' + escapeHtml(ui.lastResult) + '</span>' : '');
}

// 28px portrait glyphs matching the board silhouettes.
function portraitSvg(kind, def) {
  const glyph = {
    knight: '<path d="M9 5h10v8l-5 7-5-7z"/>',
    archer: '<path d="M9 4a11 11 0 0 1 0 20" fill="none" stroke-width="2.5"/><path d="M6 14h13" fill="none" stroke-width="2"/>',
    mage: '<path d="M14 3l8 19H6z"/>',
    cleric: '<ellipse cx="14" cy="7" rx="6" ry="2.4" fill="none" stroke-width="2"/><circle cx="14" cy="15" r="5"/>',
    raider: '<path d="M14 4l7 10-7 10-7-10z"/>',
    slinger: '<circle cx="14" cy="14" r="7"/>',
    brute: '<path d="M5 8h18v13H5z"/>',
    torch: '<path d="M14 3c4 5 4 9 0 12-4-3-4-7 0-12z"/>',
  }[kind] || '<circle cx="14" cy="14" r="6"/>';
  return '<svg class="portrait" viewBox="0 0 28 28" aria-hidden="true"><circle cx="14" cy="14" r="13" fill="' + def.dark + '"/><g fill="' + def.color + '" stroke="' + def.color + '">' + glyph + '</g></svg>';
}

export function renderTurnStrip(el, state, ui) {
  const chips = ['<span class="strip-label">CHOOSE NEXT</span>'];
  for (const kind of HERO_ORDER) {
    const u = state.units.find((x) => x.kind === kind);
    const def = defOf(kind);
    const sel = ui.selected && ui.selected.id === u.id && u.alive && !u.acted;
    const cls = !u.alive ? 'chip down' : u.acted ? 'chip acted' : sel ? 'chip sel' : 'chip ready';
    const label = !u.alive ? def.name + ' DOWN' : (u.acted ? '✓ ' : '') + (sel ? def.name.toUpperCase() : def.name);
    chips.push('<span class="' + cls + '" title="' + def.name + ' ' + (u.alive ? u.hp + '/' + u.maxHp + ' HP' : 'down') + '">' + portraitSvg(kind, def) + label + '</span>');
  }
  chips.push('<span class="strip-divider"></span><span class="strip-label enemy-label">ENEMY</span>');
  for (const e of enemiesAlive(state)) {
    const plan = ui.intents ? ui.intents.get(e.id) : null;
    let intent = 'advance toward the light';
    if (plan) {
      if (plan.kind === 'stunned') intent = 'STUNNED — skips its activation';
      else if (plan.taunted) intent = 'TAUNTED → KNIGHT ' + plan.pv.hit + '% · ' + plan.pv.dmg + ' DMG';
      else if (plan.attack && plan.attack.kind === 'lighthouse') intent = 'NOW → Light ' + plan.pv.dmg + ' fixed';
      else if (plan.attack) intent = 'NOW → ' + defOf(plan.attack.kind).name + ' ' + plan.pv.hit + '% · ' + plan.pv.dmg + ' DMG';
    }
    chips.push('<span class="chip foe" title="#' + String(e.spawnId).padStart(2, '0') + ' ' + defOf(e.kind).name + ' ' + e.hp + '/' + e.maxHp + ' HP — ' + intent + '">' + portraitSvg(e.kind, defOf(e.kind)) + '#' + String(e.spawnId).padStart(2, '0') + '</span>');
  }
  el.innerHTML = chips.join('');
}

export function renderUnitCard(el, state, ui) {
  const u = ui.selected;
  if (!u) {
    el.innerHTML = '<div class="card-empty">Select a keeper (click, Tab). Click a raider to inspect its POSSIBLE tiles and NOW target.</div>';
    return;
  }
  const def = defOf(u.kind);
  const eff = ui.ghost && !u.moved ? ui.ghost : u;
  const rangeMax = def.rMax + (def.archerBonus && isHigh(state.grid, eff.x, eff.y) ? 1 : 0);
  const rangeText = def.rMin === rangeMax ? def.rMin : def.rMin + '–' + rangeMax;
  const abs = (def.abilities || []).map((a, i) => {
    const ready = state.turn >= (u.readyRound[a.id] || 1);
    const cdText = ready ? 'Ready' : 'Ready round ' + (u.readyRound[a.id] || 1);
    return '<button class="ability' + (ui.mode === a.id ? ' active' : '') + '" data-ability="' + a.id + '" title="' + escapeHtml(a.desc) + '"' + (!ready || u.acted ? ' disabled' : '') + '>' +
      (i + 1) + ' · ' + a.name + ' <span class="cd">' + cdText + '</span></button>';
  }).join('');
  el.innerHTML =
    '<div class="unit-head"><span class="unit-name" style="color:' + def.color + '">' + def.name.toUpperCase() + ' · MOVE ' + def.move + ' · RANGE ' + rangeText + '</span></div>' +
    '<div class="unit-stats">HP ' + u.hp + '/' + u.maxHp + ' · ' + def.weapon + ' · dmg ' + def.dmg + ' · at ' + cellName(u.x, u.y) + (ui.ghost && !u.moved ? ' → ' + cellName(ui.ghost.x, ui.ghost.y) : '') + '</div>' +
    '<div class="unit-blurb">' + def.blurb + '</div>' +
    '<div class="unit-state">' + (u.acted ? 'Acted this round.' : u.moved ? 'Moved — attack, skill, Wait, or Undo.' : 'Hover a blue tile to preview; click to confirm.') + '</div>' +
    abs +
    (!u.acted ? '<button class="ability wait-btn" data-action="wait">Wait (end this keeper\'s activation)</button>' : '') +
    (u.undo && !u.acted ? '<button class="ability undo" data-action="undo">Undo move</button>' : '');
}

export function renderPreview(el, state, ui) {
  const pv = ui.preview;
  if (!pv) {
    el.innerHTML = '<div class="pv-title">Forecast</div>' +
      '<div class="pv-note">Hover an enemy to see the exact math before you commit. Base 90% · HIGH GROUND +10/+2 · CRATE COVER −25/−3 · FLANK +15/+3 · EXTENDED −10/−1. Damage never varies; only the roll does.</div>' +
      '<div class="pv-note">Magenta chevrons mark enemy threat; arrows show each raider\'s NOW plan. Click a raider for its POSSIBLE tiles.</div>';
    return;
  }
  let html = '<div class="pv-title">' + pv.title + '</div>';
  if (pv.big) html += '<div class="pv-big">' + pv.big + '</div>';
  if (pv.transition) html += '<div class="pv-transition">' + pv.transition + '</div>';
  if (pv.compare) {
    html += '<div class="pv-compare">' +
      '<div class="pv-box stay"><span>STAY ' + pv.compare.stayCell + '</span><b>' + pv.compare.stay + '</b></div>' +
      '<div class="pv-box move"><span>' + pv.compare.moveLabel + ' ' + pv.compare.moveCell + '</span><b>' + pv.compare.move + '</b></div></div>';
  }
  if (pv.mods && pv.mods.length) {
    html += '<div class="pv-mods">' + pv.mods.map((m) =>
      '<div class="pv-mod"><span>' + m.label + '</span><span>' + m.value + '</span></div>').join('') + '</div>';
  }
  if (pv.rows) html += pv.rows.map((r) => '<div class="pv-row">' + r + '</div>').join('');
  if (pv.note) html += '<div class="pv-note">' + pv.note + '</div>';
  if (pv.confirmLabel) {
    html += '<button class="confirm" data-action="confirm">' + pv.confirmLabel + '</button>' +
      '<button class="cancel" data-action="cancel">Cancel (Esc)</button>';
  }
  el.innerHTML = html;
}

export function renderLog(el, state) {
  const last = state.log.slice(-2);
  el.innerHTML = last.map((l) => '<div class="log-line"><span class="log-turn">R' + l.turn + '</span> ' + escapeHtml(l.text) + '</div>').join('');
}

export function escapeHtml(s) {
  return String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
}

export function fmtScore(n) {
  return String(n).replace(/\B(?=(\d{3})+(?!\d))/g, ',');
}
