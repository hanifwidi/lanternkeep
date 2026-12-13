// main.js — bootstrap and UI controller. Owns selection, the
// ghost movement preview (origin vacated, destination occupied,
// intents recomputed live), targeting modes (attack / shove /
// nova / volley / mend / bulwark), the stay-vs-move forecast,
// animated enemy phases with intent arrows shown before motion,
// and the ?shot= demo hookup. All rules live in state.js; this
// file only turns clicks into engine actions. Confirming a
// preview applies the previewed move plus the action as one
// activation; canceling restores the board and the stream.

import { createGame, moveUnit, undoMove, attack, useAbility, waitUnit, endPlayerPhase, runEnemyStep, moveTilesFor, attackTargetsFrom, unitAt, unitById, heroesAlive, enemiesAlive } from './state.js';
import { computeIntents } from './ai.js';
import { previewAttack, shoveOutcome, novaTargets, volleyPreviews } from './combat.js';
import { key, manhattan, bandTiles, cellName, isHigh } from './grid.js';
import { defOf, COMBAT } from './units.js';
import { drawBoard, renderStatus, renderObjective, renderTurnStrip, renderUnitCard, renderPreview, renderLog, escapeHtml, fmtScore } from './render.js';
import { attachInput } from './input.js';
import { playSound, setMuted, isMuted } from './audio.js';
import { stageShot, SHOWCASE_SEED } from './demo.js';
import { seedFromQuery, validSeed } from './rng.js';
import { MISSIONS } from './missions.js';

const $ = (id) => document.getElementById(id);
const canvas = $('board');
const ctx = canvas.getContext('2d');

const params = new URLSearchParams(location.search);
const shotMode = params.has('shot');
const seed = shotMode ? SHOWCASE_SEED : seedFromQuery(location.search);

const ui = {
  state: null,
  selected: null,
  mode: 'move', // move | shove | nova | volley | mend
  ghost: null,
  moveTiles: null,
  bandTiles: null,
  attackTiles: null,
  novaArea: null,
  path: null,
  cursor: { x: 4, y: 3 },
  hover: null,
  preview: null,
  previewTarget: null,
  shovePreview: null,
  volleyPicks: [],
  intents: new Map(),
  possible: new Map(),
  threat: new Set(),
  threatHatch: false,
  inspectedId: null,
  floaters: [],
  renderPos: new Map(),
  animating: false,
  skipAnim: false,
  instant: shotMode,
  lastResult: null,
  screen: 'title',
};

function effPos() {
  if (!ui.selected) return null;
  return ui.ghost && !ui.selected.moved ? ui.ghost : { x: ui.selected.x, y: ui.selected.y };
}
function ghostUnit() {
  const e = effPos();
  return { ...ui.selected, x: e.x, y: e.y };
}
function moveCostTo(x, y) {
  if (!ui.selected) return 0;
  if (ui.selected.moved) return ui.paidMoveCost || 0;
  const node = ui.moveTiles && ui.moveTiles.get(key(x, y));
  return node ? node.cost : 0;
}

function refreshIntents() {
  if (!ui.state) return;
  const ghost = ui.ghost && ui.selected && !ui.selected.moved
    ? { unitId: ui.selected.id, x: ui.ghost.x, y: ui.ghost.y } : null;
  const { intents, possible, threat } = computeIntents(ui.state, ghost);
  ui.intents = intents;
  ui.possible = possible;
  ui.threat = ui.state.phase === 'player' ? threat : new Set();
}

function syncRenderPos() {
  ui.renderPos.clear();
  for (const u of ui.state.units) ui.renderPos.set(u.id, { x: u.x, y: u.y });
}

function startGame(missionId, gameSeed) {
  ui.state = createGame(missionId, gameSeed);
  ui.screen = 'game';
  ui.floaters = [];
  ui.preview = null;
  ui.lastResult = null;
  ui.inspectedId = null;
  syncRenderPos();
  refreshIntents();
  $('title-screen').style.display = 'none';
  $('end-screen').style.display = 'none';
  document.querySelector('.panel-col').style.display = 'flex';
  $('game-ui').style.display = 'flex';
  selectHero(heroesAlive(ui.state)[0]);
  playSound('turn');
}

function selectHero(unit) {
  ui.selected = unit && unit.alive ? unit : null;
  ui.mode = 'move';
  ui.ghost = null;
  ui.preview = null;
  ui.previewTarget = null;
  ui.shovePreview = null;
  ui.novaArea = null;
  ui.volleyPicks = [];
  ui.inspectedId = null;
  refreshIntents();
  refreshOverlays();
  updatePanel();
  if (unit) playSound('select');
}

