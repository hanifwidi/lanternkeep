// combat.js — attack previews and resolution. ONE function
// computes the numbers (previewAttack); targeting, damage,
// display and the enemy AI all read it, so the forecast can never
// lie. Damage never varies: base + modifiers. Only the hit roll
// is random, drawn from the Park–Miller stream exactly once per
// confirmed unit-vs-unit basic or Volley shot. Light strikes deal
// fixed listed damage with no modifiers and no draw.

import { hasCover, isFlanked, isHigh, isWater, inBounds, terrainAt, bandCheck, manhattan } from './grid.js';
import { COMBAT, defOf } from './units.js';

export function alliesOf(state, unit) {
  return state.units.filter((u) => u.alive && u.role === unit.role && u.id !== unit.id);
}

const clampHit = (h) => Math.max(5, Math.min(100, h));

// Full attack math for attacker -> defender. `atk` may be a ghost
// ({...unit, x, y}) previewing from a landing square; allies are
// read from the board (the attacker's origin is vacated because
// the attacker is excluded from its own ally list). `def` may be
// the lighthouse pseudo-unit. opts.baseDmg overrides the weapon
// damage (Volley). Returns legality, clamped hit, final damage,
// the modifier rows the UI prints, and the components the miss
// attribution needs.
export function previewAttack(state, atk, def, opts = {}) {
  const aDef = defOf(atk.kind);
  const band = bandCheck(state.grid, aDef, atk.x, atk.y, def.x, def.y);
  if (def.kind === 'lighthouse') {
    return {
      legal: band.legal, reason: band.reason, dist: band.dist,
      certain: true, hit: 100, dmg: aDef.lightDmg, baseDmg: aDef.lightDmg,
      mods: [], cover: false, extended: false, flank: false, high: false,
      hitNoCover: 100, hitNoExtended: 100, weapon: aDef.weapon,
    };
  }
  const baseDmg = opts.baseDmg !== undefined ? opts.baseDmg : aDef.dmg;
  const mods = [];
  let hit = COMBAT.baseHit, dmg = baseDmg;
  const extended = band.extended;
  if (extended) {
    hit += COMBAT.extendedHit; dmg += COMBAT.extendedDmg;
    mods.push({ label: 'EXTENDED RANGE', hit: COMBAT.extendedHit, dmg: COMBAT.extendedDmg });
  }
  const high = isHigh(state.grid, atk.x, atk.y);
  if (high) {
    hit += COMBAT.highHit; dmg += COMBAT.highDmg;
    mods.push({ label: 'HIGH GROUND', hit: COMBAT.highHit, dmg: COMBAT.highDmg });
  }
  const cover = hasCover(state.grid, atk.x, atk.y, def.x, def.y);
  if (cover) {
    hit += COMBAT.coverHit; dmg += COMBAT.coverDmg;
    mods.push({ label: 'CRATE COVER', hit: COMBAT.coverHit, dmg: COMBAT.coverDmg });
  }
  const flank = isFlanked(atk.x, atk.y, def.x, def.y, alliesOf(state, atk));
  if (flank) {
    hit += COMBAT.flankHit; dmg += COMBAT.flankDmg;
    mods.push({ label: 'FLANK', hit: COMBAT.flankHit, dmg: COMBAT.flankDmg });
  }
  if (def.bulwark) {
    dmg += COMBAT.bulwarkDmg;
    mods.push({ label: 'BULWARK', hit: 0, dmg: COMBAT.bulwarkDmg });
  }
  return {
    legal: band.legal, reason: band.reason, dist: band.dist,
    certain: false, hit: clampHit(hit), dmg: Math.max(1, dmg), baseDmg,
    mods, cover, extended, flank, high,
    hitNoCover: clampHit(hit - (cover ? COMBAT.coverHit : 0)),
    hitNoExtended: clampHit(hit - (extended ? COMBAT.extendedHit : 0)),
    weapon: aDef.weapon,
  };
}

// Why a shot missed: cover only if removing just the crate
// penalty would have hit; else extended range the same way;
// else evasion. Cover wins ties.
export function missReason(pv, roll) {
  if (pv.cover && roll <= pv.hitNoCover) return 'CRATE COVER';
  if (pv.extended && roll <= pv.hitNoExtended) return 'EXTENDED RANGE';
  return 'EVASION';
}

// One-line preview string, e.g. "7 base · HIGH GROUND +2 dmg
// +10% hit · CRATE COVER -3 dmg -25% hit · FLANK +3 dmg +15% hit
// → 9 dmg · 90% hit".
export function previewText(pv) {
  if (pv.certain) return pv.dmg + ' fixed damage · certain';
  const parts = [pv.baseDmg + ' base'];
  for (const m of pv.mods) {
    const bits = [];
    if (m.dmg) bits.push((m.dmg > 0 ? '+' : '') + m.dmg + ' dmg');
    if (m.hit) bits.push((m.hit > 0 ? '+' : '') + m.hit + '% hit');
    parts.push(m.label + ' ' + bits.join(' '));
  }
  return parts.join(' · ') + ' → ' + pv.dmg + ' dmg · ' + pv.hit + '% hit';
}

