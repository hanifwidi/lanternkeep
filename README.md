# lanternkeep

[![make.fun · best-turn-based-tactics-game-20261213-1600](https://make.fun/badge/best-turn-based-tactics-game-20261213-1600.svg)](https://make.fun/c/best-turn-based-tactics-game-20261213-1600)
[![rank](https://make.fun/badge/best-turn-based-tactics-game-20261213-1600/hanifwidi/lanternkeep/rank.svg)](https://make.fun/c/best-turn-based-tactics-game-20261213-1600/leaderboard)
[![reward](https://make.fun/badge/best-turn-based-tactics-game-20261213-1600/hanifwidi/lanternkeep/reward.svg)](https://make.fun/c/best-turn-based-tactics-game-20261213-1600)

**LANTERNKEEP — Hold the causeway. Keep the light.**

A turn-based tactics game on a 10×8 stone causeway at dusk. Four keepers — Knight, Archer, Mage, Cleric — defend a lighthouse at B5 (40 HP) against scheduled raider waves from the east. Three missions (First Light, Broken Span, Last Watch) plus a seeded skirmish. Every match ends: clear every wave by the round cap, hold through round 10 on Last Watch, or watch the light go out.

## Why positioning wins

- **Stay-vs-move forecasts before you commit.** Hover a destination and the rail shows the shot from there *and* from where you stand, side by side: `STAY C4 · 80% · 7` against `HIGH D4 · 90% · 9`, with height, crate cover and flank as aligned modifier rows. One shared calculation drives targeting, damage and display, so the forecast never lies. Damage never varies; only the hit roll does.
- **High ground** — attacking from raised stone: +10% hit, +2 damage (even if the target is raised too). Only the Archer gains range there: distance 4 becomes legal at −10%/−1 (the extended band). Inside minimum range reads TOO CLOSE, beyond maximum OUT OF RANGE.
- **Crate cover** — a shot whose center-to-center line enters a crate's open interior: −25% hit, −3 damage. A corner touch is clear. Misses explain themselves: `MISS · CRATE COVER`, `MISS · EXTENDED RANGE` or `MISS · EVASION`, with roll and final chance shown.
- **Flanking** — attacker and target share a row or column with a living ally immediately beyond the target: +15% hit, +3 damage. The light never flanks.
- **Shove** (Knight, CD 2) — push an adjacent enemy 1 tile for 3 fixed damage. Free landing: it moves. Water: it drowns (actual HP lost shown, one kill). Crate, light, unit or off-board: it stays, takes 3 and skips its next activation. Brutes are ANCHORED — the shove is illegal and spends nothing.
- **Bulwark** (Knight, CD 3) — +4 armor for this enemy phase; enemies within 2 at cast time are marked and must attack the Knight if they can legally reach him (TAUNTED → KNIGHT).
- **Volley** (Archer, CD 2) — exactly two distinct enemies, 5 base damage each, separate rolls resolved in spawn order. **Ember Nova** (Mage, CD 3) — center any cell within range 1–3: exactly 5 to every enemy in its clipped 3×3. **Mend** (Cleric, CD 2) — +8 HP at range 0–3, self allowed, never repairs the light. CD N skips N full following rounds (round 1 use → CD 2 ready round 4, CD 3 ready round 5); the card shows the ready round.
- **Honest telegraphs.** The enemy AI is fully deterministic — no RNG in any decision. Intents recompute after every confirmed action and live during a movement preview (origin vacated, ghost occupied); threat shows as magenta chevrons, and clicking a raider reveals its POSSIBLE tiles against its NOW target. Torchbearers prioritize the light: 8 fixed damage, no roll. Waves land on schedule (Missions 2–3: rounds 1, 4, 7) with one-round-ahead landing warnings; blocked spawns resolve to the nearest free walkable cell.
- **Weighted movement.** Stone and raised stone cost 1, sand costs 2; water, crates, the light and every unit block traversal. Paths are Dijkstra shortest paths with a reading-order tie-break, so the blue range, the cyan path and the forecast always describe the same landing square.

Units: Knight HP 30 / move 4 / melee 8 · Archer HP 20 / move 4 / range 2–3 (4 from height) / dmg 7 · Mage HP 18 / move 3 / range 1–2 / dmg 6 · Cleric HP 22 / move 4 / melee 4. Enemies: Raider HP 14 / move 4 / melee 6 (6 to light) · Slinger HP 10 / move 4 / range 2–3 / dmg 5 (5) · Brute HP 30 / move 3 / melee 9 (9), anchored · Torchbearer HP 12 / move 5 / melee 4 (8 to light).

Score on victory = 100 per kill + 10 per light HP + 50 per keeper standing + 25 per unused round (cap − final round). Defeat scores 0 with the breakdown shown for review. Grade thresholds: Mission 1 (cap 7) S ≥ 1,175 · A ≥ 1,075 · B ≥ 950; Mission 2 and skirmish (cap 10) S ≥ 1,475 · A ≥ 1,375 · B ≥ 1,200; Mission 3 (cap 10) S ≥ 1,700 · A ≥ 1,550 · B ≥ 1,350.

## Determinism

One Park–Miller stream is the only source of chance: `state = (state × 16807) mod 2147483647`, `roll = floor(state × 100 / 2147483647) + 1`; a roll equal to the displayed chance hits. Seeds are integers 1–2,147,483,646 (`?seed=`). Every confirmed unit-vs-unit basic or Volley shot draws exactly once — even at 100% — and nothing else ever draws: no hover, cancel, AI planning, animation, light strike, Shove, Nova, Bulwark or Mend. The skirmish reuses Mission 2 with layout = seed mod 16 (bits 1/2/4 swap the first two spawns of waves 1/2/3, bit 8 mirrors the board vertically); combat still uses the full seed.

The oracle tests pin the design spec's numbers: weighted movement fixtures (Knight F3: 2/4/6/5 = 17 destinations), the 14-row combat preview table (cover image: 90% · 9 DMG, 14 → 5), skill acceptance cases, the Silent Watch three-round enemy test (final stream state 1,834,474,900), and the greedy-policy showcase replay — Mission 1, seed 20261213: round 4 clear, 6/6, light 32/40, 4/4 standing, rolls 58, 15, 38, 2, 48, 72, 99, 63, 17, score 600 + 320 + 200 + 75 = **1,195 · S**. Balance over 32 seeds (20261213 + 9973k): policy G wins 32 / 21 / 1 across the missions, G+ (Volley + Mend) 32 / 28 / 20, stationary G+ 0 / 1 / 0 — movement is the game.

## Run

```sh
node serve.ts            # play at http://localhost:8080
node tests/oracle-test.mjs   # headless spec fixtures + balance proofs
node tests/capture.mjs       # regenerate screenshots/ in headless Chrome
mkdir -p out && MAKEFUN_OUTPUT_DIR=out node main.ts   # build the dossier
```

Controls: mouse (click keeper → hover blue tile → click to confirm move → hover enemy → Confirm), or keyboard — arrows/WASD cursor, Enter confirm, Tab next keeper, 1–4 skills, U undo move, E end phase, Esc cancel. Click during an animation to fast-forward it.

## Structure

`game/` is plain ES modules with one job each: `missions.js` (maps, deployments, waves, skirmish layout), `units.js` (roster, skills, score), `grid.js` (terrain, weighted movement, cover/flank geometry), `combat.js` (one forecast function + resolution), `ai.js` (enemy decisions, intents, greedy policies G/G+), `state.js` (round progression, waves, victory/defeat, score), `render.js` (board drawing + rail), `input.js`, `audio.js` (procedural WebAudio), `demo.js` (?shot= staging from the real showcase replay), `main.js` (player input + HUD). No network references, no assets: every sprite is drawn in code. Numerical tests live in `tests/`, separate from shipping content.

MIT licensed.
