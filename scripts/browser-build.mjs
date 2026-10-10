import { spawn } from 'node:child_process';
import { createHash } from 'node:crypto';
import { lstat, mkdir, readFile, readdir, realpath, rm, writeFile } from 'node:fs/promises';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { terminateProcessTree } from './process-tree.mjs';

const sourceDirectories = ['apps', 'packages', 'scripts', 'tests', 'legacy'];
const rootInputs = new Set(['package.json', 'tsconfig.json', 'pnpm-lock.yaml', 'pnpm-workspace.yaml', '.npmrc', '.nvmrc', '.node-version']);

async function filesIn(directory, relative = '', excludeGenerated = false) {
  let entries;
  try {
    if ((await lstat(directory)).isSymbolicLink()) throw new Error(`Cannot certify a browser build with a symbolic link: ${relative || directory}`);
    entries = await readdir(directory, { withFileTypes: true });
  }
  catch (error) { if (error.code === 'ENOENT') return []; throw error; }
  const files = [];
  for (const entry of entries.sort((a, b) => a.name.localeCompare(b.name))) {
    if (excludeGenerated && ['node_modules', 'dist', 'storybook-static', '.git'].includes(entry.name)) continue;
    const path = join(relative, entry.name);
    if (entry.isSymbolicLink()) throw new Error(`Cannot certify a browser build with a symbolic link: ${path}`);
    if (entry.isDirectory()) files.push(...await filesIn(join(directory, entry.name), path, excludeGenerated));
    else if (entry.isFile()) files.push(path);
  }
  return files;
}

async function hashFiles(root, files) {
  const hash = createHash('sha256');
  for (const file of files.sort()) {
    const content = await readFile(join(root, file));
    // Lengths delimit names and contents; additions, deletions and renames matter.
    hash.update(`${Buffer.byteLength(file)}:${file}:${content.length}:`);
    hash.update(content);
  }
  return hash.digest('hex');
}

async function sourceFingerprint(root) {
  const rootFiles = (await readdir(root, { withFileTypes: true }))
    .filter(entry => rootInputs.has(entry.name) || /\.[cm]?[jt]s$/.test(entry.name) || entry.name.startsWith('.env'))
    .map(entry => {
      if (!entry.isFile()) throw new Error(`Cannot certify a non-file build input: ${entry.name}`);
      return entry.name;
    });
  const files = [...rootFiles];
  for (const directory of sourceDirectories) {
    files.push(...await filesIn(join(root, directory), directory, true));
  }
  return hashFiles(root, files);
}

async function assetFingerprint(root) {
  const files = [];
  for (const output of ['apps/platform-ui/dist', 'packages/ui/storybook-static', ...(process.env.OPS_LEGACY_UI === '1' ? ['legacy/workstation/dist'] : [])]) {
    const directory = join(root, output);
    const assets = await filesIn(directory);
    if (!assets.includes('index.html')) throw new Error(`Browser production assets for ${output} are missing index.html.`);
    files.push(...assets.map(file => join(output, file)));
  }
  return hashFiles(root, files);
}

function buildEnvironment() {
  return Object.fromEntries(Object.entries(process.env)
    .filter(([key]) => key.startsWith('VITE_') || ['NODE_ENV', 'OPS_PORT', 'OPS_LEGACY_UI'].includes(key))
    .sort(([a], [b]) => a.localeCompare(b)));
}

export async function verifyBuildReceipt(receiptPath, root = process.cwd()) {
  const receipt = JSON.parse(await readFile(receiptPath, 'utf8'));
  const actual = {
    version: 2,
    root: await realpath(root),
    node: process.version,
    environment: buildEnvironment(),
    source: await sourceFingerprint(root),
    assets: await assetFingerprint(root),
  };
  if (JSON.stringify(receipt) !== JSON.stringify(actual)) {
    throw new Error('Prepared browser build receipt is stale or invalid.');
  }
}

export async function prepareBuildReceipt(receiptPath, root = process.cwd()) {
  await rm(receiptPath, { force: true });
  const source = await sourceFingerprint(root);
  const environment = buildEnvironment();
  const processGroup = process.platform !== 'win32';
  const build = spawn('pnpm', [process.env.OPS_LEGACY_UI === '1' ? 'build:comparison' : 'build'], { cwd: root, stdio: 'inherit', detached: processGroup });
  let interrupted;
  let cancellation = Promise.resolve();
  const handlers = new Map(['SIGINT', 'SIGTERM'].map(signal => [signal, () => {
    interrupted = signal;
    cancellation = Promise.all([cancellation, terminateProcessTree(build, signal)]).then(() => {});
  }]));
  for (const [signal, handler] of handlers) process.on(signal, handler);
  try {
    await new Promise((resolveBuild, reject) => {
      build.on('error', reject);
      build.on('close', code => code === 0 && !interrupted ? resolveBuild() : reject(new Error('Browser verification requires a passing production build.')));
    });
    if (source !== await sourceFingerprint(root)) throw new Error('Sources changed during the browser build; prepare a fresh build.');
    const receipt = { version: 2, root: await realpath(root), node: process.version, environment, source, assets: await assetFingerprint(root) };
    await mkdir(dirname(receiptPath), { recursive: true });
    await writeFile(receiptPath, JSON.stringify(receipt) + '\n');
  } finally {
    await cancellation;
    for (const [signal, handler] of handlers) process.off(signal, handler);
    if (interrupted) process.exitCode = interrupted === 'SIGINT' ? 130 : 143;
  }
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try {
    const [command, ...args] = process.argv.slice(2);
    const options = {};
    for (let index = 0; index < args.length; index += 2) {
      if (!['--receipt', '--root'].includes(args[index]) || !args[index + 1]) throw new Error('Use prepare|verify --receipt PATH [--root PATH].');
      options[args[index]] = args[index + 1];
    }
    if (!options['--receipt'] || !['prepare', 'verify'].includes(command)) throw new Error('Use prepare|verify --receipt PATH [--root PATH].');
    await (command === 'prepare' ? prepareBuildReceipt : verifyBuildReceipt)(resolve(options['--receipt']), resolve(options['--root'] ?? process.cwd()));
  } catch (error) {
    console.error(error.message);
    process.exitCode ||= 1;
  }
}
