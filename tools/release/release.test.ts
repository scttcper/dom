import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { describe, it } from 'node:test';
import { fileURLToPath } from 'node:url';
import { PACKAGES, tagFormat } from './packages.ts';
import { analyzeCommits, generateNotes, peerRangeOutgrown, prepare } from './scoped-plugin.ts';

const repoRoot = fileURLToPath(new URL('../../', import.meta.url));

function git(cwd: string, ...args: string[]): string {
  return execFileSync('git', args, {
    cwd,
    encoding: 'utf8',
    env: {
      ...process.env,
      GIT_AUTHOR_NAME: 'Test',
      GIT_AUTHOR_EMAIL: 'test@example.com',
      GIT_COMMITTER_NAME: 'Test',
      GIT_COMMITTER_EMAIL: 'test@example.com',
    },
  }).trim();
}

function commitFile(cwd: string, relPath: string, content: string, message: string): { hash: string; message: string } {
  const full = join(cwd, relPath);
  mkdirSync(dirname(full), { recursive: true });
  writeFileSync(full, content);
  git(cwd, 'add', relPath);
  git(cwd, 'commit', '-m', message);
  return { hash: git(cwd, 'rev-parse', 'HEAD'), message };
}

function makeTempRepo(): string {
  const dir = mkdtempSync(join(tmpdir(), 'ctrl-dom-release-test-'));
  git(dir, 'init', '-b', 'main');
  return dir;
}

const silentLogger = { log() {}, error() {}, warn() {} };

describe('tools/release/packages', () => {
  it('lists @ctrl/dom before any package with peersOnCtrlDom', () => {
    const domIdx = PACKAGES.findIndex((p) => p.name === '@ctrl/dom');
    assert.ok(domIdx >= 0);
    for (const [idx, pkg] of PACKAGES.entries()) {
      if (pkg.peersOnCtrlDom) assert.ok(domIdx < idx, `${pkg.name} must come after @ctrl/dom`);
    }
  });

  it('references existing files and directories in the repository', () => {
    for (const pkg of PACKAGES) {
      for (const path of pkg.paths) {
        // Optional hand-maintained types/ dirs do not exist on every member package.
        if (path.endsWith('/types')) continue;
        assert.ok(existsSync(join(repoRoot, path)), `${pkg.name}: missing path ${path}`);
      }
    }
  });

  it('does not couple @ctrl/dom-jest-environment paths to @ctrl/dom members', () => {
    const jestEnv = PACKAGES.find((p) => p.name === '@ctrl/dom-jest-environment');
    assert.ok(jestEnv);
    assert.ok(!jestEnv.paths.includes('packages/dom/src'));
    assert.ok(jestEnv.paths.includes('packages/jest-environment/src'));
  });

  it('formats package tags as <name>@${version}', () => {
    assert.equal(tagFormat('@ctrl/dom'), '@ctrl/dom@${version}');
  });
});

describe('peerRangeOutgrown', () => {
  it('returns false when there is no previous @ctrl/dom version', () => {
    assert.equal(peerRangeOutgrown(null, '0.4.11'), false);
  });

  it('handles >=1.0.0 caret ranges (major boundary only)', () => {
    assert.equal(peerRangeOutgrown('1.2.3', '1.2.4'), false);
    assert.equal(peerRangeOutgrown('1.2.3', '1.9.0'), false);
    assert.equal(peerRangeOutgrown('1.2.3', '2.0.0'), true);
  });

  it('handles 0.x caret ranges (major or minor boundary)', () => {
    assert.equal(peerRangeOutgrown('0.4.11', '0.4.11'), false);
    assert.equal(peerRangeOutgrown('0.4.11', '0.4.12'), false);
    assert.equal(peerRangeOutgrown('0.4.11', '0.5.0'), true);
    assert.equal(peerRangeOutgrown('0.4.11', '1.0.0'), true);
  });

  it('handles 0.0.x caret ranges (patch boundary)', () => {
    assert.equal(peerRangeOutgrown('0.0.5', '0.0.5'), false);
    assert.equal(peerRangeOutgrown('0.0.5', '0.0.6'), true);
    assert.equal(peerRangeOutgrown('0.0.5', '0.1.0'), true);
  });

  it('ignores prerelease suffixes when checking boundaries', () => {
    assert.equal(peerRangeOutgrown('0.4.11-beta.1', '0.4.11'), false);
    assert.equal(peerRangeOutgrown('0.4.11-beta.1', '0.5.0-alpha.1'), true);
  });
});

