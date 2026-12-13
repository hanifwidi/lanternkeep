// input.js — mouse and keyboard, translated into tile intents for
// the UI controller in main.js. Keyboard: arrows/WASD move the
// cursor, Enter confirms the cursor tile, Tab cycles keepers,
// 1-4 pick abilities, E ends the turn, U undoes a move, Esc cancels.

import { TILE } from './render.js';
import { W, H } from './grid.js';

export function tileFromEvent(canvas, ev) {
  const rect = canvas.getBoundingClientRect();
  const sx = canvas.width / rect.width, sy = canvas.height / rect.height;
  const x = Math.floor((ev.clientX - rect.left) * sx / TILE);
  const y = Math.floor((ev.clientY - rect.top) * sy / TILE);
  if (x < 0 || y < 0 || x >= W || y >= H) return null;
  return { x, y };
}

export function attachInput(canvas, ui) {
  canvas.addEventListener('pointermove', (ev) => {
    const t = tileFromEvent(canvas, ev);
    if (t) ui.onHover(t.x, t.y);
  });
  canvas.addEventListener('pointerdown', (ev) => {
    const t = tileFromEvent(canvas, ev);
    if (t) ui.onTile(t.x, t.y);
  });
  canvas.addEventListener('pointerleave', () => ui.onHoverLeave());

  window.addEventListener('keydown', (ev) => {
    if (ev.target && (ev.target.tagName === 'INPUT' || ev.target.tagName === 'TEXTAREA')) return;
    const k = ev.key;
    const cur = ui.cursor || { x: 4, y: 3 };
    const move = (dx, dy) => {
      ui.cursor = { x: Math.max(0, Math.min(W - 1, cur.x + dx)), y: Math.max(0, Math.min(H - 1, cur.y + dy)) };
      ui.onHover(ui.cursor.x, ui.cursor.y);
      ev.preventDefault();
    };
    if (k === 'ArrowLeft' || k === 'a' || k === 'A') move(-1, 0);
    else if (k === 'ArrowRight' || k === 'd' || k === 'D') move(1, 0);
    else if (k === 'ArrowUp' || k === 'w' || k === 'W') move(0, -1);
    else if (k === 'ArrowDown' || k === 's' || k === 'S') move(0, 1);
    else if (k === 'Enter' || k === ' ') { ui.onTile(cur.x, cur.y); ev.preventDefault(); }
    else if (k === 'Tab') { ui.cycleHero(); ev.preventDefault(); }
    else if (k >= '1' && k <= '4') ui.pickAbility(Number(k) - 1);
    else if (k === 'e' || k === 'E') ui.endTurn();
    else if (k === 'u' || k === 'U') ui.undo();
    else if (k === 'Escape') ui.cancel();
  });
}
