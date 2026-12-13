// state.js — the round state machine. Pure engine: no DOM, no
// timers. The UI, the demo driver and the oracle tests all drive
// a battle through these same actions, so a screenshot, a test
// replay and a human game are the same code path.
//
// A round: scheduled wave placed at round start -> player phase
// (each living hero one move + one action, any order) -> enemy
// phase (ascending spawn ID, re-evaluated per activation) ->
// next round. After every resolved action: light 0 or no heroes
// = immediate defeat (checked first); all scheduled enemies
// defeated = immediate CLEAR. At the end of the last enemy
// phase Missions 1-2 lose if enemies remain; Mission 3 also
// wins HELD by holding through round 10.

import { parseGrid, reachable, key, manhattan, isPassable, cmpCell, cellName } from './grid.js';
import { Rng, validSeed } from './rng.js';
import { HEROES, LIGHTHOUSE_HP, HERO_ORDER, defOf, abilityDef, scoreParts, gradeFor } from './units.js';
import { missionById, skirmishMission } from './missions.js';
import { previewAttack, resolveAttack, resolveShove, shoveOutcome, resolveNova, novaTargets, resolveVolley, resolveMend } from './combat.js';
import { planEnemy, occupiedKeys, lighthouseUnit } from './ai.js';

function makeHero(kind, x, y) {
  const def = defOf(kind);
  const readyRound = {};
  for (const a of def.abilities || []) readyRound[a.id] = 1;
  return {
    id: kind, kind, role: 'hero', x, y,
    hp: def.hp, maxHp: def.hp, alive: true,
    moved: false, acted: false, stunned: false, bulwark: false,
    readyRound, undo: null, spawnId: 0,
  };
}

function makeEnemy(kind, x, y, spawnId) {
  const def = defOf(kind);
  return {
    id: 'e' + spawnId, kind, role: 'enemy', x, y,
    hp: def.hp, maxHp: def.hp, alive: true,
    moved: false, acted: false, stunned: false, bulwark: false,
    readyRound: {}, undo: null, spawnId,
  };
}

export function createGame(missionId, seed) {
  if (!validSeed(seed)) throw new RangeError('Seed must be an integer from 1 to 2147483646.');
  const mission = missionId === 'skirmish' ? skirmishMission(seed) : missionById(missionId);
  const grid = parseGrid(mission.rows);
  const state = {
    mission, missionId: mission.id, seed, rng: new Rng(seed), grid,
    units: [], turn: 1, phase: 'player', kills: 0,
    lighthouse: { hp: LIGHTHOUSE_HP, maxHp: LIGHTHOUSE_HP },
    log: [], spawnedWaves: new Set(), enemyQueue: [],
    bulwarkMarks: new Set(), result: null, lastEvents: [],
    totalEnemies: mission.waves.reduce((s, w) => s + w.units.length, 0),
    totalWaves: mission.waves.length,
  };
  for (const kind of HERO_ORDER) {
    const [x, y] = mission.heroes[kind];
    state.units.push(makeHero(kind, x, y));
  }
  spawnDueWaves(state);
  log(state, 'Round 1 — ' + mission.name + '. ' + mission.goal + '.');
  return state;
}

export function log(state, text) {
  state.log.push({ turn: state.turn, text });
  if (state.log.length > 300) state.log.shift();
}

export function unitById(state, id) {
  return state.units.find((u) => u.id === id) || null;
}
export function unitAt(state, x, y) {
  return state.units.find((u) => u.alive && u.x === x && u.y === y) || null;
}
export function heroesAlive(state) { return state.units.filter((u) => u.alive && u.role === 'hero'); }
export function enemiesAlive(state) {
  return state.units.filter((u) => u.alive && u.role === 'enemy').sort((a, b) => a.spawnId - b.spawnId);
}
export function wavesPlaced(state) { return state.spawnedWaves.size; }