function refreshOverlays() {
  ui.moveTiles = null; ui.bandTiles = null; ui.attackTiles = null; ui.path = null;
  if (!ui.selected || !ui.state || ui.state.phase !== 'player') return;
  const u = ui.selected;
  if (u.acted) return;
  ui.moveTiles = moveTilesFor(ui.state, u);
  const eff = effPos();
  ui.bandTiles = bandTiles(ui.state.grid, defOf(u.kind), eff.x, eff.y);
  if (ui.mode === 'shove') {
    ui.attackTiles = enemiesAlive(ui.state).filter((e) => manhattan(eff.x, eff.y, e.x, e.y) === 1).map((e) => ({ x: e.x, y: e.y }));
  } else if (ui.mode === 'mend') {
    ui.attackTiles = heroesAlive(ui.state).filter((h) => manhattan(eff.x, eff.y, h.x, h.y) <= 3 && h.hp < h.maxHp).map((h) => ({ x: h.x, y: h.y }));
  } else if (ui.mode === 'nova') {
    ui.attackTiles = [];
  } else {
    ui.attackTiles = attackTargetsFrom(ui.state, u, eff.x, eff.y).map((t) => ({ x: t.x, y: t.y }));
  }
  if (ui.ghost && ui.moveTiles) {
    const node = ui.moveTiles.get(key(ui.ghost.x, ui.ghost.y));
    if (node) ui.path = node.path;
  }
}

function updatePanel() {
  if (!ui.state) return;
  renderStatus($('status-line'), ui.state, ui);
  renderObjective($('objective-line'), ui.state, ui);
  renderTurnStrip($('turn-strip'), ui.state, ui);
  renderUnitCard($('unit-card'), ui.state, ui);
  renderPreview($('preview-panel'), ui.state, ui);
  renderLog($('battle-log'), ui.state);
  $('end-turn-btn').disabled = ui.state.phase !== 'player' || ui.animating;
}

// ---- forecast builders --------------------------------------------

function modRows(pv) {
  const rows = [{ label: 'BASE', value: pv.baseDmg + ' dmg · 90%' }];
  for (const m of pv.mods) {
    const bits = [];
    if (m.hit) bits.push((m.hit > 0 ? '+' : '') + m.hit + '%');
    if (m.dmg) bits.push((m.dmg > 0 ? '+' : '') + m.dmg + ' dmg');
    rows.push({ label: m.label, value: bits.join(' · ') });
  }
  return rows;
}

function targetLabel(t) {
  return '#' + String(t.spawnId).padStart(2, '0') + ' ' + defOf(t.kind).name;
}

function buildAttackPreview(target) {
  const sel = ui.selected;
  const pv = previewAttack(ui.state, ghostUnit(), target);
  ui.previewTarget = target;
  const eff = effPos();
  let compare = null;
  if (ui.ghost && !sel.moved) {
    const stay = previewAttack(ui.state, sel, target);
    compare = {
      stayCell: cellName(sel.x, sel.y),
      stay: stay.legal ? stay.hit + '% · ' + stay.dmg : stay.reason,
      moveCell: cellName(eff.x, eff.y),
      moveLabel: isHigh(ui.state.grid, eff.x, eff.y) ? 'HIGH' : 'MOVE',
      move: pv.legal ? pv.hit + '% · ' + pv.dmg : pv.reason,
    };
  }
  ui.preview = {
    title: defOf(sel.kind).name + ' → ' + targetLabel(target) + ' · ' + cellName(target.x, target.y),
    big: pv.legal ? pv.hit + '% · ' + pv.dmg + ' DMG' : pv.reason,
    transition: pv.legal ? target.hp + ' → ' + Math.max(0, target.hp - pv.dmg) : null,
    compare,
    mods: pv.legal ? modRows(pv) : null,
    note: pv.legal
      ? defOf(sel.kind).weapon + ' · distance ' + pv.dist + ' · damage fixed, the roll decides the hit' + (pv.dmg >= target.hp ? ' · this hit defeats it' : '')
      : (pv.reason === 'TOO CLOSE' ? 'Inside minimum range — move back or pick another target.' : 'Beyond maximum range from this tile.'),
    confirmLabel: pv.legal ? 'Confirm attack' : null,
    action: pv.legal ? { do: 'attack', targetId: target.id } : null,
  };
  updatePanel();
}

