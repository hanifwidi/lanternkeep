// oracle-test.mjs — headless proof that LANTERNKEEP's numbers are
// exactly the design spec's numbers. Run: node tests/oracle-test.mjs
// Pins: the Park–Miller stream, weighted movement fixtures, the
// 14-row combat preview table, skill acceptance cases, the
// Silent Watch enemy test, the greedy-policy showcase replay
// (1195 · S), intent refresh, replay integrity, the G/G+ balance
// sample, both Mission 3 endings, skirmish layout, score/grades,
// cooldown clocks, blocked spawns and round-cap endings.

import { createGame, moveTilesFor, moveUnit, attack, useAbility, waitUnit, endPlayerPhase, runEnemyStep, runEnemyPhaseInstant, applyBotActions, unitById, enemiesAlive, heroesAlive, stateChecksum, checkpoint, abilityReadyRound } from '../game/state.js';
import { previewAttack, resolveAttack, shoveOutcome, volleyPreviews, missReason } from '../game/combat.js';
import { planEnemy, computeIntents, policyPhase } from '../game/ai.js';
import { parseGrid, isPassable, costToSources, key, cellName, parseCell, cmpCell } from '../game/grid.js';
import { Rng, validSeed } from '../game/rng.js';
import { scoreFor, gradeFor, ENEMIES } from '../game/units.js';
import { MISSIONS } from '../game/missions.js';

let failures = 0;
function eq(actual, expected, label) {
  const a = JSON.stringify(actual), e = JSON.stringify(expected);
  if (a === e) console.log('  ok  ' + label);
  else { failures++; console.log('FAIL  ' + label + '\n      expected ' + e + '\n      actual   ' + a); }
}
function ok(cond, label) { eq(!!cond, true, label); }

const SEED = 20261213;
const at = (name) => parseCell(name);
const hero = (s, kind) => s.units.find((u) => u.kind === kind);
const enemy = (s, id) => s.units.find((u) => u.spawnId === id);

// ---------- RNG stream ----------
console.log('Park–Miller stream');
{
  const rng = new Rng(SEED);
  const rolls = [];
  for (let i = 0; i < 10; i++) rolls.push(rng.roll());
  eq(rolls, [58, 15, 38, 2, 48, 72, 99, 63, 17, 86], 'seed 20261213 first ten rolls');
  eq(rng.state, 1834474900, 'state after ten draws');
  eq(new Rng(9).roll(), 1, 'seed 9 first roll is 1');
  ok(validSeed(1) && validSeed(2147483646) && !validSeed(0) && !validSeed(2147483647) && !validSeed(1.5), 'seed range 1..2147483646 enforced');
  let threw = false;
  try { createGame('first-light', 0); } catch { threw = true; }
  ok(threw, 'createGame rejects seed 0');
}

// ---------- maps ----------
console.log('Maps');
{
  const walk = MISSIONS.map((m) => {
    const g = parseGrid(m.rows);
    let n = 0;
    for (let y = 0; y < 8; y++) for (let x = 0; x < 10; x++) if (isPassable(g, x, y)) n++;
    return n;
  });
  eq(walk, [48, 45, 48], 'walkable cells before units: 48 / 45 / 48');
  for (const m of MISSIONS) {
    const g = parseGrid(m.rows);
    const field = costToSources(g, [at('A5')]);
    let total = 0, conn = 0;
    for (let y = 0; y < 8; y++) for (let x = 0; x < 10; x++) if (isPassable(g, x, y)) { total++; if (field.has(key(x, y))) conn++; }
    eq(conn, total, m.id + ': every walkable cell connects to A5');
    eq(cellName(g.lighthouse.x, g.lighthouse.y), 'B5', m.id + ': lighthouse at B5');
  }
}

