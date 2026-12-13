// ai.js — two deterministic brains, no RNG in any decision.
//
// planEnemy() is the single source of truth for enemy behaviour:
// the intents and threat chevrons shown during the player phase
// come from running planEnemy for every enemy on the current
// board, and the enemy phase executes the same function again,
// re-evaluated fresh at each activation. Intents are recomputed
// after every confirmed action and live during a movement
// preview (origin vacated, ghost destination occupied).
//
// policyPhase() is the greedy hero policy G (and G+ with Volley
// and Mend) from the design spec: it drives the showcase replay
// and the balance oracle through legal engine actions only.

import { reachable, costToSources, bandCheck, bandTiles, manhattan, key, cmpCell, isPassable } from './grid.js';
import { defOf, COMBAT, HERO_ORDER, TARGET_ORDER } from './units.js';
import { previewAttack, shoveOutcome, novaTargets, volleyPreviews } from './combat.js';

export function occupiedKeys(state, exceptId) {
  const s = new Set();
  for (const u of state.units) {
    if (u.alive && u.id !== exceptId) s.add(key(u.x, u.y));
  }
  return s;
}

export function lighthouseUnit(state) {
  const lh = state.grid.lighthouse;
  return { id: 'lighthouse', kind: 'lighthouse', role: 'objective', x: lh.x, y: lh.y, hp: state.lighthouse.hp, maxHp: state.lighthouse.maxHp, alive: state.lighthouse.hp > 0 };
}

export function enemyDist(state, enemy) {
  return reachable(state.grid, enemy.x, enemy.y, defOf(enemy.kind).move, occupiedKeys(state, enemy.id));
}

// Every (destination, target) attack candidate for an enemy.
function attackCandidates(state, enemy, dist) {
  const def = defOf(enemy.kind);
  const lh = lighthouseUnit(state);
  const out = [];
  for (const t of dist.values()) {
    const ghost = { ...enemy, x: t.x, y: t.y };
    for (const h of state.units) {
      if (!h.alive || h.role !== 'hero') continue;
      const pv = previewAttack(state, ghost, h);
      if (pv.legal) out.push({ tile: t, target: h, pv, isLight: false });
    }
    const pvL = previewAttack(state, ghost, lh);
    if (pvL.legal) out.push({ tile: t, target: lh, pv: pvL, isLight: true });
  }
  return out;
}

// Lexicographic attack ranking: lethal first, hero before light,
// higher hit% x min(damage, target HP) integer product, lower
// target HP, fixed target order, lower move cost, earlier
// destination in reading order.
export function compareCandidates(a, b) {
  const lethalA = a.pv.dmg >= a.target.hp ? 0 : 1;
  const lethalB = b.pv.dmg >= b.target.hp ? 0 : 1;
  if (lethalA !== lethalB) return lethalA - lethalB;
  if (a.isLight !== b.isLight) return a.isLight ? 1 : -1;
  const prodA = a.pv.hit * Math.min(a.pv.dmg, a.target.hp);
  const prodB = b.pv.hit * Math.min(b.pv.dmg, b.target.hp);
  if (prodA !== prodB) return prodB - prodA;
  if (a.target.hp !== b.target.hp) return a.target.hp - b.target.hp;
  const ordA = TARGET_ORDER[a.target.kind], ordB = TARGET_ORDER[b.target.kind];
  if (ordA !== ordB) return ordA - ordB;
  if (a.tile.cost !== b.tile.cost) return a.tile.cost - b.tile.cost;
  return cmpCell(a.tile, b.tile);
}

function bestOf(cands) {
  let best = null;
  for (const c of cands) if (!best || compareCandidates(c, best) < 0) best = c;
  return best;
}

// Squares from which this enemy could attack the light.
function lightAttackSquares(state, enemy) {
  const def = defOf(enemy.kind);
  const lh = state.grid.lighthouse;
  const out = [];
  for (let y = 0; y < 8; y++) {
    for (let x = 0; x < 10; x++) {
      if (!isPassable(state.grid, x, y)) continue;
      if (bandCheck(state.grid, def, x, y, lh.x, lh.y).legal) out.push({ x, y });
    }
  }
  return out;
}