function buildShovePreview(target) {
  const sel = ui.selected;
  const eff = effPos();
  const out = shoveOutcome(ui.state, ghostUnit(), target);
  ui.previewTarget = target;
  ui.shovePreview = { from: { x: target.x, y: target.y }, to: { x: out.tx, y: out.ty }, kind: out.kind };
  const cost = moveCostTo(eff.x, eff.y);
  const big = out.kind === 'anchored' ? 'ANCHORED'
    : '<span class="big-small">SHOVE</span><span class="big-huge">' + (out.kind === 'drown' ? 'DROWN' : out.kind === 'stun' ? 'STUN' : 'PUSH') + '</span>';
  const landing = out.kind === 'drown' ? 'Landing ' + cellName(out.tx, out.ty) + ' · water'
    : out.kind === 'push' ? 'Landing ' + cellName(out.tx, out.ty) + ' · free'
    : out.kind === 'stun' ? 'Blocked at ' + cellName(out.tx, out.ty) + ' · stays, skips next activation'
    : 'Brutes cannot be shoved';
  ui.preview = {
    title: 'Knight Shove → ' + targetLabel(target) + ' · ' + cellName(target.x, target.y),
    big,
    transition: out.kind === 'anchored' ? null : target.hp + ' → ' + out.hpAfter,
    rows: [cost + '/' + defOf(sel.kind).move + ' move cost', landing, out.kind === 'drown' ? 'Guaranteed · counts one kill' : out.kind === 'anchored' ? 'No action, cooldown or draw spent' : 'Guaranteed · ' + COMBAT.shoveDmg + ' fixed damage'],
    note: 'Shove CD 2 · ready round ' + (ui.state.turn + 3) + ' after use',
    confirmLabel: out.kind === 'anchored' ? null : 'Confirm Shove',
    action: out.kind === 'anchored' ? null : { do: 'ability', ability: 'shove', targetId: target.id },
  };
  updatePanel();
}

function novaAreaCells(cx, cy) {
  const cells = [];
  for (let y = cy - 1; y <= cy + 1; y++) for (let x = cx - 1; x <= cx + 1; x++) {
    if (x >= 0 && y >= 0 && x < 10 && y < 8) cells.push({ x, y });
  }
  return cells;
}

function buildNovaPreview(cx, cy) {
  const targets = novaTargets(ui.state, cx, cy);
  ui.novaArea = novaAreaCells(cx, cy);
  ui.previewTarget = null;
  ui.preview = {
    title: 'Mage · Ember Nova · ' + cellName(cx, cy),
    big: '<span class="big-line">' + targets.length + ' HIT</span><span class="big-line">' + (targets.length * COMBAT.novaDmg) + ' DMG</span>',
    rows: targets.map((t) => targetLabel(t) + ' · ' + cellName(t.x, t.y) + ' · ' + t.hp + ' → ' + Math.max(0, t.hp - COMBAT.novaDmg)),
    note: 'Exactly 5 to every enemy in the 3×3 · always hits · CD 3',
    confirmLabel: 'Confirm Nova',
    action: { do: 'ability', ability: 'nova', x: cx, y: cy },
  };
  updatePanel();
}

function buildVolleyPreview() {
  const sel = ui.selected;
  const picks = ui.volleyPicks.map((id) => unitById(ui.state, id)).filter(Boolean);
  if (picks.length === 1) {
    const shots = volleyPreviews(ui.state, ghostUnit(), picks[0], picks[0]).slice(0, 1);
    ui.preview = {
      title: 'Archer · Volley',
      big: 'PICK A SECOND TARGET',
      rows: shots.map((s) => targetLabel(s.def) + ' · ' + s.pv.hit + '% · ' + s.pv.dmg + ' DMG · ' + s.def.hp + ' → ' + Math.max(0, s.def.hp - s.pv.dmg)),
      note: 'Volley needs exactly two distinct enemies in range from one tile.',
      confirmLabel: null, action: null,
    };
  } else if (picks.length === 2) {
    const shots = volleyPreviews(ui.state, ghostUnit(), picks[0], picks[1]);
    ui.preview = {
      title: 'Archer · Volley',
      big: 'VOLLEY · 2 TARGETS',
      rows: shots.map((s) => targetLabel(s.def) + ' · ' + s.pv.hit + '% · ' + s.pv.dmg + ' DMG · ' + s.def.hp + ' → ' + Math.max(0, s.def.hp - s.pv.dmg)),
      note: 'Separate rolls, resolved in spawn order · CD 2 spent even if both miss',
      confirmLabel: 'Confirm Volley',
      action: { do: 'ability', ability: 'volley', targetId: shots[0].def.id, targetId2: shots[1].def.id },
    };
  }
  updatePanel();
}

function buildMendPreview(target) {
  const healed = Math.min(COMBAT.mendHeal, target.maxHp - target.hp);
  ui.previewTarget = target;
  ui.preview = {
    title: 'Cleric Mend → ' + defOf(target.kind).name + ' · ' + cellName(target.x, target.y),
    big: 'MEND +' + healed + ' HP',
    transition: target.hp + ' → ' + (target.hp + healed),
    note: 'Guaranteed · CD 2 · ready round ' + (ui.state.turn + 3) + ' after use',
    confirmLabel: 'Confirm Mend',
    action: { do: 'ability', ability: 'mend', targetId: target.id },
  };
  updatePanel();
}