describe('scoped-plugin', () => {
  it('skips @ctrl/dom-jest-environment on @ctrl/dom patch releases', async () => {
    const dir = makeTempRepo();
    try {
      const base = commitFile(dir, 'packages/dom/src/index.ts', 'export const v = 1;\n', 'feat(dom): init');
      git(dir, 'tag', '@ctrl/dom@0.4.11');
      git(dir, 'tag', '@ctrl/dom-jest-environment@0.4.11');

      const patch = commitFile(dir, 'packages/dom/src/index.ts', 'export const v = 2;\n', 'fix(dom): bugfix');
      git(dir, 'tag', '@ctrl/dom@0.4.12');

      const release = await analyzeCommits(
        { paths: ['packages/jest-environment/src'], pkgRoot: 'release/dom-jest-environment', peersOnCtrlDom: true },
        {
          cwd: dir,
          commits: [patch],
          lastRelease: { gitHead: base.hash, version: '0.4.11' },
          logger: silentLogger,
        },
      );
      assert.equal(release, null);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it('bumps @ctrl/dom-jest-environment and updates notes/manifest when @ctrl/dom crosses 0.x minor', async () => {
    const dir = makeTempRepo();
    try {
      const base = commitFile(dir, 'packages/dom/src/index.ts', 'export const v = 1;\n', 'feat(dom): init');
      git(dir, 'tag', '@ctrl/dom@0.4.11');
      git(dir, 'tag', '@ctrl/dom-jest-environment@0.4.11');

      const minor = commitFile(dir, 'packages/dom/src/index.ts', 'export const v = 2;\n', 'feat(dom): new api');
      git(dir, 'tag', '@ctrl/dom@0.5.0');

      const opts = {
        paths: ['packages/jest-environment/src'],
        pkgRoot: 'release/dom-jest-environment',
        peersOnCtrlDom: true,
      };
      const context = {
        cwd: dir,
        commits: [minor],
        lastRelease: { gitHead: base.hash, version: '0.4.11' },
        nextRelease: { version: '0.4.12', gitTag: '@ctrl/dom-jest-environment@0.4.12' },
        options: { repositoryUrl: 'https://github.com/scttcper/dom.git' },
        env: { GITHUB_REPOSITORY: 'scttcper/dom' },
        logger: silentLogger,
      };

      assert.equal(await analyzeCommits(opts, context), 'patch');
      const releaseNotes = await generateNotes(opts, context);
      assert.match(releaseNotes, /Update `@ctrl\/dom` peer dependency to `\^0\.5\.0`/);

      mkdirSync(join(dir, opts.pkgRoot), { recursive: true });
      writeFileSync(
        join(dir, opts.pkgRoot, 'package.json'),
        JSON.stringify({
          name: '@ctrl/dom-jest-environment',
          exports: { '.': './src/index.ts' },
          publishConfig: {
            access: 'public',
            main: './dist/index.js',
            types: './dist/index.d.ts',
            exports: { '.': { types: './dist/index.d.ts', default: './dist/index.js' } },
          },
          repository: { directory: 'packages/jest-environment' },
        }),
      );
      prepare(opts, context);
      const manifest = JSON.parse(readFileSync(join(dir, opts.pkgRoot, 'package.json'), 'utf8'));
      assert.equal(manifest.main, './dist/index.js');
      assert.equal(manifest.types, './dist/index.d.ts');
      assert.deepEqual(manifest.exports, { '.': { types: './dist/index.d.ts', default: './dist/index.js' } });
      assert.equal(manifest.publishConfig.exports, undefined);
      assert.equal(manifest.publishConfig.access, 'public');
      assert.equal(manifest.peerDependencies['@ctrl/dom'], '^0.5.0');
      assert.equal(manifest.repository.url, 'git+https://github.com/scttcper/dom.git');
      assert.equal(manifest.repository.directory, 'packages/jest-environment');
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it('releases @ctrl/dom-jest-environment on its own commits regardless of @ctrl/dom', async () => {
    const dir = makeTempRepo();
    try {
      const base = commitFile(dir, 'packages/jest-environment/src/index.ts', 'export const v = 1;\n', 'feat: init');
      git(dir, 'tag', '@ctrl/dom@0.4.11');
      git(dir, 'tag', '@ctrl/dom-jest-environment@0.4.11');

      const own = commitFile(
        dir,
        'packages/jest-environment/src/index.ts',
        'export const v = 2;\n',
        'feat(jest-env): support option',
      );

      const release = await analyzeCommits(
        { paths: ['packages/jest-environment/src'], pkgRoot: 'release/dom-jest-environment', peersOnCtrlDom: true },
        {
          cwd: dir,
          commits: [own],
          lastRelease: { gitHead: base.hash, version: '0.4.11' },
          logger: silentLogger,
        },
      );
      assert.equal(release, 'minor');
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});
