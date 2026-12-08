// semantic-release plugin: @semantic-release/commit-analyzer and release-notes-generator, fed only
// the commits that touch this package's paths (tools/release/packages.ts), plus the manifest
// fix-ups before publishing: `repository.url` (npm trusted publishing and provenance require it
// to match the GitHub repository the workflow runs in; the manifest's `directory` is kept) and
// the @ctrl/dom peer range.
//
// Options: { paths: string[], peersOnCtrlDom?: boolean, pkgRoot: string }

import { execFileSync } from 'node:child_process';
import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { analyzeCommits as analyze } from '@semantic-release/commit-analyzer';
import { generateNotes as notes } from '@semantic-release/release-notes-generator';

interface Options {
  paths: string[];
  pkgRoot: string;
  peersOnCtrlDom?: boolean;
}

// The analyzer and notes generator resolve their preset from `cwd`: this package has it installed.
const toolsDir = fileURLToPath(new URL('.', import.meta.url));

// Conventional commits as this repository writes them (`feat(dom): …`, `deps(react): …`).
const COMMITS = {
  preset: 'conventionalcommits',
  // A matching custom rule replaces the analyzer's defaults, so breaking changes come first:
  // `deps(react)!:` is a major, not a patch.
  releaseRules: [
    { breaking: true, release: 'major' },
    { type: 'deps', release: 'patch' },
    { type: 'revert', release: 'patch' },
  ],
  presetConfig: {
    types: [
      { type: 'feat', section: 'Features' },
      { type: 'fix', section: 'Bug Fixes' },
      { type: 'perf', section: 'Performance' },
      { type: 'deps', section: 'Dependencies' },
      { type: 'revert', section: 'Reverts' },
    ],
  },
};

const git = (cwd: string, args: string[]) => execFileSync('git', args, { cwd, encoding: 'utf8' });

function scoped(options: Options, context: any) {
  const range = context.lastRelease?.gitHead ? `${context.lastRelease.gitHead}..HEAD` : 'HEAD';
  const touching = new Set(
    git(context.cwd, ['log', '--format=%H', range, '--', ...options.paths])
      .split('\n')
      .filter(Boolean),
  );
  const commits = context.commits.filter((c: { hash: string }) => touching.has(c.hash));
  context.logger.log(
    `${commits.length} of ${context.commits.length} commits since the last release touch this package`,
  );
  return { ...context, commits, cwd: toolsDir };
}

/** Latest `@ctrl/dom@*` version reachable from `ref` (defaults to all tags). */
function latestCtrlDom(cwd: string, mergedAt?: string): string | null {
  const args = ['tag', '--list', '@ctrl/dom@*', '--sort=-v:refname'];
  if (mergedAt) args.push('--merged', mergedAt);
  const tags = git(cwd, args).split('\n').filter(Boolean);
  return tags.length > 0 ? tags[0].slice('@ctrl/dom@'.length) : null;
}

/** True when `latest` no longer satisfies `^previous` (semver caret boundary crossed). */
export function peerRangeOutgrown(previous: string | null, latest: string): boolean {
  if (previous === null) return false;
  const parse = (v: string) => v.split('-')[0].split('.').map(Number);
  const [pMaj, pMin, pPatch] = parse(previous);
  const [lMaj, lMin, lPatch] = parse(latest);
  if (pMaj > 0) return lMaj !== pMaj;
  if (pMin > 0) return lMaj !== 0 || lMin !== pMin;
  return lMaj !== 0 || lMin !== 0 || lPatch !== pPatch;
}

export async function analyzeCommits(options: Options, context: any) {
  const release = await analyze(COMMITS, scoped(options, context));
  if (release) return release;
  if (options.peersOnCtrlDom && context.lastRelease?.gitHead) {
    const latest = latestCtrlDom(context.cwd);
    const previous = latestCtrlDom(context.cwd, context.lastRelease.gitHead);
    if (latest && peerRangeOutgrown(previous, latest)) {
      context.logger.log(`@ctrl/dom moved from ${previous} to ${latest}: bumping peer range`);
      return 'patch';
    }
  }
  return null;
}

export async function generateNotes(options: Options, context: any) {
  const body = await notes(COMMITS, scoped(options, context));
  if (options.peersOnCtrlDom) {
    const latest = latestCtrlDom(context.cwd);
    const previous = context.lastRelease?.gitHead ? latestCtrlDom(context.cwd, context.lastRelease.gitHead) : null;
    if (latest && peerRangeOutgrown(previous, latest)) {
      const note = `### Dependencies\n\n* Update \`@ctrl/dom\` peer dependency to \`^${latest}\``;
      return body ? `${body}\n\n${note}` : note;
    }
  }
  return body;
}

/** "https://github.com/owner/repo" of the repository being released. */
function githubRepository(context: any): string {
  if (context.env.GITHUB_REPOSITORY) return `https://github.com/${context.env.GITHUB_REPOSITORY}`;
  const url = new URL(
    String(context.options.repositoryUrl)
      .replace(/^git\+/, '')
      .replace(/^git@github\.com:/, 'https://github.com/'),
  );
  return `https://github.com${url.pathname.replace(/\.git$/, '')}`;
}

export function prepare(options: Options, context: any) {
  const file = join(context.cwd, options.pkgRoot, 'package.json');
  const pkg = JSON.parse(readFileSync(file, 'utf8'));
  // @semantic-release/npm runs `npm publish`, which does not promote pnpm's publishConfig overrides.
  for (const field of ['main', 'types', 'exports'] as const) {
    if (pkg.publishConfig?.[field] !== undefined) {
      pkg[field] = pkg.publishConfig[field];
      delete pkg.publishConfig[field];
    }
  }
  pkg.repository = { ...pkg.repository, type: 'git', url: `git+${githubRepository(context)}.git` };
  context.logger.log(`repository = ${pkg.repository.url}`);
  if (options.peersOnCtrlDom) {
    const latest = latestCtrlDom(context.cwd);
    if (latest === null) throw new Error('@ctrl/dom has never been released: release it before the environments');
    const range = `^${latest}`;
    pkg.peerDependencies = { ...pkg.peerDependencies, '@ctrl/dom': range };
    context.logger.log(`peerDependencies["@ctrl/dom"] = ${range}`);
  }
  writeFileSync(file, `${JSON.stringify(pkg, null, 2)}\n`);
}