// ---------- movement fixtures (spec 7.1) ----------
console.log('Weighted movement fixtures');
{
  const s = createGame('first-light', SEED);
  const byCost = (u) => {
    const dist = moveTilesFor(s, u);
    const counts = {};
    for (const n of dist.values()) if (n.cost > 0) counts[n.cost] = (counts[n.cost] || 0) + 1;
    return { counts, total: dist.size - 1, dist };
  };
  eq(byCost(hero(s, 'knight')).counts, { 1: 2, 2: 4, 3: 6, 4: 5 }, 'Knight F3 counts by cost (17)');
  eq(byCost(hero(s, 'archer')).counts, { 1: 4, 2: 4, 3: 4, 4: 4 }, 'Archer C4 counts by cost (16)');
  eq(byCost(hero(s, 'mage')).counts, { 1: 3, 2: 4, 3: 4 }, 'Mage D5 counts by cost (11)');
  eq(byCost(hero(s, 'cleric')).counts, { 1: 2, 2: 5, 3: 3, 4: 2 }, 'Cleric D6 counts by cost (12)');
  eq(byCost(enemy(s, 1)).total, 16, 'Raider F4 destinations (16)');
  eq(byCost(enemy(s, 2)).total, 19, 'Slinger G5 destinations (19)');
  eq(byCost(enemy(s, 3)).counts, { 1: 1, 2: 4, 3: 2, 4: 2, 5: 1 }, 'Torchbearer E7 counts by cost (10)');
  const sets = (u) => {
    const dist = moveTilesFor(s, u);
    const out = {};
    for (let c = 1; c <= 4; c++) out[c] = [...dist.values()].filter((n) => n.cost === c).sort(cmpCell).map((n) => cellName(n.x, n.y));
    return out;
  };
  eq(sets(hero(s, 'knight')), {
    1: ['E3', 'G3'], 2: ['E2', 'D3', 'H3', 'G4'],
    3: ['G2', 'H2', 'C3', 'I3', 'D4', 'H4'], 4: ['D2', 'B3', 'J3', 'I4', 'H5'],
  }, 'Knight exact tile sets by cost');
  eq(sets(hero(s, 'archer')), {
    1: ['C3', 'B4', 'D4', 'C5'], 2: ['B3', 'D3', 'A4', 'C6'],
    3: ['C2', 'E3', 'A5', 'B6'], 4: ['D2', 'E2', 'A6', 'C7'],
  }, 'Archer exact tile sets by cost');
  ok(!moveTilesFor(s, hero(s, 'knight')).has(key(8, 1)), 'I2 costs at least 5: Knight cannot reach it');
  eq(moveTilesFor(s, hero(s, 'archer')).get(key(3, 1)).cost, 4, 'D2 legal for Archer at cost 4 (via D3, not double sand)');

  // After the opening Shove the Archer gains F3 at cost 4 (17 total).
  const knight = hero(s, 'knight');
  moveUnit(s, knight, 6, 3);
  useAbility(s, knight, 'shove', { unit: enemy(s, 2) });
  const archerDist = moveTilesFor(s, hero(s, 'archer'));
  eq(archerDist.size - 1, 17, 'Archer has 17 destinations after the opening Shove');
  eq(archerDist.get(key(5, 2)).cost, 4, 'F3 gained at cost 4');

  const counts = (id) => {
    const g = createGame(id, SEED);
    return ['knight', 'archer', 'mage', 'cleric'].map((k) => moveTilesFor(g, hero(g, k)).size - 1);
  };
  eq(counts('broken-span'), [10, 10, 5, 11], 'Mission 2 opening hero counts');
  eq(counts('last-watch'), [15, 14, 7, 12], 'Mission 3 opening hero counts');
}

// ---------- combat preview table (spec 7.2) ----------
console.log('Combat preview table');
{
  function isolated(pieces) {
    const s = createGame('first-light', SEED);
    s.units = pieces.map((p, i) => {
      const c = at(p.cell);
      const def = { knight: 30, archer: 20, mage: 18, cleric: 22, raider: 14, slinger: 10, brute: 30, torchbearer: 12 }[p.kind];
      return {
        id: 'p' + i, kind: p.kind, role: ['knight', 'archer', 'mage', 'cleric'].includes(p.kind) ? 'hero' : 'enemy',
        x: c.x, y: c.y, hp: def, maxHp: def, alive: true, bulwark: !!p.bulwark,
        moved: false, acted: false, stunned: false, readyRound: {}, spawnId: i + 1,
      };
    });
    return s;
  }
  const pv = (s, a, b) => previewAttack(s, s.units[a], s.units[b]);
  const rows = [
    [[{ kind: 'archer', cell: 'C4' }, { kind: 'raider', cell: 'F4' }], 0, 1, [65, 4], 'Archer C4 -> Raider F4, crate'],
    [[{ kind: 'archer', cell: 'C4' }, { kind: 'raider', cell: 'F4' }, { kind: 'knight', cell: 'G4' }], 0, 1, [80, 7], '+ Knight G4 flank'],
    [[{ kind: 'archer', cell: 'D4' }, { kind: 'raider', cell: 'F4' }], 0, 1, [75, 6], 'Archer D4 raised + crate'],
    [[{ kind: 'archer', cell: 'D4' }, { kind: 'raider', cell: 'F4' }, { kind: 'knight', cell: 'G4' }], 0, 1, [90, 9], 'cover image: height+crate+flank'],
    [[{ kind: 'archer', cell: 'D4' }, { kind: 'torchbearer', cell: 'E7' }], 0, 1, [90, 8], 'extended band distance 4'],
    [[{ kind: 'archer', cell: 'D4' }, { kind: 'raider', cell: 'H4' }], 0, 1, [65, 5], 'extended + crate'],
    [[{ kind: 'archer', cell: 'D4' }, { kind: 'raider', cell: 'D2' }], 0, 1, [100, 9], 'raised distance 2'],
    [[{ kind: 'mage', cell: 'E5' }, { kind: 'raider', cell: 'F4' }], 0, 1, [90, 6], 'corner touch is clear'],
    [[{ kind: 'slinger', cell: 'F4' }, { kind: 'mage', cell: 'D4' }], 0, 1, [65, 2], 'crate vs Mage on height (no defense)'],
    [[{ kind: 'slinger', cell: 'F6' }, { kind: 'cleric', cell: 'D6' }, { kind: 'torchbearer', cell: 'C6' }], 0, 1, [100, 10], 'raised flanked slinger'],
    [[{ kind: 'raider', cell: 'D4' }, { kind: 'knight', cell: 'D5', bulwark: true }, { kind: 'slinger', cell: 'D6' }], 0, 1, [100, 7], 'flank into Bulwark'],
  ];
  for (const [pieces, a, b, expected, label] of rows) {
    const s = isolated(pieces);
    const p = pv(s, a, b);
    eq([p.hit, p.dmg], expected, label);
  }
  let s = isolated([{ kind: 'archer', cell: 'D4' }, { kind: 'raider', cell: 'D3' }]);
  eq([pv(s, 0, 1).legal, pv(s, 0, 1).reason], [false, 'TOO CLOSE'], 'inside minimum range is TOO CLOSE');
  s = isolated([{ kind: 'archer', cell: 'C4' }, { kind: 'raider', cell: 'G4' }]);
  eq([pv(s, 0, 1).legal, pv(s, 0, 1).reason], [false, 'OUT OF RANGE'], 'distance 4 on stone is OUT OF RANGE');
  s = isolated([{ kind: 'torchbearer', cell: 'C5' }]);
  const light = { kind: 'lighthouse', id: 'lighthouse', x: 1, y: 4, hp: 40, alive: true };
  const pl = previewAttack(s, s.units[0], light);
  eq([pl.certain, pl.dmg], [true, 8], 'Torchbearer vs light: certain 8');
}

