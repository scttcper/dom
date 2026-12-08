// `pnpm test:pack`: packs the 3 published packages, validates them with publint + attw,
// installs the tarballs into a temp project outside the repo, and runs parallel smoke checks
// (Vitest plugin, Jest preset, node:test register, and tsrs typecheck without skipLibCheck).
//
// Flags: --no-build, --lint-only, --keep, --dir <path>.

import { spawn, spawnSync, type SpawnSyncOptions } from 'node:child_process';
import { cpSync, mkdirSync, mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';

const { values: flags } = parseArgs({
  options: {
    'no-build': { type: 'boolean', default: false },
    'lint-only': { type: 'boolean', default: false },
    keep: { type: 'boolean', default: false },
    dir: { type: 'string' },
  },
});

const repoRoot = fileURLToPath(new URL('../../../', import.meta.url));
const fixtureDir = fileURLToPath(new URL('../fixture/', import.meta.url));
const PUBLISHED = ['packages/dom', 'packages/jest-environment', 'packages/sentry-tests'];

const readJson = (path: string) => JSON.parse(readFileSync(path, 'utf8'));

function run(cmd: string, args: string[], options: SpawnSyncOptions & { quiet?: boolean } = {}) {
  const result = spawnSync(cmd, args, { encoding: 'utf8', stdio: options.quiet ? 'pipe' : 'inherit', ...options });
  if (result.status !== 0) {
    if (options.quiet) process.stderr.write(`${result.stdout ?? ''}${result.stderr ?? ''}`);
    throw new Error(`${cmd} ${args.join(' ')} exited with ${result.status}`);
  }
  return result;
}

function runAsync(cmd: string, args: string[], cwd: string): Promise<{ status: number; output: string; ms: number }> {
  return new Promise((resolve) => {
    const t0 = performance.now();
    const child = spawn(cmd, args, { cwd, env: { ...process.env, CI: '1' }, stdio: ['ignore', 'pipe', 'pipe'] });
    let output = '';
    child.stdout.on('data', (d) => (output += d));
    child.stderr.on('data', (d) => (output += d));
    child.on('close', (code) => resolve({ status: code ?? 1, output, ms: performance.now() - t0 }));
  });
}

if (!flags['no-build']) run('pnpm', ['build'], { cwd: repoRoot });

const root = flags.dir ?? mkdtempSync(join(tmpdir(), 'ctrl-dom-pack-'));
const tarballs = join(root, 'tarballs');
const project = join(root, 'project');
rmSync(tarballs, { recursive: true, force: true });
mkdirSync(tarballs, { recursive: true });

try {
  const packed = new Map<string, string>();
  for (const rel of PUBLISHED) {
    const pkgDir = join(repoRoot, rel);
    const { name } = readJson(join(pkgDir, 'package.json'));
    const out = run('pnpm', ['pack', '--json', '--pack-destination', tarballs], { cwd: pkgDir, quiet: true });
    const info = JSON.parse(out.stdout as string) as { filename: string; files: { path: string }[] };
    const tgz = info.filename.startsWith('/') ? info.filename : join(tarballs, info.filename);
    const sources = info.files.map((f) => f.path).filter((p) => /\.[cm]?tsx?$/.test(p) && !/\.d\.[cm]?ts$/.test(p));
    if (sources.length > 0) throw new Error(`${name}: tarball contains TypeScript sources: ${sources.join(', ')}`);
    run('pnpm', ['exec', 'publint', '--strict', pkgDir], { cwd: repoRoot, quiet: true });
    run('pnpm', ['exec', 'attw', tgz, '--profile', 'node16', '--ignore-rules', 'cjs-resolves-to-esm'], {
      cwd: repoRoot,
      quiet: true,
    });
    packed.set(name, tgz);
    console.log(
      `  ${name.padEnd(28)} ${(statSync(tgz).size / 1024).toFixed(1).padStart(7)} KB packed  ${String(info.files.length).padStart(4)} files`,
    );
  }

  if (flags['lint-only']) {
    console.log('\npublint + attw passed for all packages');
  } else {
    const rootPkg = readJson(join(repoRoot, 'package.json'));
    const domPkg = readJson(join(repoRoot, 'packages/dom/package.json'));
    const jestEnvPkg = readJson(join(repoRoot, 'packages/jest-environment/package.json'));
    const fileRef = (name: string) => `file:${packed.get(name)}`;

    rmSync(project, { recursive: true, force: true });
    cpSync(fixtureDir, project, { recursive: true });
    writeFileSync(
      join(project, 'package.json'),
      JSON.stringify(
        {
          name: 'ctrl-dom-pack-smoke',
          private: true,
          type: 'module',
          dependencies: Object.fromEntries([
            ...[...packed.keys()].map((name) => [name, fileRef(name)]),
            ['react', domPkg.devDependencies.react],
            ['react-dom', domPkg.devDependencies['react-dom']],
            ['@types/react', domPkg.devDependencies['@types/react']],
            ['@types/react-dom', domPkg.devDependencies['@types/react-dom']],
            ['@types/node', rootPkg.devDependencies['@types/node']],
            ['vitest', rootPkg.devDependencies.vitest],
            ['jest', jestEnvPkg.devDependencies.jest],
            ['expect', domPkg.devDependencies.expect],
            ['@jest/globals', jestEnvPkg.dependencies['@jest/environment']],
            ['tsrs', rootPkg.devDependencies.tsrs],
          ]),
        },
        null,
        2,
      ),
    );
    writeFileSync(
      join(project, 'pnpm-workspace.yaml'),
      [
        'overrides:',
        ...[...packed.keys()].map((name) => `  "${name}": "${fileRef(name)}"`),
        'allowBuilds:',
        '  unrs-resolver: false',
        '  "@parcel/watcher": false',
        '',
      ].join('\n'),
    );
    run('pnpm', ['install', '--no-frozen-lockfile'], { cwd: project, quiet: true });

    const checks: Array<{ name: string; cmd: string; args: string[] }> = [
      {
        name: 'vitest (ctrlDom plugin)',
        cmd: 'pnpm',
        args: ['exec', 'vitest', 'run', '--config', 'vitest.plugin.config.ts'],
      },
      { name: 'jest (preset @ctrl/dom)', cmd: 'pnpm', args: ['exec', 'jest', '--config', 'jest.preset.config.cjs'] },
      {
        name: 'node:test (--import @ctrl/dom/register)',
        cmd: process.execPath,
        args: ['--import', '@ctrl/dom/register', '--test', 'node.test.ts'],
      },
      {
        name: 'tsrs (--skipLibCheck false)',
        cmd: 'pnpm',
        args: ['exec', 'tsrs', '--noEmit', '-p', 'tsconfig.json', '--skipLibCheck', 'false'],
      },
    ];

    const results = await Promise.all(checks.map(async (c) => ({ ...c, ...(await runAsync(c.cmd, c.args, project)) })));
    let failed = 0;
    for (const r of results) {
      const ok = r.status === 0;
      if (!ok) failed++;
      console.log(`${ok ? 'PASS' : 'FAIL'} ${r.name}  ${(r.ms / 1000).toFixed(1)} s`);
      if (!ok) console.log(r.output);
    }
    console.log(`\n${results.length - failed}/${results.length} checks passed`);
    if (failed > 0) process.exitCode = 1;
  }
} finally {
  if (flags.keep || flags.dir) console.log(`\nproject kept at ${project}`);
  else rmSync(root, { recursive: true, force: true });
}
