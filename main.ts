import { cpSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { basename, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { BOARD_SIZE, buildRadar, type Snapshot } from './lib/model.ts';
import { buildDossier } from './vendor/makefun-board.ts';

function option(flag: string, fallback: string): string {
  const args = process.argv.slice(2);
  const index = args.indexOf(flag);
  if (index >= 0 && args[index + 1] && !args[index + 1].startsWith('--')) {
    return args[index + 1];
  }
  return args.find((arg) => arg.startsWith(`${flag}=`))?.slice(flag.length + 1) ?? fallback;
}

const input = option('--input', '/input');
const inputFile = input.endsWith('.json') ? input : join(input, 'snapshot.json');
const out = option('--output', process.env.MAKEFUN_OUTPUT_DIR ?? '/output');

try {
  const snapshot = JSON.parse(readFileSync(inputFile, 'utf8')) as Snapshot;
  const { board, radar } = buildRadar(snapshot);
  if (board.length < BOARD_SIZE) {
    console.warn(`token radar: target is ${BOARD_SIZE} rows, but the snapshot has only ${radar.early_size} eligible protocols below the floor in addition to the ${radar.watchlist_size} watchlist entries`);
  }

  mkdirSync(out, { recursive: true });
  writeFileSync(join(out, 'board.json'), JSON.stringify({ rows: board }) + '\n');
  const dashboardData = `window.RADAR=${JSON.stringify(radar)};\n`;
  writeFileSync(join(out, 'data.js'), dashboardData);
  const root = fileURLToPath(new URL('.', import.meta.url));
  for (const directory of ['dashboard', 'screenshots']) {
    cpSync(join(root, directory), join(out, directory), {
      recursive: true,
      filter: (source) => !basename(source).startsWith('.'),
    });
  }
  const dataDirectory = join(out, 'dashboard', 'runtime');
  mkdirSync(dataDirectory, { recursive: true });
  writeFileSync(join(dataDirectory, 'data.js'), dashboardData);
  const dossier = buildDossier(out, {
    text_max_bytes: 65_536,
    screenshots: { max: 4, max_bytes: 524_288 },
    dashboard: { max_files: 400, max_bytes: 4_194_304 },
  });
  writeFileSync(join(out, 'dossier.json'), dossier);
  console.log(`token radar: ${snapshot.protocols.length} protocols, ${radar.watchlist_size} on the watchlist, ${board.length} rows scored (${radar.early_size} below the floor)`);
  console.log(`token radar: wrote board.json, data.js, dashboard/, screenshots/ and dossier.json to ${out}`);
} catch (error) {
  console.error(`token radar: ${error instanceof Error ? error.message : error}`);
  process.exitCode = 1;
}