// Advance: minimize remaining terrain cost to a light-attack
// square (mobile units ignored in that calculation), then prefer
// a cell with a legal attack, then lower move cost, then reading
// order. From the chosen cell take the highest-ranked legal
// attack, if any — an advancing Torchbearer strikes its blocker.
function advancePlan(state, enemy, dist, cands) {
  const field = costToSources(state.grid, lightAttackSquares(state, enemy));
  const attackTiles = new Set(cands.map((c) => key(c.tile.x, c.tile.y)));
  let best = null;
  for (const t of dist.values()) {
    const rem = field.has(key(t.x, t.y)) ? field.get(key(t.x, t.y)) : Infinity;
    const cand = { tile: t, rem, hasAttack: attackTiles.has(key(t.x, t.y)) };
    if (!best ||
      cand.rem < best.rem ||
      (cand.rem === best.rem && cand.hasAttack && !best.hasAttack) ||
      (cand.rem === best.rem && cand.hasAttack === best.hasAttack &&
        (cand.tile.cost < best.tile.cost ||
          (cand.tile.cost === best.tile.cost && cmpCell(cand.tile, best.tile) < 0)))) {
      best = cand;
    }
  }
  const dest = best ? best.tile : { x: enemy.x, y: enemy.y, cost: 0, path: [{ x: enemy.x, y: enemy.y }] };
  const here = cands.filter((c) => c.tile.x === dest.x && c.tile.y === dest.y);
  const shot = here.length ? bestOf(here) : null;
  return {
    kind: shot ? (shot.isLight ? 'attack-lighthouse' : 'attack-hero') : 'advance',
    moveTo: { x: dest.x, y: dest.y },
    path: dest.path,
    attack: shot ? shot.target : null,
    pv: shot ? shot.pv : null,
    taunted: false,
  };
}

// The enemy plan: {kind, moveTo, path, attack, pv, taunted}.
// Priorities: stun skip; Bulwark restriction; Torchbearer
// light-first then advance; ranked attacks; advance.
export function planEnemy(state, enemy) {
  const stay = { x: enemy.x, y: enemy.y };
  if (enemy.stunned) {
    return { kind: 'stunned', moveTo: stay, path: [stay], attack: null, pv: null, taunted: false };
  }
  const dist = enemyDist(state, enemy);
  const cands = attackCandidates(state, enemy, dist);

  const knight = state.units.find((u) => u.alive && u.kind === 'knight' && u.bulwark);
  const marked = !!(knight && state.bulwarkMarks && state.bulwarkMarks.has(enemy.id));
  if (marked) {
    const onKnight = cands.filter((c) => c.target.id === knight.id);
    if (onKnight.length) {
      const chosen = bestOf(onKnight);
      return {
        kind: 'attack-hero', moveTo: { x: chosen.tile.x, y: chosen.tile.y },
        path: chosen.tile.path, attack: chosen.target, pv: chosen.pv, taunted: true,
      };
    }
    // Cannot legally attack the Knight: normal priorities apply.
  }

  if (enemy.kind === 'torchbearer') {
    const onLight = cands.filter((c) => c.isLight);
    if (onLight.length) {
      const chosen = bestOf(onLight);
      return {
        kind: 'attack-lighthouse', moveTo: { x: chosen.tile.x, y: chosen.tile.y },
        path: chosen.tile.path, attack: chosen.target, pv: chosen.pv, taunted: false,
      };
    }
    return advancePlan(state, enemy, dist, cands);
  }

  if (cands.length) {
    const chosen = bestOf(cands);
    return {
      kind: chosen.isLight ? 'attack-lighthouse' : 'attack-hero',
      moveTo: { x: chosen.tile.x, y: chosen.tile.y },
      path: chosen.tile.path, attack: chosen.target, pv: chosen.pv, taunted: false,
    };
  }
  return advancePlan(state, enemy, dist, cands);
}