// ---------- acceptance cases ----------
console.log('Acceptance cases');
{
  // Covered Archer shot at three stream states.
  function coveredShot(streamState) {
    const s = createGame('first-light', SEED);
    s.rng.state = streamState;
    const archer = hero(s, 'archer'), raider = enemy(s, 1);
    const events = resolveAttack(s, archer, raider);
    return { s, events, raider };
  }
  let r = coveredShot(33026378);
  eq([r.events[0].type, r.events[0].roll, r.events[0].dmg, r.raider.hp], ['hit', 48, 4, 10], 'state 33026378: roll 48 hits for 4');
  r = coveredShot(1023554120);
  eq([r.events[0].type, r.events[0].roll, r.events[0].reason], ['miss', 72, 'CRATE COVER'], 'state 1023554120: roll 72 MISS · CRATE COVER');
  r = coveredShot(1530082370);
  eq([r.events[0].type, r.events[0].roll, r.events[0].reason], ['miss', 99, 'EVASION'], 'state 1530082370: roll 99 MISS · EVASION');
  // Spec miss-attribution boundaries at 65% behind a crate:
  // 66-90 CRATE COVER, 91-100 EVASION (65 itself hits).
  const coveredPv = previewAttack(createGame('first-light', SEED), hero(createGame('first-light', SEED), 'archer'), enemy(createGame('first-light', SEED), 1));
  eq([missReason(coveredPv, 66), missReason(coveredPv, 90), missReason(coveredPv, 91)], ['CRATE COVER', 'CRATE COVER', 'EVASION'], 'miss attribution boundaries at 65% behind crate');

  // Volley from D4, click order must not matter.
  function volleyRun(firstId) {
    const s = createGame('first-light', SEED);
    moveUnit(s, hero(s, 'knight'), 6, 3);
    moveUnit(s, hero(s, 'archer'), 3, 3);
    const a = enemy(s, firstId), b = enemy(s, firstId === 1 ? 3 : 1);
    const previews = volleyPreviews(s, hero(s, 'archer'), a, b).map((x) => [x.def.spawnId, x.pv.hit, x.pv.dmg]);
    const events = useAbility(s, hero(s, 'archer'), 'volley', { unit: a, unit2: b });
    return { s, previews, events };
  }
  const v1 = volleyRun(1), v2 = volleyRun(3);
  eq(v1.previews, [[1, 90, 7], [3, 90, 6]], 'Volley previews 90%/7 and 90%/6 in spawn order');
  eq([enemy(v1.s, 1).hp, enemy(v1.s, 3).hp], [7, 6], 'Volley rolls 58,15 leave HP 7 and 6');
  eq([enemy(v2.s, 1).hp, enemy(v2.s, 3).hp, v2.s.rng.state], [7, 6, v1.s.rng.state], 'clicking #03 first gives the identical result');
  eq(v1.events.filter((e) => e.type === 'hit' || e.type === 'miss').map((e) => e.roll), [58, 15], 'Volley rolls are 58 then 15');

  // Shove into crate: stays, 11 HP, skips exactly one activation.
  {
    const s = createGame('first-light', SEED);
    const knight = hero(s, 'knight'), raider = enemy(s, 1);
    moveUnit(s, knight, 6, 3);
    const out = shoveOutcome(s, knight, raider);
    eq([out.kind, out.hpAfter], ['stun', 11], 'shove west into E4 crate: stun, 14 -> 11');
    useAbility(s, knight, 'shove', { unit: raider });
    eq([cellName(raider.x, raider.y), raider.hp, raider.stunned], ['F4', 11, true], 'raider stays on F4 at 11 HP, stunned');
    endPlayerPhase(s);
    const step1 = runEnemyStep(s);
    ok(step1.some((e) => e.type === 'stunned-skip'), '#01 skips its next activation entirely');
    let step; while ((step = runEnemyStep(s)) !== null) { /* drain */ }
    endPlayerPhase(s);
    const step2 = runEnemyStep(s);
    ok(!step2.some((e) => e.type === 'stunned-skip'), '#01 acts again the following round (exactly one skip)');
  }
  // Shove south into water drowns; Brute is anchored.
  {
    const s = createGame('first-light', SEED);
    const knight = hero(s, 'knight'), raider = enemy(s, 1);
    raider.x = 6; raider.y = 4; // G5 for the isolated case
    enemy(s, 2).alive = false; enemy(s, 2).hp = 0;
    moveUnit(s, knight, 6, 3);
    eq(shoveOutcome(s, knight, raider).kind, 'drown', 'shove south from G5 drowns at G6');
    useAbility(s, knight, 'shove', { unit: raider });
    eq([raider.alive, s.kills], [false, 1], 'drowned raider counts exactly one kill');

    const s2 = createGame('first-light', SEED);
    const k2 = hero(s2, 'knight');
    const brute = { id: 'e9', kind: 'brute', role: 'enemy', x: 6, y: 4, hp: 30, maxHp: 30, alive: true, stunned: false, bulwark: false, readyRound: {}, spawnId: 9 };
    s2.units.push(brute);
    moveUnit(s2, k2, 6, 3);
    eq(shoveOutcome(s2, k2, brute).kind, 'anchored', 'Brute on G5 is ANCHORED');
    const drawsBefore = s2.rng.draws;
    const ev = useAbility(s2, k2, 'shove', { unit: brute });
    eq([ev[0].type, k2.acted, abilityReadyRound(k2, 'shove'), s2.rng.draws, brute.hp],
      ['error', false, 1, drawsBefore, 30], 'anchored shove spends no action, cooldown or draw');
  }
  // Bulwark taunt.
  {
    function bulwarkRun(useBulwark) {
      const s = createGame('first-light', SEED);
      s.units = s.units.filter((u) => u.kind === 'knight' || u.kind === 'torchbearer');
      const knight = hero(s, 'knight'), torch = enemy(s, 3);
      knight.x = 3; knight.y = 4; // D5
      torch.x = 2; torch.y = 4;   // C5
      if (useBulwark) useAbility(s, knight, 'bulwark', {});
      const stayPv = previewAttack(s, torch, knight);
      const plan = planEnemy(s, torch);
      endPlayerPhase(s);
      const events = runEnemyStep(s);
      return { s, knight, plan, events, stayPv };
    }
    const withB = bulwarkRun(true);
    // The fixture's stated strike is the stay-at-C5 preview: 90%/1.
    eq([withB.stayPv.hit, withB.stayPv.dmg], [90, 1], 'Bulwark fixture arithmetic from C5: 90% for 1 (4 - 4 armor)');
    // Section 5 ranking then prefers the raised D4 square
    // (product 100x2=200 over 90x1=90), so the marked Torchbearer
    // steps to D4 and strikes for 2 at 100%. The taunt still
    // overrides the adjacent light, which is the fixture's point.
    eq([withB.plan.taunted, withB.plan.attack.id, cellName(withB.plan.moveTo.x, withB.plan.moveTo.y), withB.plan.pv.hit, withB.plan.pv.dmg],
      [true, 'knight', 'D4', 100, 2], 'marked Torchbearer is TAUNTED → KNIGHT (ranking picks raised D4)');
    eq([withB.knight.hp, withB.s.lighthouse.hp], [28, 40], 'Torchbearer strikes the Knight, light untouched');
    const withoutB = bulwarkRun(false);
    eq(withoutB.s.lighthouse.hp, 32, 'without Bulwark the Torchbearer deals 8 to the light');
    eq(withoutB.s.rng.draws, 0, 'light strike consumes no draw');
  }
  // Mend.
  {
    const s = createGame('first-light', SEED);
    const mage = hero(s, 'mage'), cleric = hero(s, 'cleric');
    mage.x = 5; mage.y = 4; mage.hp = 15; // F5
    const ev = useAbility(s, cleric, 'mend', { unit: mage });
    eq([mage.hp, ev[0].dmg], [18, 3], 'Mend D6 -> Mage F5 restores 15 -> 18 (actual 3)');
    eq(abilityReadyRound(cleric, 'mend'), 4, 'round 1 Mend is ready round 4');
    const s2 = createGame('first-light', SEED);
    const c2 = hero(s2, 'cleric');
    const evLight = useAbility(s2, c2, 'mend', { unit: { kind: 'lighthouse', id: 'lighthouse', role: 'objective', x: 1, y: 4, hp: 40, maxHp: 40, alive: true } });
    eq(evLight[0].type, 'error', 'Mend cannot target the light');
    s2.turn = 2;
    hero(s2, 'mage').hp = 10;
    useAbility(s2, c2, 'mend', { unit: hero(s2, 'mage') });
    eq(abilityReadyRound(c2, 'mend'), 5, 'round 2 Mend returns on round 5');
    const s3 = createGame('first-light', SEED);
    useAbility(s3, hero(s3, 'knight'), 'bulwark', {});
    eq(abilityReadyRound(hero(s3, 'knight'), 'bulwark'), 5, 'round 1 Bulwark (CD3) ready round 5');
  }
}