function buildBulwarkPreview() {
  const eff = effPos();
  const marked = enemiesAlive(ui.state).filter((e) => manhattan(eff.x, eff.y, e.x, e.y) <= 2);
  ui.previewTarget = null;
  ui.preview = {
    title: 'Knight · Bulwark · ' + cellName(eff.x, eff.y),
    big: 'BULWARK · +4 ARMOR',
    rows: marked.length
      ? marked.map((e) => 'TAUNTED → KNIGHT: ' + targetLabel(e) + ' (if it can reach him)')
      : ['No enemies within 2 to mark'],
    note: 'Armor applies this enemy phase · CD 3 · ready round ' + (ui.state.turn + 4) + ' after use',
    confirmLabel: 'Confirm Bulwark',
    action: { do: 'ability', ability: 'bulwark' },
  };
  updatePanel();
}

function buildInspectPreview(enemyUnit) {
  const plan = ui.intents.get(enemyUnit.id);
  let now = 'advance toward the light';
  if (plan) {
    if (plan.kind === 'stunned') now = 'STUNNED — skips its activation';
    else if (plan.taunted) now = 'TAUNTED → KNIGHT ' + plan.pv.hit + '% · ' + plan.pv.dmg + ' DMG';
    else if (plan.attack && plan.attack.kind === 'lighthouse') now = '→ Light · ' + plan.pv.dmg + ' fixed';
    else if (plan.attack) now = '→ ' + defOf(plan.attack.kind).name + ' · ' + plan.pv.hit + '% · ' + plan.pv.dmg + ' DMG';
  }
  ui.preview = {
    title: targetLabel(enemyUnit) + ' · ' + cellName(enemyUnit.x, enemyUnit.y) + ' · HP ' + enemyUnit.hp + '/' + enemyUnit.maxHp,
    big: 'NOW: ' + now,
    rows: ['POSSIBLE tiles hatched magenta — every tile it could attack from a reachable landing.', defOf(enemyUnit.kind).blurb],
    note: 'Intents recompute after every action; a later raider may change its plan.',
    confirmLabel: null, action: null,
  };
  updatePanel();
}

// ---- confirmation + animation -------------------------------------

function addFloaters(events) {
  for (const e of events) {
    if (e.type === 'damage') ui.floaters.push({ x: e.x, y: e.y, text: '−' + e.actual, color: '#fca5a5', born: performance.now() });
    else if (e.type === 'lighthouse-hit') ui.floaters.push({ x: e.x, y: e.y, text: '−' + e.actual, color: '#fbbf24', born: performance.now() });
    else if (e.type === 'miss') ui.floaters.push({ x: e.x, y: e.y, text: 'MISS', color: '#e5e7eb', born: performance.now() });
    else if (e.type === 'heal') ui.floaters.push({ x: e.x, y: e.y, text: '+' + e.dmg, color: '#86efac', born: performance.now() });
    else if (e.type === 'drown') ui.floaters.push({ x: e.x, y: e.y, text: 'DROWN −' + e.actual, color: '#7dd3fc', born: performance.now() });
    else if (e.type === 'stun') ui.floaters.push({ x: e.x, y: e.y, text: 'STUN', color: '#fcd34d', born: performance.now() });
    if (e.type === 'hit' || e.type === 'lighthouse-hit') playSound('hit');
    if (e.type === 'miss') playSound('miss');
    if (e.type === 'death') playSound('death');
    if (e.type === 'drown') playSound('drown');
    if (e.type === 'nova') playSound('nova');
    if (e.type === 'heal') playSound('heal');
    if (e.type === 'spawn') playSound('spawn');
    if (e.type === 'shove' || e.type === 'stun') playSound('shove');
  }
  const notable = [...events].reverse().find((e) => ['hit', 'miss', 'lighthouse-hit', 'drown', 'stun', 'nova', 'heal'].includes(e.type));
  if (notable && notable.text) ui.lastResult = notable.text;
}

// Animate move paths (90 ms per step), then impact floaters stay
// legible ~650 ms. A click during animation fast-forwards.
function animateEvents(events, done) {
  if (ui.instant) {
    addFloaters(events);
    syncRenderPos();
    done();
    return;
  }
  ui.animating = true;
  ui.skipAnim = false;
  const moves = events.filter((e) => e.type === 'move' && e.path && e.path.length > 1);
  let mi = 0;
  const stepMove = () => {
    if (ui.skipAnim || mi >= moves.length) {
      addFloaters(events);
      syncRenderPos();
      updatePanel();
      setTimeout(() => { ui.animating = false; done(); }, ui.skipAnim ? 0 : 650);
      return;
    }
    const mv = moves[mi++];
    const path = mv.path;
    let pi = 0;
    const stepTile = () => {
      if (ui.skipAnim) { stepMove(); return; }
      if (pi >= path.length) { stepMove(); return; }
      ui.renderPos.set(mv.unitId, { x: path[pi].x, y: path[pi].y });
      pi++;
      setTimeout(stepTile, 90);
    };
    stepTile();
  };
  stepMove();
}

