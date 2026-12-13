// demo.js — screenshot staging (?shot=1..4). Every scene is
// reached by playing the real showcase replay (Mission 1, seed
// 20261213, greedy policy G) through engine actions — never by
// teleporting units — so the screenshots show states the game
// itself produces, with the oracle's exact numbers. Returns a UI
// description {selectedId, ghost, mode, previewTargetId,
// novaCenter, floaters, novaSummary} that main.js applies.

import { createGame, moveUnit, useAbility, applyBotActions, runEnemyPhaseInstant, unitById } from './state.js';
import { policyPhase } from './ai.js';

export const SHOWCASE_SEED = 20261213;

function hero(state, kind) { return state.units.find((u) => u.kind === kind); }
function enemy(state, id) { return state.units.find((u) => u.spawnId === id); }

// Shot 2 — Round 1 before the first confirmation: Knight F3
// previews F3 → G3 → G4 and targets Slinger #02 G5; the shove
// landing G6 is water.
export function stageShot2(seed) {
  const state = createGame('first-light', seed);
  return { state, selectedId: 'knight', ghost: { x: 6, y: 3 }, mode: 'shove', previewTargetId: 'e2' };
}

// Shot 1 (cover) — Round 1 just after the Knight drowns #02.
// Archer C4 selected, previewing D4, targeting #01 F4.
export function stageShot1(seed) {
  const state = createGame('first-light', seed);
  moveUnit(state, hero(state, 'knight'), 6, 3);
  useAbility(state, hero(state, 'knight'), 'shove', { unit: enemy(state, 2) });
  return { state, selectedId: 'archer', ghost: { x: 3, y: 3 }, mode: 'attack', previewTargetId: 'e1' };
}

// Shot 3 — Round 3: the policy's Nova-first activation. Mage
// F6 → F5 casts Ember Nova centered H4; capture after HP updates
// with the three −5 numbers frozen over H3, I4, H5.
export function stageShot3(seed) {
  const state = createGame('first-light', seed);
  policyPhase(state, {}, applyBotActions);
  runEnemyPhaseInstant(state);
  policyPhase(state, {}, applyBotActions);
  runEnemyPhaseInstant(state);
  const mage = hero(state, 'mage');
  moveUnit(state, mage, 5, 4);
  const events = useAbility(state, mage, 'nova', { x: 7, y: 3 });
  const floaters = events.filter((e) => e.type === 'damage')
    .map((e) => ({ x: e.x, y: e.y, text: '−' + e.actual, color: '#fdba74', frozen: true, size: 38 }));
  const rows = events.filter((e) => e.type === 'damage')
    .map((e) => '#' + String(unitById(state, e.unitId).spawnId).padStart(2, '0') + ' · ' + e.hpBefore + ' → ' + e.hp);
  return {
    state, selectedId: 'mage', mode: 'nova-done', floaters,
    novaCenter: { x: 7, y: 3 },
    novaSummary: { big: '<span class="big-line">3 HIT</span><span class="big-line">15 DMG</span>', rows },
  };
}

// Shot 4 — the finished showcase: policy G clears Mission 1 on
// round 4, 1195 · S. The map stays visible behind the result.
export function stageShot4(seed) {
  const state = createGame('first-light', seed);
  let guard = 0;
  while (state.phase === 'player' && guard++ < 20) {
    policyPhase(state, {}, applyBotActions);
    if (state.phase === 'player') runEnemyPhaseInstant(state);
  }
  return { state, selectedId: null, mode: 'end' };
}

export function stageShot(n, seed) {
  if (n === 1) return stageShot1(seed);
  if (n === 2) return stageShot2(seed);
  if (n === 3) return stageShot3(seed);
  return stageShot4(seed);
}