// The next unplaced wave (for one-round-ahead landing warnings).
export function nextWave(state) {
  const wi = state.mission.waves.findIndex((w, i) => !state.spawnedWaves.has(i));
  if (wi < 0) return null;
  const wave = state.mission.waves[wi];
  let base = 0;
  for (let i = 0; i < wi; i++) base += state.mission.waves[i].units.length;
  return {
    index: wi, round: wave.round,
    units: wave.units.map((u, j) => ({ ...u, spawnId: base + j + 1 })),
  };
}

function spawnDueWaves(state) {
  const events = [];
  state.mission.waves.forEach((wave, wi) => {
    if (wave.round !== state.turn || state.spawnedWaves.has(wi)) return;
    state.spawnedWaves.add(wi);
    let base = 0;
    for (let i = 0; i < wi; i++) base += state.mission.waves[i].units.length;
    wave.units.forEach((spec, j) => {
      const spot = findSpawnCell(state, spec.x, spec.y);
      const u = makeEnemy(spec.kind, spot.x, spot.y, base + j + 1);
      state.units.push(u);
      events.push({ type: 'spawn', unitId: u.id, text: '#' + String(u.spawnId).padStart(2, '0') + ' ' + defOf(spec.kind).name + ' arrives at ' + cellName(spot.x, spot.y) + '!', x: spot.x, y: spot.y });
    });
  });
  return events;
}

// Blocked-spawn resolution: the listed cell if free, else the
// nearest free walkable cell by Manhattan distance, then reading
// order. Later arrivals see earlier placements.
function findSpawnCell(state, sx, sy) {
  const taken = occupiedKeys(state, null);
  const cells = [];
  for (let y = 0; y < 8; y++) {
    for (let x = 0; x < 10; x++) {
      if (!isPassable(state.grid, x, y) || taken.has(key(x, y))) continue;
      cells.push({ x, y, d: manhattan(x, y, sx, sy) });
    }
  }
  cells.sort((a, b) => a.d - b.d || cmpCell(a, b));
  return cells[0];
}

// Legal destinations for a hero's move (origin included, cost 0).
// Every living unit blocks traversal and landing.
export function moveTilesFor(state, unit) {
  const origin = { x: unit.x, y: unit.y, cost: 0, path: [{ x: unit.x, y: unit.y }] };
  if (!unit.alive || unit.moved || unit.acted) return new Map([[key(unit.x, unit.y), origin]]);
  return reachable(state.grid, unit.x, unit.y, defOf(unit.kind).move, occupiedKeys(state, unit.id));
}

// Enemies this hero could legally basic-attack from (x, y).
export function attackTargetsFrom(state, unit, x, y) {
  const ghost = { ...unit, x, y };
  return enemiesAlive(state).filter((e) => previewAttack(state, ghost, e).legal);
}

export function abilityReady(state, unit, abilityId) {
  return state.turn >= (unit.readyRound[abilityId] || 1);
}
export function abilityReadyRound(unit, abilityId) {
  return unit.readyRound[abilityId] || 1;
}

// ---- player actions (each returns an event list) ----------------

export function moveUnit(state, unit, x, y) {
  const node = moveTilesFor(state, unit).get(key(x, y));
  if (!node) return [{ type: 'error', text: 'Cannot move there.' }];
  unit.undo = { x: unit.x, y: unit.y };
  unit.x = x; unit.y = y; unit.moved = true;
  return [{ type: 'move', unitId: unit.id, path: node.path, cost: node.cost, text: defOf(unit.kind).name + ' moves to ' + cellName(x, y) + '.', x, y }];
}

export function undoMove(state, unit) {
  if (!unit.undo || unit.acted) return false;
  unit.x = unit.undo.x; unit.y = unit.undo.y;
  unit.moved = false; unit.undo = null;
  return true;
}

