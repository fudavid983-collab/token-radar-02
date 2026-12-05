import { chmodSync, cpSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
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

function makeOutputsReadable(directory: string, includeRoot = false): void {
  if (includeRoot) {
    try {
      chmodSync(directory, 0o755);
    } catch {
      // Continue with the remaining outputs when chmod is unavailable.
    }
  }
  try {
    for (const entry of readdirSync(directory, { withFileTypes: true })) {
      const path = join(directory, entry.name);
      try {
        if (entry.isDirectory()) chmodSync(path, 0o755);
        else if (entry.isFile()) chmodSync(path, 0o644);
      } catch {
        // Continue with the remaining outputs when chmod is unavailable.
      }
      if (entry.isDirectory()) makeOutputsReadable(path);
    }
  } catch {
    // Output permissions are best effort.
  }
}

const input = option('--input', process.env.MAKEFUN_INPUT_DIR ?? '/input');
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
    const destination = join(out, directory);
    cpSync(join(root, directory), destination, {
      recursive: true,
      filter: (source) => !basename(source).startsWith('.'),
    });
    makeOutputsReadable(destination, true);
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
  makeOutputsReadable(out);
  const protocolCount = Array.isArray(snapshot.protocols) ? snapshot.protocols.length : 0;
  console.log(`token radar: ${protocolCount} protocols, ${radar.watchlist_size} on the watchlist, ${board.length} rows scored (${radar.early_size} below the floor)`);
  console.log(`token radar: wrote board.json, data.js, dashboard/, screenshots/ and dossier.json to ${out}`);
} catch (error) {
  console.error(`token radar: ${error instanceof Error ? error.message : error}`);
  process.exitCode = 1;
}