// ---------- Silent Watch (spec 7.3) ----------
console.log('Silent Watch');
{
  const s = createGame('first-light', SEED);
  const rows = [];
  for (let round = 1; round <= 3; round++) {
    endPlayerPhase(s);
    let step;
    while ((step = runEnemyStep(s)) !== null) {
      const intent = step.find((e) => e.type === 'intent');
      if (!intent) continue;
      const e = unitById(s, intent.unitId);
      const hit = step.find((ev) => ev.type === 'hit' || ev.type === 'miss' || ev.type === 'light-hit');
      const dmgEv = step.find((ev) => ev.type === 'damage' || ev.type === 'lighthouse-hit');
      rows.push({
        round, id: e.spawnId,
        landing: cellName(e.x, e.y),
        target: hit ? (hit.type === 'light-hit' ? 'Light' : unitById(s, hit.defId).kind) : null,
        hitChance: hit ? (hit.type === 'light-hit' ? 'Certain' : hit.hitChance) : null,
        dmg: hit ? hit.dmg : null,
        roll: hit && hit.roll !== undefined ? hit.roll : null,
        hpAfter: dmgEv ? dmgEv.hp : null,
      });
    }
  }
  const expected = [
    [1, 1, 'E5', 'mage', 90, 6, 58, 12],
    [1, 2, 'F6', 'mage', 100, 7, 15, 5],
    [1, 3, 'C6', 'cleric', 90, 4, 38, 18],
    [2, 1, 'E5', 'mage', 90, 6, 2, 0],
    [2, 2, 'F6', 'cleric', 100, 10, 48, 8],
    [2, 3, 'C5', 'Light', 'Certain', 8, null, 32],
    [3, 1, 'C3', 'archer', 100, 9, 72, 11],
    [3, 2, 'F6', 'cleric', 100, 7, 99, 1],
    [3, 3, 'C5', 'Light', 'Certain', 8, null, 24],
    [3, 4, 'G3', 'knight', 90, 6, 63, 24],
    [3, 5, 'F5', 'cleric', 90, 5, 17, 0],
    [3, 6, 'F4', 'knight', 90, 4, 86, 20],
  ];
  eq(rows.map((r) => [r.round, r.id, r.landing, r.target, r.hitChance, r.dmg, r.roll, r.hpAfter]), expected, 'all 12 Silent Watch rows exact');
  const cp = checkpoint(s);
  eq([cp.heroHp, cp.light, enemiesAlive(s).length, cp.kills, cp.draws, cp.stream],
    [[20, 11, 0, 0], 24, 6, 0, 10, 1834474900], 'Silent Watch end state: HP 20/11/0/0, light 24, 6 foes, 10 draws, state 1834474900');
}