function afterAction(events) {
  refreshIntents();
  if (ui.state.phase === 'won' || ui.state.phase === 'lost') { showEnd(); return; }
  if (ui.selected && ui.selected.acted) {
    const next = heroesAlive(ui.state).find((h) => !h.acted);
    if (next) { selectHero(next); return; }
    ui.selected = null;
    ui.preview = null;
  }
  refreshOverlays();
  updatePanel();
}

function confirmPreview() {
  if (!ui.preview || !ui.preview.action || !ui.selected || ui.animating) return;
  const sel = ui.selected;
  const a = ui.preview.action;
  const events = [];
  if (ui.ghost && !sel.moved) {
    const mv = moveUnit(ui.state, sel, ui.ghost.x, ui.ghost.y);
    ui.paidMoveCost = mv[0] && mv[0].cost;
    events.push(...mv);
    playSound('move');
  }
  ui.ghost = null;
  if (a.do === 'attack') events.push(...attack(ui.state, sel, unitById(ui.state, a.targetId)));
  else if (a.do === 'wait') events.push(...waitUnit(ui.state, sel));
  else if (a.do === 'ability' && a.ability === 'shove') events.push(...useAbility(ui.state, sel, 'shove', { unit: unitById(ui.state, a.targetId) }));
  else if (a.do === 'ability' && a.ability === 'nova') events.push(...useAbility(ui.state, sel, 'nova', { x: a.x, y: a.y }));
  else if (a.do === 'ability' && a.ability === 'volley') events.push(...useAbility(ui.state, sel, 'volley', { unit: unitById(ui.state, a.targetId), unit2: unitById(ui.state, a.targetId2) }));
  else if (a.do === 'ability' && a.ability === 'mend') events.push(...useAbility(ui.state, sel, 'mend', { unit: unitById(ui.state, a.targetId) }));
  else if (a.do === 'ability' && a.ability === 'bulwark') { events.push(...useAbility(ui.state, sel, 'bulwark', {})); playSound('shove'); }
  ui.preview = null; ui.previewTarget = null; ui.shovePreview = null; ui.novaArea = null; ui.volleyPicks = [];
  ui.mode = 'move';
  animateEvents(events, () => afterAction(events));
}

function pickAbilityById(abilityId) {
  if (!ui.selected || ui.selected.acted) return;
  ui.preview = null; ui.previewTarget = null; ui.shovePreview = null; ui.novaArea = null; ui.volleyPicks = [];
  if (abilityId === 'bulwark') {
    ui.mode = 'move';
    buildBulwarkPreview();
    refreshOverlays();
    return;
  }
  ui.mode = abilityId;
  refreshOverlays();
  updatePanel();
}

// ---- input handlers ------------------------------------------------

ui.onHover = (x, y) => {
  ui.cursor = { x, y };
  ui.hover = { x, y };
  if (!ui.state || ui.state.phase !== 'player' || ui.animating || ui.screen !== 'game') return;
  const sel = ui.selected;
  if (sel && !sel.acted && !sel.moved && ui.moveTiles) {
    // Ghost follows move tiles and clears on the origin; hovering
    // a target or any other tile keeps the previewed destination.
    let newGhost = ui.ghost;
    if (x === sel.x && y === sel.y) newGhost = null;
    else if (ui.moveTiles.has(key(x, y))) newGhost = { x, y };
    const changed = JSON.stringify(newGhost) !== JSON.stringify(ui.ghost);
    if (changed) {
      ui.ghost = newGhost;
      refreshIntents();
      refreshOverlays();
      updatePanel();
    }
  }
  if (!sel || sel.acted) return;
  const eff = effPos();
  const target = unitAt(ui.state, x, y);
  if (ui.mode === 'nova') {
    const d = manhattan(eff.x, eff.y, x, y);
    if (d >= 1 && d <= 3 && novaTargets(ui.state, x, y).length) buildNovaPreview(x, y);
    else if (ui.preview && ui.preview.action && ui.preview.action.ability === 'nova') { ui.preview = null; ui.novaArea = null; updatePanel(); }
    return;
  }
  if (ui.mode === 'shove') {
    if (target && target.role === 'enemy' && manhattan(eff.x, eff.y, x, y) === 1) buildShovePreview(target);
    return;
  }
  if (ui.mode === 'mend') {
    if (target && target.role === 'hero' && manhattan(eff.x, eff.y, target.x, target.y) <= 3 && target.hp < target.maxHp) buildMendPreview(target);
    return;
  }
  if (ui.mode === 'volley') {
    if (target && target.role === 'enemy' && previewAttack(ui.state, ghostUnit(), target, { baseDmg: COMBAT.volleyDmg }).legal) {
      if (!ui.volleyPicks.includes(target.id) && ui.volleyPicks.length < 2) {
        const saved = ui.volleyPicks;
        ui.volleyPicks = [...saved, target.id];
        buildVolleyPreview();
        ui.volleyPicks = saved;
      } else buildVolleyPreview();
    }
    return;
  }
  if (target && target.role === 'enemy') buildAttackPreview(target);
};

