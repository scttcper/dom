#!/usr/bin/env node
// Base UI downstream suite: the unmodified upstream @base-ui/react Vitest project on jsdom
// (upstream's setup), ctrl-dom and ctrl-dom-full (../lib/runner.ts). See HARNESS.md for the
// options this suite adds (--cold, --shared-workers, --profile).
//
//   node downstream/base-ui/run.ts [--install] [--preset smoke|interactions|all | --files a,b] [--help]

import { copyFileSync, mkdirSync, writeFileSync } from "node:fs";
import { availableParallelism } from "node:os";
import { join, resolve } from "node:path";
import { SENTRY_REPORTER, pnpmInstall, runSuite, type ModeContext } from "../lib/runner.ts";
import {
  ctrlDomPlugin,
  describeVitest,
  prepareVitest,
  shimAliases,
  shimInline,
  vitestImports,
  vitestProbe,
} from "../lib/vitest.ts";

// Environment options, as a Base UI user would pass them to ctrlDom(): upstream's own url (its
// jsdom options) and a userAgent containing "jsdom". Base UI (and @mui/internal-test-utils) branch
// on `/jsdom/.test(navigator.userAgent)` to skip tests that need real layout and to install a
// headless requestAnimationFrame shim (test/setupVitest.ts). A UA containing "jsdom" makes
// @ctrl/dom exercise exactly the tests and branches the jsdom baseline exercises: no tests,
// assertions or skip conditions are edited. It measures jsdom replacement, not a claim of
// layout-capable browser behaviour.
const USER_AGENT = "Mozilla/5.0 (darwin) ctrl-dom (jsdom-compatible headless)";
const OPTIONS = [`url: 'http://localhost'`, `userAgent: ${JSON.stringify(USER_AGENT)}`];
const component = (dirs: string[]) => dirs.map((dir) => `packages/react/src/${dir}/`);

await runSuite({
  title: "Base UI",
  dir: import.meta.dirname,
  runner: "vitest",
  presets: {
    smoke: [
      "packages/react/src/button/Button.test.tsx",
      "packages/react/src/checkbox/root/CheckboxRoot.test.tsx",
      "packages/react/src/tabs/root/TabsRoot.test.tsx",
      "packages/react/src/select/root/SelectRoot.test.tsx",
      "packages/react/src/field/root/FieldRoot.test.tsx",
      "packages/react/src/form/Form.test.tsx",
    ],
    interactions: component([
      "button",
      "checkbox",
      "radio",
      "switch",
      "tabs",
      "select",
      "menu",
      "dialog",
      "combobox",
      "field",
      "form",
      "number-field",
      "slider",
    ]),
    all: [],
  },
  workers: Math.max(2, Math.floor(availableParallelism() / 2)),
  options: {
    cold: { type: "boolean", default: false },
    "shared-workers": { type: "boolean", default: false },
    profile: { type: "string" },
  },
  usage: "[--cold] [--shared-workers] [--profile DIR]",
  // Shared workers and profiling are experiments: never written over the tracked output.
  label: (flags, preset) =>
    [preset, ...(flags["shared-workers"] ? ["shared-workers"] : []), ...(flags.profile ? ["profile"] : [])].join("-"),
  install: (ctx) =>
    pnpmInstall(ctx, [
      "--filter",
      "@base-ui/react...",
      "--filter",
      "@base-ui/utils...",
      "--filter",
      "@base-ui/monorepo",
      "--filter",
      "@base-ui/monorepo-tests",
    ]),
  bin: "node_modules/vitest/vitest.mjs",
  versions: [
    "vitest",
    "vite",
    "react",
    "react-dom",
    "jsdom",
    "@testing-library/react",
    "@testing-library/dom",
    "@testing-library/user-event",
    "@testing-library/jest-dom",
    "@mui/internal-test-utils",
  ],
  versionsFrom: ["packages/react", "."],
  releaseFrom: ["packages/react"],
  prepare(ctx) {
    prepareVitest(ctx);
    if (ctx.flags.profile) {
      copyFileSync(join(import.meta.dirname, "profile-environment.ts"), join(ctx.harness, "profile-environment.ts"));
      mkdirSync(resolve(ctx.flags.profile as string), { recursive: true });
    }
  },
  command(ctx) {
    const config = join(ctx.harness, `${ctx.mode}.config.mts`);
    writeFileSync(config, wrapper(ctx));
    return {
      argv: [
        join(ctx.checkout, "node_modules/vitest/vitest.mjs"),
        "run",
        "--config",
        config,
        "--project",
        "@base-ui/react",
        // Vitest 5 caches transformed modules on disk. Transforms embed resolved import ids, and
        // the modes resolve @testing-library/* differently, so every mode gets its own cache
        // (--cold disables it: slower, but every resolution is recorded).
        ...(ctx.flags.cold
          ? ["--no-fsModuleCache"]
          : ["--fsModuleCachePath", join(ctx.checkout, "node_modules/.vitest-cache-ctrl-dom", ctx.mode)]),
        ...(SENTRY_REPORTER ? ["--reporter", "@ctrl/sentry-tests/vitest"] : []),
      ],
      env: {
        VITEST_ENV: "jsdom",
        TZ: "UTC",
        CTRL_DOM_DOWNSTREAM_USER_AGENT: USER_AGENT,
        ...(ctx.flags.profile ? { CTRL_DOM_DOWNSTREAM_PROFILE: resolve(ctx.flags.profile as string) } : {}),
      },
    };
  },
  bucket(file) {
    const m = /packages\/react\/src\/([^/]+)\//.exec(file);
    return m ? m[1] : file.includes("packages/react/test/") ? "(test utils)" : "(other)";
  },
  describe: (ctx) => [
    ...describeVitest(ctx, OPTIONS.join(", ")),
    ...(ctx.flags["shared-workers"]
      ? ["- **--shared-workers**: ctrl-dom-full runs with `sharedWorkers: true` (an experiment)"]
      : []),
    ...(ctx.flags.profile ? [`- **--profile**: a CPU profile per ctrl-dom worker in \`${ctx.flags.profile}\``] : []),
    ...(ctx.flags.cold ? [] : ["- resolutions are recorded on module cache misses only (--cold records all)"]),
  ],
});