// POSSIBLE overlay: every walkable tile (plus the light) inside
// this enemy's legal attack bands from any reachable landing
// square. A stunned enemy projects none.
export function threatTilesFor(state, enemy) {
  const out = new Set();
  if (enemy.stunned || !enemy.alive) return out;
  const def = defOf(enemy.kind);
  const dist = enemyDist(state, enemy);
  for (const t of dist.values()) {
    for (const b of bandTiles(state.grid, def, t.x, t.y)) {
      if (isPassable(state.grid, b.x, b.y) || (b.x === state.grid.lighthouse.x && b.y === state.grid.lighthouse.y)) {
        out.add(key(b.x, b.y));
      }
    }
  }
  return out;
}

// Intents for every living enemy on the current board, each
// computed independently with no simulated damage. `ghost`
// ({unitId, x, y}) previews a hero move: origin vacated,
// destination occupied; the board is restored before returning.
export function computeIntents(state, ghost = null) {
  let moved = null;
  if (ghost) {
    moved = state.units.find((u) => u.id === ghost.unitId);
    if (moved) { ghost.ox = moved.x; ghost.oy = moved.y; moved.x = ghost.x; moved.y = ghost.y; }
  }
  const intents = new Map();
  const possible = new Map();
  const threat = new Set();
  for (const e of state.units) {
    if (!e.alive || e.role !== 'enemy') continue;
    intents.set(e.id, planEnemy(state, e));
    const p = threatTilesFor(state, e);
    possible.set(e.id, p);
    for (const k of p) threat.add(k);
  }
  if (moved) { moved.x = ghost.ox; moved.y = ghost.oy; }
  return { intents, possible, threat };
}

// ---- greedy hero policy G / G+ ----------------------------------
// G: Nova-first check at phase start (>= 3 targets), then
// Knight, Archer, Mage, Cleric; Knight takes a water Shove
// first; otherwise the best basic attack (kill > nominal damage
// > hit% > move cost > enemy ID > landing reading order); else
// stay and Wait. No Volley, Bulwark, non-water Shove or Mend.
// G+ adds Volley and Mend at the corresponding activations.

export function heroDist(state, hero, stationary = false) {
  if (stationary) {
    return new Map([[key(hero.x, hero.y), { x: hero.x, y: hero.y, cost: 0, path: [{ x: hero.x, y: hero.y }] }]]);
  }
  return reachable(state.grid, hero.x, hero.y, defOf(hero.kind).move, occupiedKeys(state, hero.id));
}

function cdReady(state, hero, abilityId) {
  return state.turn >= (hero.readyRound[abilityId] || 1);
}

function compareBasic(a, b) {
  const killA = a.pv.dmg >= a.target.hp ? 0 : 1;
  const killB = b.pv.dmg >= b.target.hp ? 0 : 1;
  if (killA !== killB) return killA - killB;
  if (a.pv.dmg !== b.pv.dmg) return b.pv.dmg - a.pv.dmg;
  if (a.pv.hit !== b.pv.hit) return b.pv.hit - a.pv.hit;
  if (a.tile.cost !== b.tile.cost) return a.tile.cost - b.tile.cost;
  if (a.target.spawnId !== b.target.spawnId) return a.target.spawnId - b.target.spawnId;
  return cmpCell(a.tile, b.tile);
}

export function bestBasic(state, hero, stationary = false) {
  const dist = heroDist(state, hero, stationary);
  let best = null;
  for (const t of dist.values()) {
    const ghost = { ...hero, x: t.x, y: t.y };
    for (const e of state.units) {
      if (!e.alive || e.role !== 'enemy') continue;
      const pv = previewAttack(state, ghost, e);
      if (!pv.legal) continue;
      const cand = { tile: t, target: e, pv };
      if (!best || compareBasic(cand, best) < 0) best = cand;
    }
  }
  return best;
}