// ---------- showcase replay (spec 8) ----------
console.log('Showcase replay (policy G)');
function runShowcase(noise = false) {
  const s = createGame('first-light', SEED);
  const rows = [];
  const rolls = [];
  const checkpoints = {};
  const collect = (events) => { for (const e of events) if (e.type === 'hit' || e.type === 'miss') rolls.push(e.roll); };
  const exec = (st, heroUnit, actions) => {
    const from = cellName(heroUnit.x, heroUnit.y);
    const events = applyBotActions(st, heroUnit, actions);
    collect(events);
    rows.push({ round: st.turn, actor: heroUnit.kind, from, landing: cellName(heroUnit.x, heroUnit.y), actions: actions.map((a) => a.do + (a.ability ? ':' + a.ability : '') + (a.targetId ? ':' + a.targetId : '') + (a.x !== undefined ? ':' + cellName(a.x, a.y) : '')), events });
    return events;
  };
  let guard = 0;
  while (s.phase === 'player' && guard++ < 20) {
    const round = s.turn;
    policyPhase(s, {}, exec);
    if (noise) {
      // Preview noise: ghosts, intents, forecasts — must not move the stream.
      computeIntents(s, { unitId: 'archer', x: 3, y: 3 });
      computeIntents(s);
      moveTilesFor(s, hero(s, 'mage'));
      previewAttack(s, hero(s, 'archer'), enemy(s, 1) || hero(s, 'knight'));
    }
    if (s.phase === 'player') {
      endPlayerPhase(s);
      let step;
      while ((step = runEnemyStep(s)) !== null) {
        collect(step);
        const intent = step.find((e) => e.type === 'intent');
        if (intent) {
          const e = unitById(s, intent.unitId);
          rows.push({ round, actor: 'e' + e.spawnId, landing: cellName(e.x, e.y), events: step });
        }
      }
    }
    checkpoints[round] = checkpoint(s);
  }
  return { s, rows, rolls, checkpoints };
}
{
  const { s, rows, rolls, checkpoints } = runShowcase();
  const playerRows = rows.filter((r) => !r.actor.startsWith('e')).map((r) => [r.round, r.actor, r.from, r.landing, r.actions.join('+')]);
  eq(playerRows, [
    [1, 'knight', 'F3', 'G4', 'move:G4+ability:shove:e2'],
    [1, 'archer', 'C4', 'D4', 'move:D4+attack:e1'],
    [1, 'mage', 'D5', 'F6', 'move:F6+attack:e1'],
    [1, 'cleric', 'D6', 'E6', 'move:E6+attack:e3'],
    [2, 'knight', 'G4', 'D5', 'move:D5+attack:e3'],
    [2, 'archer', 'D4', 'D4', 'wait'],
    [2, 'mage', 'F6', 'F6', 'wait'],
    [2, 'cleric', 'E6', 'E6', 'wait'],
    [3, 'mage', 'F6', 'F5', 'move:F5+ability:nova:H4'],
    [3, 'knight', 'D5', 'D5', 'wait'],
    [3, 'archer', 'D4', 'G3', 'move:G3+attack:e5'],
    [3, 'cleric', 'E6', 'E6', 'wait'],
    [4, 'knight', 'D5', 'F3', 'move:F3+attack:e4'],
    [4, 'archer', 'G3', 'I5', 'move:I5+attack:e6'],
  ], 'showcase player activations exact (15-row replay)');
  const enemyRows = rows.filter((r) => r.actor.startsWith('e')).map((r) => {
    const hit = r.events.find((e) => e.type === 'hit' || e.type === 'miss' || e.type === 'light-hit');
    return [r.round, r.actor, r.landing, hit ? (hit.type === 'light-hit' ? 'light:' + hit.dmg : hit.defId + ':' + hit.hitChance + '/' + hit.dmg + '/' + hit.roll + (hit.type === 'miss' ? '/' + hit.reason : '')) : 'wait'];
  });
  eq(enemyRows, [
    [1, 'e3', 'C5', 'light:8'],
    [3, 'e4', 'F4', 'mage:90/6/72'],
    [3, 'e6', 'G5', 'mage:90/4/99/EVASION'],
  ], 'showcase enemy activations exact');
  const hitRows = rows.flatMap((r) => r.events.filter((e) => e.type === 'hit').map((e) => [e.defId, e.hitChance, e.dmg, e.roll]));
  eq(hitRows, [
    ['e1', 90, 9, 58], ['e1', 100, 8, 15], ['e3', 90, 4, 38], ['e3', 90, 8, 2],
    ['e5', 90, 7, 48], ['mage', 90, 6, 72], ['e4', 100, 11, 63], ['e6', 100, 10, 17],
  ], 'showcase hit rows: chance/damage/roll exact');
  eq(rolls, [58, 15, 38, 2, 48, 72, 99, 63, 17], 'nine rolls in order');
  const cp = (r) => { const c = checkpoints[r]; return [c.kills, c.light, c.heroHp, c.draws, c.stream]; };
  eq(cp(1), [2, 32, [30, 20, 18, 22], 3, 809444989], 'end round 1 checkpoint');
  eq(cp(2), [3, 32, [30, 20, 18, 22], 4, 33026378], 'end round 2 checkpoint');
  eq(cp(3), [4, 32, [30, 20, 12, 22], 7, 2125203412], 'end round 3 checkpoint');
  eq(cp(4), [6, 32, [30, 20, 12, 22], 9, 362473856], 'clear round 4 checkpoint');
  eq([cellName(hero(s, 'knight').x, hero(s, 'knight').y), cellName(hero(s, 'archer').x, hero(s, 'archer').y),
      cellName(hero(s, 'mage').x, hero(s, 'mage').y), cellName(hero(s, 'cleric').x, hero(s, 'cleric').y)],
    ['F3', 'I5', 'F5', 'E6'], 'final board Knight F3 Archer I5 Mage F5 Cleric E6');
  eq([s.phase, s.result.ending, s.result.score, s.result.grade, s.result.parts],
    ['won', 'CLEAR', 1195, 'S', { kills: 600, light: 320, heroes: 200, rounds: 75 }], 'final score 1195 · S with 600+320+200+75');
  eq([s.result.turns, s.result.waves, s.result.heroesStanding], [4, 2, 4], 'round 4/7, waves 2/2, heroes 4/4');
  ok(!hero(s, 'mage').acted && !hero(s, 'cleric').acted, 'victory lands immediately on the Archer hit (Mage/Cleric unused)');

  // Nova row detail: HPs 9/5/7 after the cast.
  const novaRow = rows.find((r) => r.actions && r.actions.some((a) => a.includes('nova')));
  const novaHp = novaRow.events.filter((e) => e.type === 'damage').map((e) => [e.unitId, e.hp]);
  eq(novaHp, [['e4', 9], ['e5', 5], ['e6', 7]], 'Nova leaves #04/#05/#06 at 9/5/7');

  // Replay integrity: twice + once with preview noise.
  const again = runShowcase();
  eq(stateChecksum(again.s), stateChecksum(s), 'showcase replay twice: identical checksum');
  const noisy = runShowcase(true);
  eq([stateChecksum(noisy.s), noisy.rolls], [stateChecksum(s), rolls], 'preview noise leaves checkpoints identical');
}