export function waitUnit(state, unit) {
  if (unit.acted || !unit.alive) return [{ type: 'error', text: 'Already acted.' }];
  unit.acted = true; unit.undo = null;
  const events = [{ type: 'wait', unitId: unit.id, text: defOf(unit.kind).name + ' waits.', x: unit.x, y: unit.y }];
  log(state, events[0].text);
  return events;
}

export function attack(state, atk, def) {
  if (atk.acted || !atk.alive) return [{ type: 'error', text: 'Already acted.' }];
  const target = def.kind === 'lighthouse' ? lighthouseUnit(state) : def;
  const pv = previewAttack(state, atk, target);
  if (!pv.legal) return [{ type: 'error', text: pv.reason + ' — cannot attack.' }];
  atk.acted = true; atk.undo = null;
  const events = resolveAttack(state, atk, target);
  finishAction(state, events);
  return events;
}

export function useAbility(state, unit, abilityId, target) {
  const ab = abilityDef(unit.kind, abilityId);
  if (!ab || unit.acted || !unit.alive) return [{ type: 'error', text: 'Cannot use that now.' }];
  if (!abilityReady(state, unit, abilityId)) {
    return [{ type: 'error', text: ab.name + ' is ready on round ' + abilityReadyRound(unit, abilityId) + '.' }];
  }
  let events = [];
  if (abilityId === 'shove') {
    const t = target.unit;
    if (!t || !t.alive || t.role !== 'enemy' || manhattan(unit.x, unit.y, t.x, t.y) !== 1) {
      return [{ type: 'error', text: 'Shove needs an adjacent enemy.' }];
    }
    if (shoveOutcome(state, unit, t).kind === 'anchored') {
      return [{ type: 'error', text: 'ANCHORED — ' + defOf(t.kind).name + ' cannot be shoved.' }];
    }
    events = resolveShove(state, unit, t);
  } else if (abilityId === 'bulwark') {
    unit.bulwark = true;
    state.bulwarkMarks = new Set(
      enemiesAlive(state).filter((e) => manhattan(unit.x, unit.y, e.x, e.y) <= 2).map((e) => e.id),
    );
    events = [{
      type: 'bulwark', unitId: unit.id, marked: [...state.bulwarkMarks],
      text: 'BULWARK — Knight gains 4 armor this enemy phase; ' + state.bulwarkMarks.size + ' marked (TAUNTED → KNIGHT if they can reach him).',
      x: unit.x, y: unit.y,
    }];
  } else if (abilityId === 'nova') {
    const d = manhattan(unit.x, unit.y, target.x, target.y);
    if (d < 1 || d > 3) return [{ type: 'error', text: 'Nova center must be within range 1-3.' }];
    if (!novaTargets(state, target.x, target.y).length) return [{ type: 'error', text: 'No enemy in the blast.' }];
    events = resolveNova(state, unit, target.x, target.y);
  } else if (abilityId === 'volley') {
    const ok = (u) => u && u.alive && u.role === 'enemy' &&
      previewAttack(state, unit, u, { baseDmg: 5 }).legal;
    if (!ok(target.unit) || !ok(target.unit2) || target.unit.id === target.unit2.id) {
      return [{ type: 'error', text: 'Volley needs exactly two different enemies in range.' }];
    }
    events = resolveVolley(state, unit, target.unit, target.unit2);
  } else if (abilityId === 'mend') {
    const a = target.unit;
    if (!a || !a.alive || a.role !== 'hero' || manhattan(unit.x, unit.y, a.x, a.y) > 3) {
      return [{ type: 'error', text: 'Mend needs a living hero within range 0-3.' }];
    }
    if (a.hp >= a.maxHp) return [{ type: 'error', text: 'That hero is at full HP.' }];
    events = resolveMend(state, unit, a);
  }
  unit.acted = true; unit.undo = null;
  // CD N skips N full following rounds: ready on turn + N + 1.
  unit.readyRound[abilityId] = state.turn + ab.cd + 1;
  finishAction(state, events);
  return events;
}