function waterShoveChoice(state, knight, stationary) {
  const dist = heroDist(state, knight, stationary);
  let best = null;
  for (const t of dist.values()) {
    const ghost = { ...knight, x: t.x, y: t.y };
    for (const e of state.units) {
      if (!e.alive || e.role !== 'enemy') continue;
      if (manhattan(t.x, t.y, e.x, e.y) !== 1) continue;
      if (shoveOutcome(state, ghost, e).kind !== 'drown') continue;
      const cand = { tile: t, target: e };
      if (!best ||
        cand.target.hp > best.target.hp ||
        (cand.target.hp === best.target.hp && cand.tile.cost < best.tile.cost) ||
        (cand.target.hp === best.target.hp && cand.tile.cost === best.tile.cost && cand.target.spawnId < best.target.spawnId) ||
        (cand.target.hp === best.target.hp && cand.tile.cost === best.tile.cost && cand.target.spawnId === best.target.spawnId && cmpCell(cand.tile, best.tile) < 0)) {
        best = cand;
      }
    }
  }
  return best;
}

function novaFirstChoice(state, mage, stationary) {
  const dist = heroDist(state, mage, stationary);
  let best = null;
  for (const t of dist.values()) {
    for (let cy = 0; cy < 8; cy++) {
      for (let cx = 0; cx < 10; cx++) {
        const d = manhattan(t.x, t.y, cx, cy);
        if (d < 1 || d > 3) continue;
        const n = novaTargets(state, cx, cy).length;
        if (n < 3) continue;
        const cand = { tile: t, cx, cy, n };
        if (!best ||
          cand.n > best.n ||
          (cand.n === best.n && cand.tile.cost < best.tile.cost) ||
          (cand.n === best.n && cand.tile.cost === best.tile.cost && cmpCell(cand.tile, best.tile) < 0) ||
          (cand.n === best.n && cand.tile.cost === best.tile.cost && cmpCell(cand.tile, best.tile) === 0 && cmpCell({ x: cand.cx, y: cand.cy }, { x: best.cx, y: best.cy }) < 0)) {
          best = cand;
        }
      }
    }
  }
  return best;
}

function volleyChoice(state, archer, stationary) {
  const dist = heroDist(state, archer, stationary);
  let best = null;
  for (const t of dist.values()) {
    const ghost = { ...archer, x: t.x, y: t.y };
    const inRange = state.units.filter((e) => e.alive && e.role === 'enemy' &&
      previewAttack(state, ghost, e, { baseDmg: COMBAT.volleyDmg }).legal)
      .sort((a, b) => a.spawnId - b.spawnId);
    for (let i = 0; i < inRange.length; i++) {
      for (let j = i + 1; j < inRange.length; j++) {
        const shots = volleyPreviews(state, ghost, inRange[i], inRange[j]);
        const kills = shots.filter((s) => s.pv.dmg >= s.def.hp).length;
        const cand = {
          tile: t, a: shots[0].def, b: shots[1].def, kills,
          dmgSum: shots[0].pv.dmg + shots[1].pv.dmg,
          hitSum: shots[0].pv.hit + shots[1].pv.hit,
        };
        if (!best ||
          cand.kills > best.kills ||
          (cand.kills === best.kills && cand.dmgSum > best.dmgSum) ||
          (cand.kills === best.kills && cand.dmgSum === best.dmgSum && cand.hitSum > best.hitSum) ||
          (cand.kills === best.kills && cand.dmgSum === best.dmgSum && cand.hitSum === best.hitSum && cand.tile.cost < best.tile.cost) ||
          (cand.kills === best.kills && cand.dmgSum === best.dmgSum && cand.hitSum === best.hitSum && cand.tile.cost === best.tile.cost && cand.a.spawnId < best.a.spawnId) ||
          (cand.kills === best.kills && cand.dmgSum === best.dmgSum && cand.hitSum === best.hitSum && cand.tile.cost === best.tile.cost && cand.a.spawnId === best.a.spawnId && cand.b.spawnId < best.b.spawnId) ||
          (cand.kills === best.kills && cand.dmgSum === best.dmgSum && cand.hitSum === best.hitSum && cand.tile.cost === best.tile.cost && cand.a.spawnId === best.a.spawnId && cand.b.spawnId === best.b.spawnId && cmpCell(cand.tile, best.tile) < 0)) {
          best = cand;
        }
      }
    }
  }
  return best;
}