// ---------- intent refresh ----------
console.log('Intent refresh');
{
  const s = createGame('first-light', SEED);
  moveUnit(s, hero(s, 'knight'), 6, 3);
  useAbility(s, hero(s, 'knight'), 'shove', { unit: enemy(s, 2) });
  const plan1 = planEnemy(s, enemy(s, 1));
  eq([cellName(plan1.moveTo.x, plan1.moveTo.y), plan1.attack.id, plan1.pv.hit, plan1.pv.dmg],
    ['D4', 'mage', 100, 8], 'after Shove, #01 wants D4 for 8 @ 100% on the Mage');
  const ghosted = computeIntents(s, { unitId: 'archer', x: 3, y: 3 });
  const plan2 = ghosted.intents.get('e1');
  eq([cellName(plan2.moveTo.x, plan2.moveTo.y), plan2.attack.id, plan2.pv.hit, plan2.pv.dmg],
    ['E5', 'mage', 90, 6], 'previewing Archer on D4: #01 now wants E5 for 6 @ 90% on the Mage');
  eq([cellName(hero(s, 'archer').x, hero(s, 'archer').y), s.rng.draws], ['C4', 0], 'cancel restores the board; no roll spent');
  const plan3 = planEnemy(s, enemy(s, 1));
  eq([cellName(plan3.moveTo.x, plan3.moveTo.y), plan3.pv.dmg], ['D4', 8], 'original intent restored after cancel');
}

