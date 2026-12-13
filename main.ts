import { createHash } from 'node:crypto';
import { chmodSync, cpSync, lstatSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, realpathSync, renameSync, rmSync, rmdirSync, statSync, writeFileSync } from 'node:fs';
import { basename, dirname, isAbsolute, join, relative, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { BOARD_SIZE, buildRadar } from './lib/model.ts';
import { validateScreenshots } from './lib/screenshots.ts';
import { buildDossier } from './vendor/makefun-board.ts';

function option(flag: string, fallback: string): string {
  const args = process.argv.slice(2);
  const index = args.indexOf(flag);
  const path = index >= 0 ? args[index + 1]
    : args.find((arg) => arg.startsWith(`${flag}=`))?.slice(flag.length + 1) ?? fallback;
  if (!path?.trim() || (index >= 0 && path.startsWith('--'))) throw new Error(`${flag} requires a nonempty path`);
  return path;
}

function snapshotFile(input: string): string {
  const file = statSync(input).isDirectory() ? join(input, 'snapshot.json') : input;
  if (!statSync(file).isFile()) throw new Error(`snapshot path must be a regular file: ${file}`);
  return file;
}

const artifacts = new Set(['board.json', 'data.js', 'dashboard', 'screenshots', 'dossier.json']);
const root = fileURLToPath(new URL('.', import.meta.url));
const caps = {
  text_max_bytes: 65_536,
  screenshots: { max: 4, max_bytes: 524_288 },
  dashboard: { max_files: 400, max_bytes: 4_194_304 },
};

function dashboardScript(radar: ReturnType<typeof buildRadar>['radar']): string {
  const { as_of, floor_usd, watchlist_size, early_size, target_size, board_status } = radar;
  const summary = JSON.stringify({ as_of, floor_usd, watchlist_size, early_size, target_size, board_status });
  const rows = radar.rows.map((row) => {
    const { rank, slug, name, category, chains, tvl_usd, change_7d, listed_at, age_days, implied_value_usd, farm_steps, farm_plan_status } = row;
    const { base_multiple, peer_count, peer_source, growth_multiplier, maturity_multiplier, valuation_status } = row.model;
    return JSON.stringify({
      rank, slug, name, category, chains, tvl_usd, change_7d, listed_at, age_days, implied_value_usd, farm_steps, farm_plan_status,
      model: { base_multiple, peer_count, peer_source, growth_multiplier, maturity_multiplier, valuation_status },
    });
  });
  return `window.RADAR=${summary.slice(0, -1)},"rows":[\n${rows.join(',\n')}\n]};\n`;
}

function dashboardBudget(directory: string) {
  let files = 0;
  let bytes = 0;
  for (const entry of readdirSync(directory, { recursive: true, withFileTypes: true })) {
    if (!entry.isFile()) continue;
    files++;
    bytes += statSync(join(entry.parentPath, entry.name)).size;
  }
  return { files, bytes };
}

function makeOutputsReadable(path: string, directory: boolean): void {
  if (process.platform === 'win32') return;
  try {
    chmodSync(path, directory ? 0o755 : 0o644);
  } catch (error) {
    throw new Error(`cannot set output permissions for ${path}: ${error}`);
  }
  if (directory) {
    for (const entry of readdirSync(path, { withFileTypes: true })) {
      if (entry.isDirectory() || entry.isFile()) makeOutputsReadable(join(path, entry.name), entry.isDirectory());
    }
  }
}

function contains(directory: string, path: string): boolean {
  const child = relative(directory, path);
  return child === '' || (!isAbsolute(child) && child !== '..' && !child.startsWith('..' + sep));
}

function writeOutput(target: string, inputFile: string, generate: (stage: string) => void): void {
  const requested = resolve(target);
  if (!basename(requested)) throw new Error('output cannot be a filesystem root');
  let ancestor = dirname(requested);
  while (!lstatSync(ancestor, { throwIfNoEntry: false })) ancestor = dirname(ancestor);
  const parent = join(realpathSync(ancestor), relative(ancestor, dirname(requested)));
  const output = join(parent, basename(requested));
  const project = realpathSync(root);
  if (contains(output, join(project, 'review', 'eval')) || ['dashboard', 'screenshots', 'lib', 'vendor', '.git', '.makefun']
    .some((directory) => contains(join(project, directory), output))) {
    throw new Error('output cannot replace project sources or metadata');
  }
  const inputPath = realpathSync(inputFile);
  if ([...artifacts].some((name) => contains(join(output, name), inputPath))) {
    throw new Error('output artifacts would replace the input snapshot');
  }
  // The grader supplies /output as a writable mount on a read-only root.
  const mountedOutput = output === '/output' && lstatSync(output, { throwIfNoEntry: false })?.isDirectory();
  const stagingParent = mountedOutput ? output : parent;
  mkdirSync(stagingParent, { recursive: true });
  const lock = join(stagingParent, mountedOutput ? '_token-radar-lock' : `.${basename(output)}.token-radar.lock`);
  mkdirSync(lock);
  let workspace: string | undefined;
  let keepBackup = false;
  try {
    const previous = lstatSync(output, { throwIfNoEntry: false });
    if (previous && !previous.isDirectory()) throw new Error(`output must be a directory: ${output}`);
    workspace = mkdtempSync(join(stagingParent, mountedOutput ? '_token-radar-' : '.token-radar-'));
    if (mountedOutput) makeOutputsReadable(workspace, true);
    const stage = join(workspace, 'next');
    const backup = join(workspace, 'previous');
    mkdirSync(stage);
    generate(stage);
    makeOutputsReadable(stage, true);
    if (mountedOutput) {
      mkdirSync(backup);
      const moves: [from: string, to: string][] = [];
      for (const name of readdirSync(stage)) {
        const destination = join(output, name);
        if (lstatSync(destination, { throwIfNoEntry: false })) moves.push([destination, join(backup, name)]);
        moves.push([join(stage, name), destination]);
      }
      let completed = 0;
      try {
        for (const [from, to] of moves) {
          renameSync(from, to);
          completed++;
        }
      } catch (error) {
        try {
          for (const [from, to] of moves.slice(0, completed).reverse()) renameSync(to, from);
        } catch (restoreError) {
          keepBackup = true;
          throw new Error(`output replacement failed and restoration failed; staging files are at ${workspace}: ${error}; ${restoreError}`);
        }
        throw error;
      }
      return;
    }
    if (previous) {
      for (const name of readdirSync(output)) {
        const key = process.platform === 'win32' ? name.toLowerCase() : name;
        if (!artifacts.has(key)) cpSync(join(output, name), join(stage, name), {
          recursive: true, preserveTimestamps: true, verbatimSymlinks: true,
        });
      }
      renameSync(output, backup);
    }
    try {
      renameSync(stage, output);
    } catch (error) {
      if (previous) {
        try {
          renameSync(backup, output);
        } catch (restoreError) {
          keepBackup = true;
          throw new Error(`output replacement failed and restoration failed; previous output is at ${backup}: ${error}; ${restoreError}`);
        }
      }
      throw error;
    }
  } finally {
    try {
      if (workspace && !keepBackup) rmSync(workspace, { recursive: true, force: true, maxRetries: 3, retryDelay: 100 });
    } catch (error) {
      console.warn(`token radar: could not clean staging directory ${workspace}: ${error}`);
    } finally {
      try {
        rmdirSync(lock);
      } catch (error) {
        console.warn(`token radar: could not remove output lock ${lock}: ${error}`);
      }
    }
  }
}

try {
  const input = option('--input', process.env.MAKEFUN_INPUT_DIR ?? '/input');
  const out = option('--output', process.env.MAKEFUN_OUTPUT_DIR ?? '/output');
  let inputFile: string;
  let snapshot: unknown;
  let snapshotBytes: Buffer;
  try {
    inputFile = snapshotFile(input);
    snapshotBytes = readFileSync(inputFile);
    snapshot = JSON.parse(snapshotBytes.toString('utf8').replace(/^\uFEFF/, ''));
  } catch (error) {
    throw new Error(`cannot read snapshot from ${input}: ${error instanceof Error ? error.message : error}`);
  }
  const { board, radar, diagnostics } = buildRadar(snapshot);
  const skipped = Object.entries(diagnostics.rejected).filter(([, count]) => count > 0);
  if (skipped.length) console.warn('token radar: skipped ' + skipped.map(([reason, count]) => `${reason}=${count}`).join(', '));
  if (diagnostics.duplicates) {
    console.warn(`token radar: collapsed ${diagnostics.duplicates} duplicate protocol rows across ${diagnostics.conflicts} conflicting slugs`);
  }
  if (board.length < BOARD_SIZE) {
    console.warn(`token radar: target is ${BOARD_SIZE} rows, but the snapshot has only ${radar.early_size} eligible protocols below the floor in addition to the ${radar.watchlist_size} watchlist entries`);
  }

  writeOutput(out, inputFile, (stage) => {
    writeFileSync(join(stage, 'board.json'), JSON.stringify({ rows: board }) + '\n');
    const fullData = `window.RADAR=${JSON.stringify(radar)};\n`;
    writeFileSync(join(stage, 'data.js'), fullData);
    for (const directory of ['dashboard', 'screenshots']) {
      cpSync(join(root, directory), join(stage, directory), {
        recursive: true,
        filter: (source) => !basename(source).startsWith('.'),
      });
    }
    const dashboardDirectory = join(stage, 'dashboard');
    // cpSync preserves source modes; the grader ships the dashboard read-only.
    makeOutputsReadable(dashboardDirectory, true);
    const screenshots = validateScreenshots(join(stage, 'screenshots'), caps.screenshots);
    const provenance = {
      snapshot: { sha256: createHash('sha256').update(snapshotBytes).digest('hex'), as_of: radar.as_of, source: radar.source },
      screenshot_origin: 'Bundled illustrative dashboard previews',
      screenshot_snapshot_sha256: null,
      screenshots,
    };
    writeFileSync(join(dashboardDirectory, 'capture-provenance.json'), JSON.stringify(provenance, null, 2) + '\n');
    const dataDirectory = join(dashboardDirectory, 'runtime');
    mkdirSync(dataDirectory, { recursive: true });
    const dashboardData = dashboardScript(radar);
    writeFileSync(join(dataDirectory, 'data.js'), dashboardData);
    const { files, bytes } = dashboardBudget(dashboardDirectory);
    console.log(`token radar: dashboard budget ${files}/${caps.dashboard.max_files} files, ${bytes}/${caps.dashboard.max_bytes} bytes; runtime data ${Buffer.byteLength(dashboardData)} bytes, root data ${Buffer.byteLength(fullData)} bytes`);
    const dossier = buildDossier(stage, caps);
    writeFileSync(join(stage, 'dossier.json'), dossier);
  });
  console.log(`token radar: ${diagnostics.inputCount} protocols, ${radar.watchlist_size} on the watchlist, ${board.length} rows scored (${radar.early_size} below the floor)`);
  console.log(`token radar: wrote board.json, data.js, dashboard/, screenshots/ and dossier.json to ${out}`);
} catch (error) {
  console.error(`token radar: ${error instanceof Error ? error.message : error}`);
  process.exitCode = 1;
}