function applyDamage(state, def, dmg, events, source) {
  if (def.kind === 'lighthouse') {
    const actual = Math.min(dmg, state.lighthouse.hp);
    state.lighthouse.hp -= actual;
    events.push({ type: 'lighthouse-hit', dmg, actual, hp: state.lighthouse.hp, x: def.x, y: def.y });
    return actual;
  }
  const actual = Math.min(dmg, def.hp);
  def.hp -= actual;
  events.push({ type: 'damage', unitId: def.id, dmg, actual, hp: def.hp, x: def.x, y: def.y, source });
  if (def.hp <= 0 && def.alive) {
    def.alive = false;
    events.push({ type: 'death', unitId: def.id, name: defOf(def.kind).name, x: def.x, y: def.y });
    if (def.role === 'enemy') state.kills++;
  }
  return actual;
}

const nameOf = (u) => (u.kind === 'lighthouse' ? 'Lighthouse' : defOf(u.kind).name);

// Resolve one basic attack. Unit targets draw exactly one roll;
// the light takes fixed damage with no draw. Returns events.
export function resolveAttack(state, atk, def) {
  const pv = previewAttack(state, atk, def);
  const events = [];
  if (pv.certain) {
    events.push({
      type: 'light-hit', atkId: atk.id, defId: 'lighthouse', dmg: pv.dmg,
      text: 'LIGHT HIT ' + pv.dmg + ' · ' + nameOf(atk) + ' → Lighthouse',
      x: def.x, y: def.y,
    });
    applyDamage(state, def, pv.dmg, events, 'light');
    return events;
  }
  const roll = state.rng.roll();
  const hpBefore = def.hp;
  if (roll <= pv.hit) {
    events.push({
      type: 'hit', atkId: atk.id, defId: def.id, dmg: pv.dmg, roll, hitChance: pv.hit,
      text: 'HIT ' + pv.dmg + ' · roll ' + roll + ' vs ' + pv.hit + '% · ' + nameOf(atk) + ' → ' + nameOf(def),
      x: def.x, y: def.y,
    });
    applyDamage(state, def, pv.dmg, events, 'attack');
    const dmgEvent = events.find((e) => e.type === 'damage');
    if (dmgEvent) { dmgEvent.hpBefore = hpBefore; dmgEvent.roll = roll; dmgEvent.hitChance = pv.hit; }
  } else {
    const reason = missReason(pv, roll);
    events.push({
      type: 'miss', atkId: atk.id, defId: def.id, dmg: pv.dmg, roll, hitChance: pv.hit, reason,
      text: 'MISS · ' + reason + ' · roll ' + roll + ' vs ' + pv.hit + '% · ' + nameOf(atk) + ' → ' + nameOf(def),
      x: def.x, y: def.y,
    });
  }
  return events;
}

// Shove geometry: the cell immediately beyond the target on the
// Knight->target line decides everything. Free stone/raised/sand:
// push + 3 damage, no stun. Water: drown (actual HP lost shown).
// Crate, light, other unit or off-board: stay + 3 damage + stun
// (skips its next activation). Brute: ANCHORED, illegal.
export function shoveOutcome(state, atk, def) {
  if (defOf(def.kind).anchored) return { kind: 'anchored', x: def.x, y: def.y, tx: def.x, ty: def.y, dmg: 0, hpAfter: def.hp };
  const tx = def.x + Math.sign(def.x - atk.x), ty = def.y + Math.sign(def.y - atk.y);
  if (inBounds(tx, ty) && isWater(state.grid, tx, ty)) {
    return { kind: 'drown', x: tx, y: ty, tx, ty, dmg: def.hp, hpAfter: 0 };
  }
  const blocked = !inBounds(tx, ty) || !terrainAt(state.grid, tx, ty).passable ||
    state.units.some((u) => u.alive && u.x === tx && u.y === ty);
  if (blocked) {
    return { kind: 'stun', x: def.x, y: def.y, tx, ty, dmg: COMBAT.shoveDmg, hpAfter: Math.max(0, def.hp - COMBAT.shoveDmg) };
  }
  return { kind: 'push', x: tx, y: ty, tx, ty, dmg: COMBAT.shoveDmg, hpAfter: Math.max(0, def.hp - COMBAT.shoveDmg) };
}