// ---------- balance sample (spec 9) ----------
console.log('Balance sample (32 seeds)');
function playGame(missionId, seed, cfg = {}) {
  const s = createGame(missionId, seed);
  let guard = 0;
  while (s.phase === 'player' && guard++ < 40) {
    policyPhase(s, { plus: !!cfg.plus, stationary: !!cfg.stationary, order: cfg.orderFn ? cfg.orderFn(s.turn) : cfg.order }, applyBotActions);
    if (s.phase === 'player') runEnemyPhaseInstant(s);
  }
  return s;
}
{
  const seeds = Array.from({ length: 32 }, (_, k) => SEED + 9973 * k);
  const wins = (missionId, cfg) => seeds.filter((sd) => playGame(missionId, sd, cfg).phase === 'won').length;
  eq([wins('first-light', {}), wins('first-light', { plus: true }), wins('first-light', { plus: true, stationary: true })],
    [32, 32, 0], 'Mission 1 victories: G 32, G+ 32, stationary 0');
  eq([wins('broken-span', {}), wins('broken-span', { plus: true }), wins('broken-span', { plus: true, stationary: true })],
    [21, 28, 1], 'Mission 2 victories: G 21, G+ 28, stationary 1');
  eq([wins('last-watch', {}), wins('last-watch', { plus: true }), wins('last-watch', { plus: true, stationary: true })],
    [1, 20, 0], 'Mission 3 victories: G 1, G+ 20, stationary 0');
  // All 20 default G+ Mission 3 wins are holds; all 4 G+ Mission 2 losses are timeouts.
  const m3 = seeds.map((sd) => playGame('last-watch', sd, { plus: true }));
  ok(m3.filter((g) => g.phase === 'won').every((g) => g.result.ending === 'HELD'), 'all G+ Mission 3 sample wins are HELD');
  const m2 = seeds.map((sd) => playGame('broken-span', sd, { plus: true }));
  ok(m2.filter((g) => g.phase === 'lost').every((g) => g.result.turns === 10 && g.lighthouse.hp > 0 && heroesAlive(g).length > 0), 'all G+ Mission 2 sample losses are round-10 timeouts');
  // Original Brute (34/10) comparison.
  ENEMIES.brute.hp = 34; ENEMIES.brute.dmg = 10; ENEMIES.brute.lightDmg = 10;
  const bruteM2 = wins('broken-span', { plus: true });
  const bruteM3 = wins('last-watch', { plus: true });
  ENEMIES.brute.hp = 30; ENEMIES.brute.dmg = 9; ENEMIES.brute.lightDmg = 9;
  eq([bruteM2, bruteM3], [15, 16], 'G+ with original Brute 34/10: M2 15, M3 16');
}