function mendChoice(state, cleric, stationary) {
  const dist = heroDist(state, cleric, stationary);
  let best = null;
  for (const t of dist.values()) {
    for (const h of state.units) {
      if (!h.alive || h.role !== 'hero') continue;
      if (h.maxHp - h.hp < COMBAT.mendHeal) continue;
      const d = h.id === cleric.id ? 0 : manhattan(t.x, t.y, h.x, h.y);
      if (d > 3) continue;
      const cand = { tile: t, target: h };
      if (!best ||
        cand.target.hp < best.target.hp ||
        (cand.target.hp === best.target.hp && cand.tile.cost < best.tile.cost) ||
        (cand.target.hp === best.target.hp && cand.tile.cost === best.tile.cost && HERO_ORDER.indexOf(cand.target.kind) < HERO_ORDER.indexOf(best.target.kind)) ||
        (cand.target.hp === best.target.hp && cand.tile.cost === best.tile.cost && cand.target.kind === best.target.kind && cmpCell(cand.tile, best.tile) < 0)) {
        best = cand;
      }
    }
  }
  return best;
}

function moveAction(hero, tile) {
  return tile.x !== hero.x || tile.y !== hero.y ? [{ do: 'move', x: tile.x, y: tile.y }] : [];
}

// One policy activation for one hero: a list of engine actions.
export function planPolicyActivation(state, hero, cfg) {
  const stationary = !!cfg.stationary;
  if (hero.kind === 'knight' && cdReady(state, hero, 'shove')) {
    const shove = waterShoveChoice(state, hero, stationary);
    if (shove) return [...moveAction(hero, shove.tile), { do: 'ability', ability: 'shove', targetId: shove.target.id }];
  }
  if (cfg.plus && hero.kind === 'cleric' && cdReady(state, hero, 'mend')) {
    const mend = mendChoice(state, hero, stationary);
    if (mend) return [...moveAction(hero, mend.tile), { do: 'ability', ability: 'mend', targetId: mend.target.id }];
  }
  const basic = bestBasic(state, hero, stationary);
  if (cfg.plus && hero.kind === 'archer' && cdReady(state, hero, 'volley')) {
    const volley = volleyChoice(state, hero, stationary);
    const basicKills = basic && basic.pv.dmg >= basic.target.hp;
    if (volley && (volley.kills >= 1 || !basicKills)) {
      return [...moveAction(hero, volley.tile), { do: 'ability', ability: 'volley', targetId: volley.a.id, targetId2: volley.b.id }];
    }
  }
  if (basic) return [...moveAction(hero, basic.tile), { do: 'attack', targetId: basic.target.id }];
  return [{ do: 'wait' }];
}

// A whole player phase under the policy. cfg: {plus, stationary,
// order} where order is the hero-kind activation order (default
// Knight, Archer, Mage, Cleric). `exec(state, hero, actions)`
// applies one activation and returns its events.
export function policyPhase(state, cfg, exec) {
  const events = [];
  const order = cfg.order || HERO_ORDER;
  const heroOf = (kind) => state.units.find((u) => u.kind === kind);
  const mage = heroOf('mage');
  if (mage && mage.alive && !mage.acted && cdReady(state, mage, 'nova')) {
    const nova = novaFirstChoice(state, mage, !!cfg.stationary);
    if (nova) {
      events.push(...exec(state, mage, [...moveAction(mage, nova.tile), { do: 'ability', ability: 'nova', x: nova.cx, y: nova.cy }]));
    }
  }
  for (const kind of order) {
    if (state.phase !== 'player') break;
    const hero = heroOf(kind);
    if (!hero || !hero.alive || hero.acted) continue;
    events.push(...exec(state, hero, planPolicyActivation(state, hero, cfg)));
  }
  return events;
}