export function resolveShove(state, atk, def) {
  const out = shoveOutcome(state, atk, def);
  const events = [];
  const dName = nameOf(def);
  if (out.kind === 'anchored') {
    events.push({ type: 'error', text: 'ANCHORED — ' + dName + ' cannot be shoved.', x: def.x, y: def.y });
    return events;
  }
  if (out.kind === 'drown') {
    const lost = def.hp;
    def.x = out.x; def.y = out.y;
    events.push({ type: 'drown', unitId: def.id, dmg: lost, actual: lost, hpBefore: lost, hp: 0, text: 'SHOVE · DROWN — ' + dName + ' loses ' + lost + ' HP in the deep!', x: out.x, y: out.y });
    def.hp = 0; def.alive = false;
    state.kills++;
    events.push({ type: 'death', unitId: def.id, name: dName, x: out.x, y: out.y });
    return events;
  }
  if (out.kind === 'push') {
    def.x = out.x; def.y = out.y;
    events.push({ type: 'shove', unitId: def.id, text: 'SHOVE — ' + dName + ' pushed back, ' + COMBAT.shoveDmg + ' damage.', x: out.x, y: out.y });
  } else {
    events.push({ type: 'stun', unitId: def.id, text: 'SHOVE · STUN — ' + dName + ' slams into the blocker, ' + COMBAT.shoveDmg + ' damage, skips its next activation.', x: def.x, y: def.y });
  }
  const hpBefore = def.hp;
  applyDamage(state, def, COMBAT.shoveDmg, events, 'shove');
  const dmgEvent = events.find((e) => e.type === 'damage');
  if (dmgEvent) dmgEvent.hpBefore = hpBefore;
  if (out.kind === 'stun' && def.alive) def.stunned = true;
  return events;
}

// Ember Nova: exactly 5 to every enemy in the clipped 3x3 around
// (cx,cy), simultaneously. Allies and the light are safe.
export function novaTargets(state, cx, cy) {
  return state.units.filter((u) => u.alive && u.role === 'enemy' &&
    Math.abs(u.x - cx) <= 1 && Math.abs(u.y - cy) <= 1)
    .sort((a, b) => a.spawnId - b.spawnId);
}

export function resolveNova(state, mage, cx, cy) {
  const targets = novaTargets(state, cx, cy);
  const events = [{
    type: 'nova', x: cx, y: cy, hits: targets.length,
    text: 'EMBER NOVA — ' + targets.length + ' HIT · ' + (targets.length * COMBAT.novaDmg) + ' DMG',
  }];
  for (const t of targets) {
    const hpBefore = t.hp;
    applyDamage(state, t, COMBAT.novaDmg, events, 'nova');
    const dmgEvent = events[events.length - 1].type === 'death' ? events[events.length - 2] : events[events.length - 1];
    if (dmgEvent && dmgEvent.type === 'damage') dmgEvent.hpBefore = hpBefore;
  }
  return events;
}

// Volley previews, computed from the same board for both targets,
// returned in ascending spawn ID regardless of click order.
export function volleyPreviews(state, archer, defA, defB) {
  return [defA, defB]
    .slice()
    .sort((a, b) => a.spawnId - b.spawnId)
    .map((def) => ({ def, pv: previewAttack(state, archer, def, { baseDmg: COMBAT.volleyDmg }) }));
}

export function resolveVolley(state, archer, defA, defB) {
  const shots = volleyPreviews(state, archer, defA, defB);
  const events = [{ type: 'volley', text: 'VOLLEY — two arrows loose!' }];
  for (const { def, pv } of shots) {
    if (!def.alive) continue;
    const roll = state.rng.roll();
    const hpBefore = def.hp;
    if (roll <= pv.hit) {
      events.push({ type: 'hit', atkId: archer.id, defId: def.id, dmg: pv.dmg, roll, hitChance: pv.hit, text: 'HIT ' + pv.dmg + ' · roll ' + roll + ' vs ' + pv.hit + '% · Archer → ' + nameOf(def), x: def.x, y: def.y });
      applyDamage(state, def, pv.dmg, events, 'volley');
      const dmgEvent = events.find((e) => e.type === 'damage' && e.unitId === def.id && e.hpBefore === undefined);
      if (dmgEvent) { dmgEvent.hpBefore = hpBefore; dmgEvent.roll = roll; dmgEvent.hitChance = pv.hit; }
    } else {
      const reason = missReason(pv, roll);
      events.push({ type: 'miss', atkId: archer.id, defId: def.id, dmg: pv.dmg, roll, hitChance: pv.hit, reason, text: 'MISS · ' + reason + ' · roll ' + roll + ' vs ' + pv.hit + '% · Archer → ' + nameOf(def), x: def.x, y: def.y });
    }
  }
  return events;
}

export function resolveMend(state, cleric, ally) {
  const healed = Math.min(COMBAT.mendHeal, ally.maxHp - ally.hp);
  const hpBefore = ally.hp;
  ally.hp += healed;
  return [{ type: 'heal', unitId: ally.id, dmg: healed, hpBefore, hp: ally.hp, text: 'MEND +' + healed + ' HP — Cleric → ' + nameOf(ally) + ' (' + ally.hp + '/' + ally.maxHp + ')', x: ally.x, y: ally.y }];
}

export { manhattan };