// ---------- Mission 3 endings (spec 9) ----------
console.log('Mission 3 endings and Mission 2 S');
{
  const summary = (g) => [g.result.ending, g.result.turns, g.result.kills, g.result.lighthouseHp, g.result.heroesStanding, g.result.score, g.result.grade];
  eq(summary(playGame('broken-span', SEED, { plus: true })), ['CLEAR', 8, 9, 40, 3, 1500, 'S'], 'M2 G+ Clear R8 · 1500 S');
  eq(summary(playGame('last-watch', SEED, { plus: true })), ['HELD', 10, 11, 24, 2, 1440, 'B'], 'M3 G+ Held R10 · 1440 B');
  const variant = ['mage', 'archer', 'knight', 'cleric'];
  eq(summary(playGame('last-watch', SEED, { plus: true, order: variant })), ['CLEAR', 9, 12, 32, 3, 1695, 'A'], 'M3 G+ Mage-first throughout: Clear R9 · 1695 A');
  eq(summary(playGame('last-watch', SEED, { plus: true, orderFn: (r) => (r <= 6 ? undefined : variant) })), ['CLEAR', 10, 12, 40, 2, 1700, 'S'], 'M3 G+ normal to R6 then Mage-first: Clear R10 · 1700 S');
}

// ---------- skirmish, score, spawns, caps ----------
console.log('Skirmish / score / spawns / caps');
{
  const s9 = createGame('skirmish', 9);
  eq(cellName(s9.grid.lighthouse.x, s9.grid.lighthouse.y), 'B4', 'skirmish seed 9: light at B4');
  eq([1, 2, 3].map((id) => cellName(enemy(s9, id).x, enemy(s9, id).y)), ['H5', 'G6', 'G2'], 'skirmish seed 9: #01 H5, #02 G6, #03 G2');
  eq(s9.rng.state, 9, 'skirmish combat stream starts at the full seed');
  const s16 = createGame('skirmish', 16);
  eq([1, 2, 3].map((id) => cellName(enemy(s16, id).x, enemy(s16, id).y)), ['G3', 'H4', 'G7'], 'skirmish seed 16 (layout 0) matches Mission 2 spawns');
  eq(scoreFor(6, 32, 4, 4, 7), 1195, 'score formula: 600+320+200+75 = 1195');
  eq([gradeFor(1175, MISSIONS[0].grades), gradeFor(1170, MISSIONS[0].grades)], ['S', 'A'], 'Mission 1 grade boundary 1175 S / 1170 A');

  // Blocked spawn: H3 occupied at Mission 2 wave 2 -> #05 at H2.
  const s = createGame('broken-span', SEED);
  enemy(s, 1).x = 7; enemy(s, 1).y = 2; // #01 stands on H3
  s.turn = 3; s.phase = 'enemy'; s.enemyQueue = [];
  runEnemyStep(s);
  eq(s.turn, 4, 'round advanced to 4');
  eq(cellName(enemy(s, 5).x, enemy(s, 5).y), 'H2', 'blocked #05 spawn resolves to H2');
  eq(enemy(s, 4).kind, 'brute', '#04 is the Brute');

  // Timeout defeat (M1) and HELD win (M3) at the cap.
  const t1 = createGame('first-light', SEED);
  t1.turn = 7; t1.phase = 'enemy'; t1.enemyQueue = [];
  runEnemyStep(t1);
  eq([t1.phase, t1.result.score, t1.result.grade], ['lost', 0, null], 'M1 timeout with enemies remaining: defeat, score 0, no grade');
  const t3 = createGame('last-watch', SEED);
  t3.turn = 10; t3.phase = 'enemy'; t3.enemyQueue = [];
  runEnemyStep(t3);
  eq([t3.phase, t3.result.ending, t3.result.enemiesRemaining > 0], ['won', 'HELD', true], 'M3 holding through round 10 wins HELD with foes alive');
  // Last-hit light destruction on round 10 loses.
  const t4 = createGame('last-watch', SEED);
  t4.turn = 10; t4.lighthouse.hp = 8;
  const torch = enemy(t4, 3);
  torch.x = 2; torch.y = 4; // C5 next to the light
  t4.phase = 'enemy'; t4.enemyQueue = [torch.id];
  runEnemyStep(t4);
  eq([t4.phase, t4.lighthouse.hp], ['lost', 0], 'light destroyed on round 10 loses (no HELD)');
  // No heroes standing: immediate defeat, later enemies never act.
  const t5 = createGame('first-light', SEED);
  for (const k of ['archer', 'mage', 'cleric']) { hero(t5, k).alive = false; hero(t5, k).hp = 0; }
  hero(t5, 'knight').hp = 1;
  endPlayerPhase(t5);
  runEnemyStep(t5);
  eq([t5.phase, t5.rng.draws], ['lost', 1], 'last hero falls: immediate defeat after one draw');
}

console.log(failures ? '\n' + failures + ' FAILURES' : '\nALL ORACLE TESTS PASS');
process.exit(failures ? 1 : 0);
