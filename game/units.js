// units.js — every tuning number in LANTERNKEEP lives here: unit
// stats, weapon bands, skill cooldowns, the combat modifier table
// and the score formula. The oracle tests pin these values against
// the design spec; change a number and the tests must change too.

// Combat modifiers (percentage points; applied by combat.js and
// printed verbatim in the preview). Add all eligible modifiers,
// then clamp hit to 5..100 and damage to at least 1 after armor.
export const COMBAT = {
  baseHit: 90,
  extendedHit: -10,   // Archer basic/Volley at distance 4 from raised stone
  extendedDmg: -1,
  highHit: 10,        // attacker on raised stone (even if target is too)
  highDmg: 2,
  coverHit: -25,      // shot line enters a crate's open interior
  coverDmg: -3,
  flankHit: 15,       // ally immediately beyond the target on the axis
  flankDmg: 3,
  bulwarkDmg: -4,     // Knight armored by Bulwark this enemy phase
  shoveDmg: 3,        // fixed; drown instead on water
  novaDmg: 5,         // flat to every enemy in the 3x3, always hits
  volleyDmg: 5,       // per target, exactly two targets, normal rolls
  mendHeal: 8,
};

export const HEROES = {
  knight: {
    name: 'Knight', role: 'hero', hp: 30, move: 4,
    weapon: 'Broadsword', rMin: 1, rMax: 1, dmg: 8,
    color: '#e8b34b', dark: '#8a5a1d', shape: 'knight',
    blurb: 'Front line. Shoves raiders into the sea, holds ground with Bulwark.',
    abilities: [
      { id: 'shove', name: 'Shove', cd: 2, target: 'enemy-adjacent',
        desc: 'Push an adjacent enemy 1 tile for 3 damage. Into water: drowns. Into a blocker: stunned, skips its next activation. Brutes are ANCHORED. Ready 2 rounds after use.' },
      { id: 'bulwark', name: 'Bulwark', cd: 3, target: 'self',
        desc: 'Gain 4 armor for this enemy phase. Enemies within 2 are marked: if they can attack the Knight, they must (TAUNTED → KNIGHT).' },
    ],
  },
  archer: {
    name: 'Archer', role: 'hero', hp: 20, move: 4,
    weapon: 'Longbow', rMin: 2, rMax: 3, dmg: 7, archerBonus: true,
    color: '#7fd08a', dark: '#2e6b3a', shape: 'archer',
    blurb: 'Range 2-3; from high ground she reaches 4 at -10%/-1. Cannot shoot adjacent. Volley strikes two targets.',
    abilities: [
      { id: 'volley', name: 'Volley', cd: 2, target: 'two-enemies',
        desc: 'Shoot exactly two enemies in range for 5 base damage each. Separate rolls, resolved in spawn order.' },
    ],
  },
  mage: {
    name: 'Mage', role: 'hero', hp: 18, move: 3,
    weapon: 'Ember bolt', rMin: 1, rMax: 2, dmg: 6,
    color: '#c792ea', dark: '#5e3a8a', shape: 'mage',
    blurb: 'Short-range caster. Ember Nova burns a whole 3x3 patch.',
    abilities: [
      { id: 'nova', name: 'Ember Nova', cd: 3, target: 'tile-range3',
        desc: 'Center any cell within range 1-3: every enemy in its 3x3 takes exactly 5 damage. Always hits. Allies and the light are safe.' },
    ],
  },
  cleric: {
    name: 'Cleric', role: 'hero', hp: 22, move: 4,
    weapon: 'Lantern staff', rMin: 1, rMax: 1, dmg: 4,
    color: '#f2e3a0', dark: '#8a7a2e', shape: 'cleric',
    blurb: 'Keeps the line standing. Mend restores 8 HP at range 0-3, self included. Never repairs the light.',
    abilities: [
      { id: 'mend', name: 'Mend', cd: 2, target: 'ally-range3',
        desc: 'Restore 8 HP to one wounded hero within range 3 (self allowed). No revival, no light repair.' },
    ],
  },
};

export const ENEMIES = {
  raider: {
    name: 'Raider', role: 'enemy', hp: 14, move: 4,
    weapon: 'Axe', rMin: 1, rMax: 1, dmg: 6, lightDmg: 6,
    color: '#e06c5a', dark: '#7a2e22', shape: 'raider',
    blurb: 'Mobile melee. Deals 6 to the light.',
  },
  slinger: {
    name: 'Slinger', role: 'enemy', hp: 10, move: 4,
    weapon: 'Sling', rMin: 2, rMax: 3, dmg: 5, lightDmg: 5,
    color: '#d98a4b', dark: '#7a4a22', shape: 'slinger',
    blurb: 'Range 2-3, no adjacent shot. Deals 5 to the light.',
  },
  brute: {
    name: 'Brute', role: 'enemy', hp: 30, move: 3,
    weapon: 'Maul', rMin: 1, rMax: 1, dmg: 9, lightDmg: 9, anchored: true,
    color: '#b04a6e', dark: '#5e2238', shape: 'brute',
    blurb: 'Anchored: immune to Shove. Deals 9 to the light.',
  },
  torchbearer: {
    name: 'Torchbearer', role: 'enemy', hp: 12, move: 5,
    weapon: 'Torch', rMin: 1, rMax: 1, dmg: 4, lightDmg: 8,
    color: '#f08a3c', dark: '#8a4a1d', shape: 'torch',
    blurb: 'Fast. Prioritizes the light: 8 fixed damage to it.',
  },
};

export const LIGHTHOUSE_HP = 40;
export const HERO_ORDER = ['knight', 'archer', 'mage', 'cleric'];
// Fixed target order used by the enemy ranking tie-break.
export const TARGET_ORDER = { lighthouse: 0, knight: 1, archer: 2, mage: 3, cleric: 4 };

export function defOf(kind) {
  return HEROES[kind] || ENEMIES[kind];
}

export function abilityDef(kind, abilityId) {
  const def = defOf(kind);
  return (def.abilities || []).find((a) => a.id === abilityId) || null;
}

// Score on victory: 100/kill + 10/light HP + 50/hero standing +
// 25/unused round (cap - final round, floored at 0). Defeat = 0.
export function scoreParts(kills, lighthouseHp, heroesStanding, finalRound, cap) {
  return {
    kills: kills * 100,
    light: lighthouseHp * 10,
    heroes: heroesStanding * 50,
    rounds: Math.max(0, cap - finalRound) * 25,
  };
}
export function scoreFor(kills, lighthouseHp, heroesStanding, finalRound, cap) {
  const p = scoreParts(kills, lighthouseHp, heroesStanding, finalRound, cap);
  return p.kills + p.light + p.heroes + p.rounds;
}

export function gradeFor(score, thresholds) {
  if (score >= thresholds.S) return 'S';
  if (score >= thresholds.A) return 'A';
  if (score >= thresholds.B) return 'B';
  return 'C';
}
