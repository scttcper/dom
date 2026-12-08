// The published packages and what each one is built from. A commit releases a package only if it
// touches one of its paths (and its conventional commit type calls for a release), so each package
// keeps its own version.

const pkgFiles = (dir: string) => [
  `packages/${dir}/src`,
  `packages/${dir}/types`,
  `packages/${dir}/package.json`,
  `packages/${dir}/README.md`,
  `packages/${dir}/tsdown.config.ts`,
];

/** How every package is built: a fix here can change any published package. */
const BUILD = ['tsdown.config.ts', 'tsconfig.base.json', 'tsconfig.build.json'];

export interface ReleasePackage {
  name: string;
  /** Package directory, relative to the repository root. */
  pkgRoot: string;
  /** Git pathspecs whose commits count toward this package's next release. */
  paths: string[];
  /** Peer-depends on @ctrl/dom: the release sets the range to `^<latest @ctrl/dom>`. */
  peersOnCtrlDom: boolean;
}

/** In release order: the environments' peer range needs @ctrl/dom's version from this run. */
export const PACKAGES: ReleasePackage[] = [
  {
    name: '@ctrl/dom',
    pkgRoot: 'packages/dom',
    paths: [...pkgFiles('dom'), 'packages/dom/jest-preset.cjs', 'packages/dom/jest-preset.d.cts', ...BUILD],
    peersOnCtrlDom: false,
  },
  {
    name: '@ctrl/dom-jest-environment',
    pkgRoot: 'packages/jest-environment',
    // Releases on its own commits, or when @ctrl/dom crosses a `^` peer range boundary (handled in scoped-plugin.ts).
    paths: [...pkgFiles('jest-environment'), ...BUILD],
    peersOnCtrlDom: true,
  },
  {
    name: '@ctrl/sentry-tests',
    pkgRoot: 'packages/sentry-tests',
    paths: [...pkgFiles('sentry-tests'), ...BUILD],
    peersOnCtrlDom: false,
  },
];

export const tagFormat = (name: string) => `${name}@\${version}`;