/** Upstream's vitest.config.mts with the @base-ui/react project, for one mode. */
function wrapper(ctx: ModeContext): string {
  const shared = ctx.full && ctx.allShims && ctx.flags["shared-workers"];
  const plugin = ctrlDomPlugin(ctx, [...OPTIONS, ...(shared ? ["sharedWorkers: true"] : [])]);
  // @mui/internal-test-utils imports @testing-library/react|user-event itself: inline it so those
  // imports go through the aliases (externalized, Node would load the stock copies next to it).
  const inline = ctx.full ? ["/@mui\\/internal-test-utils/", ...shimInline(ctx)] : [];
  // Upstream names jsdom, which ctrlDom() leaves alone: the name it answers for (or, with
  // --profile, the wrapper around it).
  const environment = ctx.flags.profile ? JSON.stringify(join(ctx.harness, "profile-environment.ts")) : "'ctrl-dom'";
  return `// Generated by downstream/base-ui/run.ts for mode ${ctx.mode}: upstream's configs, unmodified, wrapped.
import { mergeConfig } from 'vitest/config';
${vitestImports(ctx)}
import upstreamRoot from '../vitest.config.mts';
import upstreamProject from '../packages/react/vitest.config.mts';

const project = mergeConfig(upstreamProject, {
  root: ${JSON.stringify(join(ctx.checkout, "packages/react"))},
  plugins: [${plugin ? `${plugin}, ` : ""}receipts()],
  resolve: {
    ${shimAliases(ctx)}
    // Exactly one React (and one Vitest).
    dedupe: ['react', 'react-dom', 'react/jsx-runtime', 'react/jsx-dev-runtime', 'react-dom/client', 'vitest'],
  },
  server: { fs: { allow: [${JSON.stringify(ctx.checkout)}] } },
  test: {
    name: '@base-ui/react',
    ${ctx.ctrlDom ? `environment: ${environment},` : ""}
    ${inline.length ? `server: { deps: { inline: [${inline.join(", ")}] } },` : ""}
    ${SENTRY_REPORTER ? "runner: '@ctrl/sentry-tests/vitest-runner'," : ""}
  },
});
project.test.setupFiles = [${JSON.stringify(vitestProbe(ctx))}, ...(project.test.setupFiles ?? [])];

export default { ...upstreamRoot, root: ${JSON.stringify(ctx.checkout)}, test: { ...upstreamRoot.test, projects: [project] } };
`;
}
