// grid.js — terrain, weighted movement and combat geometry for
// the 10x8 causeway. Movement is orthogonal Dijkstra over terrain
// costs (stone/raised 1, sand 2); water, crates, the light and
// every living unit block traversal and landing. Among minimum-
// cost paths the tie-break compares the full sequences of entered
// cells in reading order (smaller row, then smaller column) and
// takes the first differing cell that sorts earlier. All ranges
// are Manhattan distance. Cover and flanking are pure functions of
// tile positions so preview, resolver and AI always agree.

export const W = 10, H = 8;

// Terrain legend (one char per tile in mission maps):
//   '.' stone         cost 1
//   's' sand          cost 2
//   '^' raised stone  cost 1, +hit/+damage when attacking from it
//   '~' water         impassable (shoved units drown)
//   'C' crate         impassable, gives cover
//   'L' lighthouse    impassable objective tile
export const TERRAIN = {
  '.': { name: 'Stone', cost: 1, passable: true },
  's': { name: 'Sand', cost: 2, passable: true },
  '^': { name: 'Raised stone', cost: 1, passable: true, high: true },
  '~': { name: 'Water', cost: Infinity, passable: false, water: true },
  'C': { name: 'Crate', cost: Infinity, passable: false, cover: true },
  'L': { name: 'Lighthouse', cost: Infinity, passable: false, lighthouse: true },
};

export function parseGrid(rows) {
  const tiles = [];
  let lighthouse = null;
  for (let y = 0; y < H; y++) {
    for (let x = 0; x < W; x++) {
      const ch = rows[y][x];
      tiles.push(ch);
      if (ch === 'L') lighthouse = { x, y };
    }
  }
  return { tiles, lighthouse };
}

export const idx = (x, y) => y * W + x;
export const inBounds = (x, y) => x >= 0 && y >= 0 && x < W && y < H;
export const manhattan = (ax, ay, bx, by) => Math.abs(ax - bx) + Math.abs(ay - by);
export const key = (x, y) => x + ',' + y;
// Reading order: smaller row first, then smaller column.
export const cmpCell = (a, b) => a.y - b.y || a.x - b.x;
export const cellName = (x, y) => 'ABCDEFGHIJ'[x] + (y + 1);
export function parseCell(name) {
  return { x: 'ABCDEFGHIJ'.indexOf(name[0]), y: Number(name.slice(1)) - 1 };
}

export function terrainAt(grid, x, y) {
  return TERRAIN[grid.tiles[idx(x, y)]];
}
export function isPassable(grid, x, y) {
  return inBounds(x, y) && terrainAt(grid, x, y).passable;
}
export function isHigh(grid, x, y) { return !!terrainAt(grid, x, y).high; }
export function isCrate(grid, x, y) {
  return inBounds(x, y) && grid.tiles[idx(x, y)] === 'C';
}
export function isWater(grid, x, y) {
  return inBounds(x, y) && !!terrainAt(grid, x, y).water;
}

const DIRS = [[0, -1], [1, 0], [0, 1], [-1, 0]];

// Compare two entered-cell sequences in reading order.
function cmpPath(a, b) {
  const n = Math.min(a.length, b.length);
  for (let i = 0; i < n; i++) {
    const c = cmpCell(a[i], b[i]);
    if (c) return c;
  }
  return a.length - b.length;
}

// Dijkstra from (sx,sy) with lexicographic path tie-breaks.
// `blocked` is a Set of tile keys that cannot be entered (the
// start tile itself is always allowed). Returns a Map
// key -> {x, y, cost, path} for every tile within `budget`;
// path includes the origin and the destination.
export function reachable(grid, sx, sy, budget, blocked) {
  const dist = new Map();
  const start = { x: sx, y: sy };
  dist.set(key(sx, sy), { x: sx, y: sy, cost: 0, path: [start] });
  const frontier = [{ x: sx, y: sy, cost: 0, path: [start] }];
  while (frontier.length) {
    let bi = 0;
    for (let i = 1; i < frontier.length; i++) {
      const a = frontier[i], b = frontier[bi];
      if (a.cost < b.cost || (a.cost === b.cost && cmpPath(a.path, b.path) < 0)) bi = i;
    }
    const cur = frontier.splice(bi, 1)[0];
    const curNode = dist.get(key(cur.x, cur.y));
    if (curNode.cost < cur.cost || (curNode.cost === cur.cost && cmpPath(curNode.path, cur.path) < 0)) continue;
    for (const [dx, dy] of DIRS) {
      const nx = cur.x + dx, ny = cur.y + dy;
      if (!isPassable(grid, nx, ny)) continue;
      const nk = key(nx, ny);
      if (blocked && blocked.has(nk)) continue;
      const nc = cur.cost + terrainAt(grid, nx, ny).cost;
      if (nc > budget) continue;
      const npath = [...cur.path, { x: nx, y: ny }];
      const old = dist.get(nk);
      if (!old || nc < old.cost || (nc === old.cost && cmpPath(npath, old.path) < 0)) {
        dist.set(nk, { x: nx, y: ny, cost: nc, path: npath });
        frontier.push({ x: nx, y: ny, cost: nc, path: npath });
      }
    }
  }
  return dist;
}

