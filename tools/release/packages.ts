// The published packages and what each one is built from. scripts/release.ts assembles them
// into release/<dir>; a commit releases a package only if it touches one of its paths (and its
// conventional commit type calls for a release), so each package keeps its own version.

import { memberPackageDirs } from "../../scripts/packages.ts";

const MEMBERS = memberPackageDirs();
const member = (dir: string) => [
  `packages/${dir}/src`,
  `packages/${dir}/types`,
  `packages/${dir}/package.json`,
  `packages/${dir}/tsdown.config.ts`,
];
/** How every package is built and assembled: a fix here can change any published package. */
const BUILD = [
  "tsdown.config.ts",
  "scripts/release.ts",
  "scripts/packages.ts",
  "tsconfig.base.json",
  "tsconfig.build.json",
];

export interface ReleasePackage {
  name: string;
  /** Assembled package directory, relative to the repository root. */
  pkgRoot: string;
  /** Git pathspecs whose commits count toward this package's next release. */
  paths: string[];
  /** Peer-depends on @ctrl/dom: the release sets the range to `^<latest @ctrl/dom>`. */
  peersOnCtrlDom: boolean;
}

/** In release order: the environments' peer range needs @ctrl/dom's version from this run. */
export const PACKAGES: ReleasePackage[] = [
  {
    name: "@ctrl/dom",
    pkgRoot: "release/ctrl-dom",
    paths: [...MEMBERS.flatMap(member), "package.json", "docs/npm-readme.md", ...BUILD],
    peersOnCtrlDom: false,
  },
  {
    name: "@ctrl/dom-jest-environment",
    pkgRoot: "release/dom-jest-environment",
    // Also every @ctrl/dom release: the environment runs on @ctrl/dom/internal, and a release is
    // what moves its `^<@ctrl/dom>` peer range (0.x carets stop at the next minor).
    paths: [...member("jest-environment"), "packages/jest-environment/README.md", ...MEMBERS.flatMap(member), ...BUILD],
    peersOnCtrlDom: true,
  },
  {
    name: "@ctrl/sentry-tests",
    pkgRoot: "release/sentry-tests",
    paths: [...member("sentry-tests"), "packages/sentry-tests/README.md", ...BUILD],
    peersOnCtrlDom: false,
  },
];

export const tagFormat = (name: string) => `${name}@\${version}`;