ui.onHoverLeave = () => {
  ui.hover = null;
  if (!ui.state || ui.animating) return;
  ui.ghost = null;
  ui.path = null;
  refreshIntents();
  refreshOverlays();
  updatePanel();
};

ui.onTile = (x, y) => {
  if (ui.animating) { ui.skipAnim = true; return; }
  if (!ui.state || ui.state.phase !== 'player' || ui.screen !== 'game') return;
  const clicked = unitAt(ui.state, x, y);
  const sel = ui.selected;
  const eff = sel ? effPos() : null;

  // Second click on the previewed target/cell confirms.
  if (ui.preview && ui.preview.action) {
    const a = ui.preview.action;
    if (a.ability === 'nova' && a.x === x && a.y === y) { confirmPreview(); return; }
    if (clicked && ui.previewTarget && clicked.id === ui.previewTarget.id && a.ability !== 'volley') { confirmPreview(); return; }
    if (a.ability === 'volley' && clicked && ui.volleyPicks.includes(clicked.id)) { confirmPreview(); return; }
  }

  if (sel && !sel.acted) {
    if (ui.mode === 'shove' && clicked && clicked.role === 'enemy' && manhattan(eff.x, eff.y, x, y) === 1) { buildShovePreview(clicked); return; }
    if (ui.mode === 'nova') {
      const d = manhattan(eff.x, eff.y, x, y);
      if (d >= 1 && d <= 3 && novaTargets(ui.state, x, y).length) { buildNovaPreview(x, y); return; }
    }
    if (ui.mode === 'mend' && clicked && clicked.role === 'hero' && manhattan(eff.x, eff.y, clicked.x, clicked.y) <= 3 && clicked.hp < clicked.maxHp) { buildMendPreview(clicked); return; }
    if (ui.mode === 'volley' && clicked && clicked.role === 'enemy' && previewAttack(ui.state, ghostUnit(), clicked, { baseDmg: COMBAT.volleyDmg }).legal) {
      const i = ui.volleyPicks.indexOf(clicked.id);
      if (i >= 0) ui.volleyPicks.splice(i, 1);
      else if (ui.volleyPicks.length < 2) ui.volleyPicks.push(clicked.id);
      buildVolleyPreview();
      return;
    }
    if (ui.mode === 'move' && clicked && clicked.role === 'enemy') { buildAttackPreview(clicked); return; }
    // Confirm the previewed move by clicking the ghost tile again
    // (hover already set it on desktop; first click sets it on touch).
    if (ui.moveTiles && ui.moveTiles.has(key(x, y)) && (x !== sel.x || y !== sel.y)) {
      if (ui.ghost && ui.ghost.x === x && ui.ghost.y === y) {
        const events = moveUnit(ui.state, sel, x, y);
        ui.paidMoveCost = events[0] && events[0].cost;
        ui.ghost = null;
        ui.preview = null; ui.previewTarget = null;
        playSound('move');
        animateEvents(events, () => { refreshIntents(); refreshOverlays(); updatePanel(); });
      } else {
        ui.ghost = { x, y };
        refreshIntents();
        refreshOverlays();
        updatePanel();
      }
      return;
    }
    if (x === sel.x && y === sel.y && ui.mode === 'mend' && sel.hp < sel.maxHp) { buildMendPreview(sel); return; }
  }

  if (clicked && clicked.role === 'hero') { selectHero(clicked); return; }
  if (clicked && clicked.role === 'enemy') {
    ui.inspectedId = clicked.id;
    ui.previewTarget = null;
    buildInspectPreview(clicked);
    return;
  }
  ui.cancel();
};

ui.cycleHero = () => {
  if (!ui.state) return;
  const ready = heroesAlive(ui.state).filter((h) => !h.acted);
  if (!ready.length) return;
  const i = ui.selected ? ready.findIndex((h) => h.id === ui.selected.id) : -1;
  selectHero(ready[(i + 1) % ready.length]);
};

ui.pickAbility = (index) => {
  if (!ui.selected) return;
  const ab = (defOf(ui.selected.kind).abilities || [])[index];
  if (ab) pickAbilityById(ab.id);
};

ui.undo = () => {
  if (ui.selected && undoMove(ui.state, ui.selected)) {
    ui.ghost = null;
    ui.preview = null; ui.previewTarget = null; ui.shovePreview = null; ui.novaArea = null; ui.volleyPicks = [];
    ui.mode = 'move';
    refreshIntents(); refreshOverlays(); updatePanel();
    playSound('select');
  }
};

ui.cancel = () => {
  ui.preview = null; ui.previewTarget = null; ui.shovePreview = null; ui.novaArea = null; ui.volleyPicks = [];
  ui.ghost = null;
  ui.mode = 'move';
  ui.inspectedId = null;
  refreshIntents();
  refreshOverlays();
  updatePanel();
};