function finishAction(state, events) {
  for (const e of events) if (e.text) log(state, e.text);
  state.lastEvents = events;
  checkEnd(state);
}

// ---- enemy phase -------------------------------------------------

export function endPlayerPhase(state) {
  if (state.phase !== 'player') return [];
  for (const h of heroesAlive(state)) { h.acted = true; h.undo = null; }
  state.phase = 'enemy';
  state.enemyQueue = enemiesAlive(state).map((u) => u.id);
  log(state, 'Enemy phase — raiders move.');
  return [{ type: 'phase', phase: 'enemy', text: 'Enemy phase' }];
}

// Execute ONE enemy activation (the UI animates between calls;
// headless callers loop until it returns null). The plan is
// re-evaluated against the current board before the activation.
export function runEnemyStep(state) {
  if (state.phase !== 'enemy') return null;
  while (state.enemyQueue.length) {
    const id = state.enemyQueue.shift();
    const enemy = unitById(state, id);
    if (!enemy || !enemy.alive) continue;
    const events = [];
    if (enemy.stunned) {
      enemy.stunned = false;
      events.push({ type: 'stunned-skip', unitId: id, text: defOf(enemy.kind).name + ' is stunned and skips its activation.', x: enemy.x, y: enemy.y });
      finishAction(state, events);
      return events;
    }
    const plan = planEnemy(state, enemy);
    events.push({ type: 'intent', unitId: id, plan: { moveTo: plan.moveTo, targetId: plan.attack ? plan.attack.id : null, kind: plan.kind, taunted: plan.taunted } });
    if (plan.moveTo.x !== enemy.x || plan.moveTo.y !== enemy.y) {
      enemy.x = plan.moveTo.x; enemy.y = plan.moveTo.y;
      events.push({ type: 'move', unitId: id, path: plan.path, text: defOf(enemy.kind).name + ' advances to ' + cellName(enemy.x, enemy.y) + '.', x: enemy.x, y: enemy.y });
    }
    if (plan.attack) {
      const target = plan.attack.kind === 'lighthouse' ? lighthouseUnit(state) : unitById(state, plan.attack.id);
      if (target && target.alive) events.push(...resolveAttack(state, enemy, target));
    } else {
      events.push({ type: 'wait', unitId: id, text: defOf(enemy.kind).name + ' waits.', x: enemy.x, y: enemy.y });
    }
    finishAction(state, events);
    return events;
  }
  return finishEnemyPhase(state);
}

function finishEnemyPhase(state) {
  if (state.phase === 'won' || state.phase === 'lost') return [];
  // Bulwark armor and marks expire after the enemy phase.
  for (const u of state.units) u.bulwark = false;
  state.bulwarkMarks = new Set();
  checkEnd(state);
  if (state.phase === 'won' || state.phase === 'lost') return [];
  if (state.turn >= state.mission.cap) {
    if (state.mission.holdWin) {
      return endGame(state, true, 'HELD', 'Dawn breaks over the causeway — the light still burns!');
    }
    return endGame(state, false, null, 'Round ' + state.mission.cap + ' ends with raiders still standing.');
  }
  state.turn++;
  state.phase = 'player';
  for (const u of state.units) { u.moved = false; u.acted = false; u.undo = null; }
  const events = spawnDueWaves(state);
  log(state, 'Round ' + state.turn + ' — your move, keeper.');
  for (const e of events) log(state, e.text);
  state.lastEvents = events;
  checkEnd(state);
  return events;
}

// Defeat is checked first: light 0 or no heroes standing.
// Otherwise, all scheduled enemies defeated wins CLEAR at once.
export function checkEnd(state) {
  if (state.phase === 'won' || state.phase === 'lost') return;
  if (state.lighthouse.hp <= 0) { endGame(state, false, null, 'The lighthouse falls dark.'); return; }
  if (!heroesAlive(state).length) { endGame(state, false, null, 'All keepers are down.'); return; }
  if (state.spawnedWaves.size >= state.mission.waves.length && !enemiesAlive(state).length) {
    endGame(state, true, 'CLEAR', 'The causeway is clear — the light holds!');
  }
}

