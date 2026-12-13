// missions.js — the three campaign maps plus the seeded skirmish.
// Coordinates: columns A-J are x 0-9, rows 1-8 are y 0-7. Every
// mission starts from the common terrain, then applies its own
// additions; unlisted cells are ordinary stone. Waves list their
// enemies in exact spawn/activation order (#01, #02, ...).

// Common terrain: water = rows 1+8, A2 B2 F2 J2 A3 G6 A7 B7 J7;
// sand = C2 D2 G2 I2 C7 D7 F7 I7; crate H6; raised I3; light B5.
const COMMON = [
  '~~~~~~~~~~',
  '~~ss.~s.s~',
  '~.......^.',
  '..........',
  '.L........',
  '......~C..',
  '~~ss.s..s~',
  '~~~~~~~~~~',
];

function withCells(edits) {
  const rows = COMMON.map((r) => r.split(''));
  for (const [x, y, ch] of edits) rows[y][x] = ch;
  return rows.map((r) => r.join(''));
}

export const MISSIONS = [
  {
    id: 'first-light',
    name: 'Mission 1 · First Light',
    intro: 'Raiders come down the stone causeway at dusk. Learn the combos: shove, flank, high ground. Clear all 6 by round 7.',
    goal: 'Defeat all 6 enemies by round 7',
    cap: 7, holdWin: false,
    grades: { S: 1175, A: 1075, B: 950 },
    // Extra crate E4; extra raised D4, F6.
    rows: withCells([[4, 3, 'C'], [3, 3, '^'], [5, 5, '^']]),
    heroes: { knight: [5, 2], archer: [2, 3], mage: [3, 4], cleric: [3, 5] },
    waves: [
      { round: 1, units: [
        { kind: 'raider', x: 5, y: 3 },       // #01 F4
        { kind: 'slinger', x: 6, y: 4 },      // #02 G5
        { kind: 'torchbearer', x: 4, y: 6 },  // #03 E7
      ] },
      { round: 3, units: [
        { kind: 'raider', x: 7, y: 2 },       // #04 H3
        { kind: 'slinger', x: 8, y: 3 },      // #05 I4
        { kind: 'torchbearer', x: 7, y: 4 },  // #06 H5
      ] },
    ],
  },
  {
    id: 'broken-span',
    name: 'Mission 2 · Broken Span',
    intro: 'The causeway is cracked: water gaps split the road, a Brute anchors the east. Clear all 9 by round 10.',
    goal: 'Defeat all 9 enemies by round 10',
    cap: 10, holdWin: false,
    grades: { S: 1475, A: 1375, B: 1200 },
    // Extra water E5 F5 F4; extra crate D3; extra raised D4, G3.
    rows: withCells([[4, 4, '~'], [5, 4, '~'], [5, 3, '~'], [3, 2, 'C'], [3, 3, '^'], [6, 2, '^']]),
    heroes: { knight: [3, 3], archer: [2, 4], mage: [2, 2], cleric: [3, 5] },
    waves: [
      { round: 1, units: [
        { kind: 'raider', x: 6, y: 2 },       // #01 G3
        { kind: 'slinger', x: 7, y: 3 },      // #02 H4
        { kind: 'torchbearer', x: 6, y: 6 },  // #03 G7
      ] },
      { round: 4, units: [
        { kind: 'brute', x: 7, y: 3 },        // #04 H4
        { kind: 'raider', x: 7, y: 2 },       // #05 H3
        { kind: 'torchbearer', x: 2, y: 6 },  // #06 C7
      ] },
      { round: 7, units: [
        { kind: 'slinger', x: 9, y: 3 },      // #07 J4
        { kind: 'raider', x: 8, y: 4 },       // #08 I5
        { kind: 'torchbearer', x: 4, y: 1 },  // #09 E2
      ] },
    ],
  },
  {
    id: 'last-watch',
    name: 'Mission 3 · Last Watch',
    intro: 'The last night assault: twelve raiders in three waves. Clear them all, or hold the light through round 10.',
    goal: 'Defeat all 12 enemies, or hold through round 10',
    cap: 10, holdWin: true,
    grades: { S: 1700, A: 1550, B: 1350 },
    // Extra sand D3 E6; extra crate E4; extra raised G3, F6.
    rows: withCells([[3, 2, 's'], [4, 5, 's'], [4, 3, 'C'], [6, 2, '^'], [5, 5, '^']]),
    heroes: { knight: [3, 3], archer: [2, 4], mage: [2, 2], cleric: [3, 5] },
    waves: [
      { round: 1, units: [
        { kind: 'raider', x: 5, y: 3 },       // #01 F4
        { kind: 'slinger', x: 7, y: 2 },      // #02 H3
        { kind: 'torchbearer', x: 6, y: 4 },  // #03 G5
        { kind: 'raider', x: 5, y: 6 },       // #04 F7
      ] },
      { round: 4, units: [
        { kind: 'brute', x: 7, y: 3 },        // #05 H4
        { kind: 'slinger', x: 8, y: 2 },      // #06 I3
        { kind: 'torchbearer', x: 2, y: 6 },  // #07 C7
        { kind: 'raider', x: 7, y: 6 },       // #08 H7
      ] },
      { round: 7, units: [
        { kind: 'brute', x: 7, y: 4 },        // #09 H5
        { kind: 'torchbearer', x: 6, y: 1 },  // #10 G2
        { kind: 'torchbearer', x: 4, y: 6 },  // #11 E7
        { kind: 'slinger', x: 9, y: 3 },      // #12 J4
      ] },
    ],
  },
];

export function missionById(id) {
  return MISSIONS.find((m) => m.id === id) || MISSIONS[0];
}

// Seeded skirmish: Mission 2's terrain, roster, timing, cap and
// grades. Layout = seed mod 16: bits 1, 2, 4 swap the first two
// spawn locations within waves 1, 2, 3; bit 8 mirrors every cell
// vertically (row r -> 9 - r), heroes, terrain, light and waves.
// The full original seed drives combat. Example: seed 9 swaps the
// wave-1 pair and reflects — light B4, #01 H5, #02 G6, #03 G2.
export function skirmishMission(seed) {
  const base = MISSIONS[1];
  const layout = seed % 16;
  let waves = base.waves.map((w, wi) => {
    const units = w.units.map((u) => ({ ...u }));
    if (layout & (1 << wi)) {
      const a = units[0], b = units[1];
      [a.x, b.x] = [b.x, a.x];
      [a.y, b.y] = [b.y, a.y];
    }
    return { round: w.round, units };
  });
  let rows = base.rows;
  let heroes = { ...base.heroes };
  if (layout & 8) {
    rows = [...base.rows].reverse();
    heroes = {};
    for (const k of Object.keys(base.heroes)) {
      const [x, y] = base.heroes[k];
      heroes[k] = [x, 7 - y];
    }
    waves = waves.map((w) => ({
      round: w.round,
      units: w.units.map((u) => ({ ...u, y: 7 - u.y })),
    }));
  }
  return {
    ...base,
    id: 'skirmish',
    name: 'Skirmish · Seeded Span',
    intro: 'Mission 2 reflected and reshuffled by your seed. Same seed, same battle.',
    goal: 'Defeat all 9 enemies by round 10',
    rows, heroes, waves,
  };
}