ui.endTurn = () => {
  if (!ui.state || ui.state.phase !== 'player' || ui.animating) return;
  ui.preview = null; ui.previewTarget = null; ui.ghost = null;
  ui.moveTiles = null; ui.bandTiles = null; ui.attackTiles = null;
  endPlayerPhase(ui.state);
  ui.animating = true;
  updatePanel();
  playSound('turn');
  setTimeout(stepEnemy, ui.instant ? 0 : 350);
};

function stepEnemy() {
  const events = runEnemyStep(ui.state);
  if (events === null) {
    ui.animating = false;
    if (ui.state.phase === 'won' || ui.state.phase === 'lost') { showEnd(); return; }
    refreshIntents();
    selectHero(heroesAlive(ui.state)[0]);
    playSound('turn');
    return;
  }
  addFloaters(events);
  syncRenderPos();
  refreshIntents();
  updatePanel();
  if (ui.state.phase === 'won' || ui.state.phase === 'lost') { ui.animating = false; showEnd(); return; }
  setTimeout(stepEnemy, ui.instant ? 0 : 700);
}

function showEnd() {
  const r = ui.state.result;
  ui.screen = 'end';
  playSound(r.won ? 'victory' : 'defeat');
  try {
    const done = JSON.parse(localStorage.getItem('lanternkeep-progress') || '{}');
    if (r.won) done[ui.state.missionId] = Math.max(done[ui.state.missionId] || 0, r.score);
    localStorage.setItem('lanternkeep-progress', JSON.stringify(done));
  } catch { /* progress is optional */ }
  $('end-title').textContent = r.won ? (r.ending === 'HELD' ? 'HELD' : 'VICTORY') : 'DEFEAT';
  $('end-reason').textContent = r.reason;
  $('end-grade').textContent = r.won ? r.grade : '—';
  // Recent events come from the real battle log: every miss is
  // re-stated as roll > chance so the reason survives at a glance.
  const recent = [];
  for (const l of ui.state.log) {
    const m = l.text.match(/MISS · ([A-Z ]+) · roll (\d+) vs (\d+)%/);
    if (m) recent.push('R' + l.turn + ' · MISS · ' + m[1].trim() + ' · ' + m[2] + ' > ' + m[3] + '%');
  }
  const lastHit = [...ui.state.log].reverse().find((l) => l.text.startsWith('HIT '));
  if (lastHit) recent.push('R' + lastHit.turn + ' · ' + lastHit.text);
  $('end-stats').innerHTML =
    '<div class="end-score">' + fmtScore(r.score) + '</div>' +
    '<div class="end-defeated">' + r.kills + '/' + r.totalEnemies + ' DEFEATED</div>' +
    '<div class="end-light">' + r.lighthouseHp + '/40 LIGHT · ' + r.heroesStanding + '/4 HEROES</div>' +
    '<div class="end-meta">Round ' + r.turns + '/' + r.cap + ' · Waves ' + r.waves + '/' + r.totalWaves + '</div>' +
    (r.ending === 'HELD' ? '<div class="end-meta">' + r.enemiesRemaining + ' foe' + (r.enemiesRemaining === 1 ? '' : 's') + ' remaining — held through round ' + r.cap + '</div>' : '') +
    '<div class="end-breakdown"><div>Kills +' + r.parts.kills + '</div><div>Light +' + r.parts.light + '</div><div>Heroes +' + r.parts.heroes + '</div><div>Unused rounds +' + r.parts.rounds + '</div></div>' +
    (recent.length ? '<div class="end-recent"><h3>RECENT EVENTS</h3>' + recent.map((t) => '<div class="log-line">' + escapeHtml(t) + '</div>').join('') + '</div>' : '');
  // The result panel replaces the rail: no legend beneath it.
  document.querySelector('.panel-col').style.display = 'none';
  const idx = MISSIONS.findIndex((m) => m.id === ui.state.missionId);
  $('next-mission-btn').style.display = r.won && idx >= 0 && idx < MISSIONS.length - 1 ? 'inline-block' : 'none';
  $('end-screen').style.display = 'flex';
  updatePanel();
}

// ---- panel buttons --------------------------------------------------

document.addEventListener('click', (ev) => {
  const ab = ev.target.closest('[data-ability]');
  if (ab) { pickAbilityById(ab.dataset.ability); return; }
  const act = ev.target.closest('[data-action]');
  if (act) {
    if (act.dataset.action === 'confirm') confirmPreview();
    else if (act.dataset.action === 'cancel') ui.cancel();
    else if (act.dataset.action === 'undo') ui.undo();
    else if (act.dataset.action === 'wait' && ui.selected) {
      ui.preview = { action: { do: 'wait' } };
      confirmPreview();
    }
  }
});