function endGame(state, won, ending, reason) {
  state.phase = won ? 'won' : 'lost';
  const heroesStanding = heroesAlive(state).length;
  const parts = scoreParts(state.kills, state.lighthouse.hp, heroesStanding, state.turn, state.mission.cap);
  const score = won ? parts.kills + parts.light + parts.heroes + parts.rounds : 0;
  state.result = {
    won, ending, reason, score,
    grade: won ? gradeFor(score, state.mission.grades) : null,
    kills: state.kills, totalEnemies: state.totalEnemies,
    enemiesRemaining: enemiesAlive(state).length,
    lighthouseHp: state.lighthouse.hp, heroesStanding,
    turns: state.turn, cap: state.mission.cap,
    waves: state.spawnedWaves.size, totalWaves: state.totalWaves,
    parts: won ? parts : { kills: state.kills * 100, light: state.lighthouse.hp * 10, heroes: heroesStanding * 50, rounds: 0 },
  };
  log(state, (won ? 'VICTORY (' + ending + ') — ' : 'DEFEAT — ') + reason);
  return [{ type: won ? 'win' : 'lose', text: reason }];
}

// Apply one policy action list for a hero (shared by demo + oracle).
export function applyBotActions(state, hero, actions) {
  const events = [];
  for (const a of actions) {
    if (state.phase !== 'player') break;
    if (a.do === 'move') events.push(...moveUnit(state, hero, a.x, a.y));
    else if (a.do === 'attack') events.push(...attack(state, hero, unitById(state, a.targetId)));
    else if (a.do === 'wait') events.push(...waitUnit(state, hero));
    else if (a.do === 'ability') {
      const target = {};
      if (a.targetId) target.unit = unitById(state, a.targetId);
      if (a.targetId2) target.unit2 = unitById(state, a.targetId2);
      if (a.x !== undefined) { target.x = a.x; target.y = a.y; }
      events.push(...useAbility(state, hero, a.ability, target));
    }
  }
  return events;
}

export function runEnemyPhaseInstant(state) {
  const events = [...endPlayerPhase(state)];
  let step;
  let guard = 0;
  while ((step = runEnemyStep(state)) !== null && guard++ < 100) events.push(...step);
  return events;
}

// Compact deterministic fingerprint of the whole battle state,
// including the combat stream position and cooldown clocks.
export function stateChecksum(state) {
  const parts = [state.turn, state.phase, state.kills, state.lighthouse.hp, state.rng.state, state.rng.draws];
  for (const u of [...state.units].sort((a, b) => a.id.localeCompare(b.id))) {
    parts.push(u.id + ':' + u.x + ',' + u.y + ',' + u.hp + ',' + (u.alive ? 1 : 0) + ',' +
      (u.stunned ? 1 : 0) + ',' + Object.values(u.readyRound).join('.'));
  }
  let h = 2166136261;
  const s = parts.join('|');
  for (let i = 0; i < s.length; i++) { h ^= s.charCodeAt(i); h = Math.imul(h, 16777619); }
  return (h >>> 0).toString(16).padStart(8, '0');
}

// Oracle checkpoint snapshot: kills, light, hero HP in
// Knight/Archer/Mage/Cleric order, draws and stream state.
export function checkpoint(state) {
  return {
    kills: state.kills,
    light: state.lighthouse.hp,
    heroHp: HERO_ORDER.map((k) => {
      const h = state.units.find((u) => u.kind === k);
      return h && h.alive ? h.hp : 0;
    }),
    draws: state.rng.draws,
    stream: state.rng.state,
    turn: state.turn,
    phase: state.phase,
  };
}
