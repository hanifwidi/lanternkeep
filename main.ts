// LANTERNKEEP hand-in (Node 22+, standard library only).
//
// Copies game/ and screenshots/ from beside this file into the
// output directory (MAKEFUN_OUTPUT_DIR, or /output in the grader)
// and writes dossier.json with the vendored make.fun library under
// this bounty's caps. The program only ever writes under the output
// directory, so it runs unchanged from a read-only repo checkout.
//
// Local check:  mkdir -p out && MAKEFUN_OUTPUT_DIR=out node main.ts

import { cpSync, existsSync, mkdirSync, readdirSync, statSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { buildDossier, DossierError, type DossierCaps } from './vendor/makefun-game.ts';

const here = fileURLToPath(new URL('.', import.meta.url));
const out = process.env.MAKEFUN_OUTPUT_DIR ?? '/output';

const caps: DossierCaps = {
  text_max_bytes: 163840,
  screenshots: { max: 4, max_bytes: 262144 },
  game_max_files: 993,
  game_max_bytes: 50331648,
  game_path_max_bytes: 1000,
};

mkdirSync(out, { recursive: true });
cpSync(join(here, 'game'), join(out, 'game'), { recursive: true });
mkdirSync(join(out, 'screenshots'), { recursive: true });
if (existsSync(join(here, 'screenshots'))) {
  cpSync(join(here, 'screenshots'), join(out, 'screenshots'), { recursive: true });
}

try {
  writeFileSync(join(out, 'dossier.json'), buildDossier(out, caps));
  console.log('dossier.json written to ' + join(out, 'dossier.json'));
} catch (err) {
  if (!(err instanceof DossierError)) throw err;
  console.error('main.ts: buildDossier refused this entry: ' + err.message);
  for (const line of refusalHints(out)) console.error('  ' + line);
  process.exitCode = 1;
}

// A compact local diagnostic: list the obvious cap breaches so a
// failed local run says what to fix (buildDossier stops at the
// first refusal; the grader never shows us its output).
function refusalHints(dir: string): string[] {
  const hints: string[] = [];
  const shotsDir = join(dir, 'screenshots');
  if (existsSync(shotsDir)) {
    const shots = readdirSync(shotsDir).filter((n) => !n.startsWith('.'));
    if (shots.length > 4) hints.push('screenshots/ has ' + shots.length + ' files (max 4)');
    for (const n of shots) {
      const size = statSync(join(shotsDir, n)).size;
      if (size > 262144) hints.push('screenshots/' + n + ' is ' + size + ' bytes (max 262144)');
    }
  } else {
    hints.push('screenshots/ is missing');
  }
  const index = join(dir, 'game', 'index.html');
  if (!existsSync(index)) hints.push('game/index.html is missing');
  else if (statSync(index).size > 1048576) hints.push('game/index.html exceeds 1 MiB');
  return hints;
}