$('end-turn-btn').addEventListener('click', () => ui.endTurn());
$('mute-btn').addEventListener('click', () => { setMuted(!isMuted()); $('mute-btn').textContent = isMuted() ? 'Sound: off' : 'Sound: on'; });
$('threat-btn').addEventListener('click', () => {
  ui.threatHatch = !ui.threatHatch;
  $('threat-btn').textContent = ui.threatHatch ? 'Threat: full' : 'Threat: chevrons';
});
$('help-btn').addEventListener('click', () => { $('help-panel').style.display = $('help-panel').style.display === 'block' ? 'none' : 'block'; });
$('title-btn').addEventListener('click', () => {
  ui.screen = 'title';
  $('game-ui').style.display = 'none';
  $('end-screen').style.display = 'none';
  $('title-screen').style.display = 'flex';
  renderMissionList();
});
$('replay-btn').addEventListener('click', () => startGame(ui.state.missionId, ui.state.seed));
$('next-mission-btn').addEventListener('click', () => {
  const idx = MISSIONS.findIndex((m) => m.id === ui.state.missionId);
  startGame(MISSIONS[idx + 1].id, seed);
});
$('skirmish-btn').addEventListener('click', () => {
  const v = parseInt($('skirmish-seed').value, 10);
  if (!validSeed(v)) {
    $('seed-line').textContent = 'Seed must be an integer from 1 to 2147483646.';
    return;
  }
  startGame('skirmish', v);
});

function renderMissionList() {
  let done = {};
  try { done = JSON.parse(localStorage.getItem('lanternkeep-progress') || '{}'); } catch { done = {}; }
  $('mission-list').innerHTML = MISSIONS.map((m, i) => {
    const unlocked = i === 0 || done[MISSIONS[i - 1].id] !== undefined;
    return '<button class="mission-btn" data-mission="' + m.id + '"' + (unlocked ? '' : ' disabled') + '>' +
      '<b>' + escapeHtml(m.name) + '</b><small>' + escapeHtml(m.intro) + '</small>' +
      '<small>S ≥ ' + fmtScore(m.grades.S) + ' · A ≥ ' + fmtScore(m.grades.A) + ' · B ≥ ' + fmtScore(m.grades.B) + '</small>' +
      (done[m.id] !== undefined ? '<small class="best">Best score: ' + fmtScore(done[m.id]) + '</small>' : '') +
      (unlocked ? '' : '<small>Complete the previous mission to unlock.</small>') + '</button>';
  }).join('');
  for (const b of document.querySelectorAll('[data-mission]')) {
    b.addEventListener('click', () => startGame(b.dataset.mission, seed));
  }
}

// ---- render loop -----------------------------------------------------

function frame(now) {
  if (ui.state && ui.screen !== 'title') drawBoard(ctx, ui.state, ui, now);
  requestAnimationFrame(frame);
}
requestAnimationFrame(frame);

// ---- boot --------------------------------------------------------------

attachInput(canvas, ui);
renderMissionList();
$('seed-line').textContent = 'Seed ' + seed + ' · same seed + same moves = same battle';

if (shotMode) {
  const n = Number(params.get('shot'));
  const staged = stageShot(n, SHOWCASE_SEED);
  ui.state = staged.state;
  ui.screen = 'game';
  $('title-screen').style.display = 'none';
  $('game-ui').style.display = 'flex';
  syncRenderPos();
  refreshIntents();
  if (staged.selectedId) {
    selectHero(unitById(ui.state, staged.selectedId));
    if (staged.ghost) {
      ui.ghost = staged.ghost;
      refreshIntents();
      refreshOverlays();
    }
  }
  if (staged.mode === 'attack' && staged.previewTargetId) buildAttackPreview(unitById(ui.state, staged.previewTargetId));
  if (staged.mode === 'shove' && staged.previewTargetId) { ui.mode = 'shove'; refreshOverlays(); buildShovePreview(unitById(ui.state, staged.previewTargetId)); }
  if (staged.mode === 'nova-done') {
    ui.floaters = staged.floaters || [];
    ui.novaArea = novaAreaCells(staged.novaCenter.x, staged.novaCenter.y);
    ui.preview = {
      title: 'Mage · Ember Nova · ' + cellName(staged.novaCenter.x, staged.novaCenter.y),
      big: staged.novaSummary.big,
      rows: staged.novaSummary.rows,
      note: 'Exactly 5 to every enemy in the 3×3 · CD 3 · ready round ' + (ui.state.units.find((u) => u.kind === 'mage').readyRound.nova || 6),
      confirmLabel: null, action: null,
    };
  }
  if (staged.mode === 'end') showEnd();
  updatePanel();
  drawBoard(ctx, ui.state, ui, 1000);
  window.__shotReady = true;
} else if (params.has('mission')) {
  startGame(params.get('mission'), seed);
}