export function pathTo(dist, gx, gy) {
  const node = dist.get(key(gx, gy));
  return node ? node.path : null;
}

// Minimum terrain cost from every passable cell to the nearest
// cell in `sources`, ignoring units entirely (water, crates and
// the light stay blocked). Cost is what a unit would pay entering
// tiles along the way; a source cell itself costs 0. Cells that
// cannot reach any source are absent (unreachable ranks last).
export function costToSources(grid, sources) {
  const field = new Map();
  const frontier = [];
  for (const s of sources) {
    const k = key(s.x, s.y);
    if (!field.has(k)) { field.set(k, 0); frontier.push({ x: s.x, y: s.y, cost: 0 }); }
  }
  while (frontier.length) {
    let bi = 0;
    for (let i = 1; i < frontier.length; i++) if (frontier[i].cost < frontier[bi].cost) bi = i;
    const cur = frontier.splice(bi, 1)[0];
    if (field.get(key(cur.x, cur.y)) < cur.cost) continue;
    // Reverse step: a neighbor reaching the sources through `cur`
    // pays the cost of entering `cur`, then cur's own remainder.
    const step = terrainAt(grid, cur.x, cur.y).cost;
    for (const [dx, dy] of DIRS) {
      const nx = cur.x + dx, ny = cur.y + dy;
      if (!isPassable(grid, nx, ny)) continue;
      const nk = key(nx, ny);
      const nc = cur.cost + step;
      if (!field.has(nk) || nc < field.get(nk)) {
        field.set(nk, nc);
        frontier.push({ x: nx, y: ny, cost: nc });
      }
    }
  }
  return field;
}

// COVER: the segment joining the two tile centers enters the open
// interior of at least one intervening crate tile. A corner touch
// or travel along a crate boundary is clear. Counts once.
export function hasCover(grid, ax, ay, bx, by) {
  const x0 = ax + 0.5, y0 = ay + 0.5;
  const dx = bx - ax, dy = by - ay;
  for (let cy = 0; cy < H; cy++) {
    for (let cx = 0; cx < W; cx++) {
      if (!isCrate(grid, cx, cy)) continue;
      if ((cx === ax && cy === ay) || (cx === bx && cy === by)) continue;
      // Slab test: t-interval where the point is strictly inside
      // the crate's open box (cx, cx+1) x (cy, cy+1).
      let tmin = 0, tmax = 1;
      if (dx === 0) {
        if (!(x0 > cx && x0 < cx + 1)) continue;
      } else {
        let ta = (cx - x0) / dx, tb = (cx + 1 - x0) / dx;
        if (ta > tb) [ta, tb] = [tb, ta];
        tmin = Math.max(tmin, ta); tmax = Math.min(tmax, tb);
      }
      if (dy === 0) {
        if (!(y0 > cy && y0 < cy + 1)) continue;
      } else {
        let ta = (cy - y0) / dy, tb = (cy + 1 - y0) / dy;
        if (ta > tb) [ta, tb] = [tb, ta];
        tmin = Math.max(tmin, ta); tmax = Math.min(tmax, tb);
      }
      // Positive-length overlap with the open box = real cover.
      // A corner touch collapses to a single t (tmax == tmin).
      if (tmax > tmin) return true;
    }
  }
  return false;
}

// FLANKING: attacker and target share a row or column, and a
// different living allied unit stands immediately beyond the
// target on that axis. `allies` excludes the attacker itself; the
// light is never in the list, so it never flanks. A spent ally
// still counts (only alive matters).
export function isFlanked(ax, ay, bx, by, allies) {
  if (ax !== bx && ay !== by) return false;
  const px = bx + Math.sign(bx - ax), py = by + Math.sign(by - ay);
  return allies.some((a) => a.x === px && a.y === py);
}

// Weapon band from a tile. Only the Archer gains range from high
// ground: distance 4 becomes legal there (the extended band).
export function bandFrom(grid, def, x, y) {
  const extended = !!(def.archerBonus && isHigh(grid, x, y));
  return { rMin: def.rMin, rMax: def.rMax + (extended ? 1 : 0), extendedMax: extended };
}

// Legality of a shot from (ax,ay) to (bx,by) under the band.
// reason: 'TOO CLOSE' inside minimum range, 'OUT OF RANGE' beyond.
export function bandCheck(grid, def, ax, ay, bx, by) {
  const band = bandFrom(grid, def, ax, ay);
  const dist = manhattan(ax, ay, bx, by);
  if (dist < band.rMin) return { legal: false, reason: 'TOO CLOSE', dist, extended: false };
  if (dist > band.rMax) return { legal: false, reason: 'OUT OF RANGE', dist, extended: false };
  return { legal: true, reason: null, dist, extended: !!(def.archerBonus && dist === 4) };
}

export function inRange(grid, ax, ay, bx, by, def) {
  return bandCheck(grid, def, ax, ay, bx, by).legal;
}

// Tiles inside the weapon band from (x,y) — the range perimeter.
export function bandTiles(grid, def, x, y) {
  const out = [];
  for (let ty = 0; ty < H; ty++) {
    for (let tx = 0; tx < W; tx++) {
      if (bandCheck(grid, def, x, y, tx, ty).legal) out.push({ x: tx, y: ty });
    }
  }
  return out;
}
