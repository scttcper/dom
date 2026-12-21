#!/usr/bin/env node
// Sentry downstream suite: getsentry/sentry's real frontend Jest suite (unmodified specs, upstream
// setup, Jest, SWC and resolver) on jsdom (upstream's @sentry/jest-environment composition),
// ctrl-dom and ctrl-dom-full (../lib/runner.ts), each with per-file worker memory samples
// (harness/instrument.cjs). ctrl-dom-nohacks, an experiment run only when asked for, is
// ctrl-dom-full with upstream's jsdom-only speed hacks undone (harness/nohacks.ts). See README.md.
//
//   node downstream/sentry/run.ts [--install] [--preset smoke|perf|components|views|all | --files a,b]
//        [--gc] [--shard i/n] [--help]

import { copyFileSync, existsSync, readdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { jestSettings, prepareJest } from "../lib/jest.ts";
import {
  SENTRY_REPORTER,
  median,
  mib,
  pnpmInstall,
  readJsonl,
  runSuite,
  type Context,
  type ModeContext,
  type ModeRun,
} from "../lib/runner.ts";

/** One test file's environment and memory, after its teardown (harness/instrument.cjs). */
interface WorkerSample {
  pid: number;
  index: number;
  envSetupMs: number;
  rss: number;
  heapUsed: number;
}

await runSuite({
  title: "Sentry",
  dir: import.meta.dirname,
  runner: "jest",
  presets: {
    // Component-heavy files: menus, selects, forms, modal, tabs, overlays, tables, search, dates.
    smoke: [
      "static/app/components/core/dropdownMenu/dropdownMenu.spec.tsx",
      "static/app/components/core/compactSelect/compactSelect.spec.tsx",
      "static/app/components/core/tabs/tabs.spec.tsx",
      "static/app/components/core/overlayTrigger.spec.tsx",
      "static/app/components/core/form/autoSaveForm.spec.tsx",
      "static/app/components/forms/formField/index.spec.tsx",
      "static/app/components/forms/controls/radioGroup.spec.tsx",
      "static/app/components/forms/fields/sentryProjectSelectorField.spec.tsx",
      "static/app/components/tables/dataGrid/index.spec.tsx",
      "static/app/components/core/table/table.spec.tsx",
      "static/app/components/searchQueryBuilder/index.spec.tsx",
      "static/app/components/timeRangeSelector/index.spec.tsx",
    ],
    // Fast iteration set (~40 s/mode at --workers 4): chosen from the full-suite reports of
    // 2026-10-23 among files passing in jsdom, ctrl-dom and ctrl-dom-full with and without time
    // skipping. The 9 slowest on jsdom (they set wall time; searchQueryBuilder is left to smoke),
    // files spread evenly over the duration distribution (per-file overhead dominates the small
    // ones), and the ones that gained most from idle time skipping. Use full runs for checkpoints.
    perf: [
      "static/app/views/authV2/oauthAuthorize/authentication.spec.tsx", // slowest
      "static/app/views/authV2/oauthAuthorize/index.spec.tsx", // slowest
      "static/app/views/investigations/detail/index.spec.tsx", // slowest
      "static/app/views/dashboards/detail.spec.tsx", // slowest
      "static/app/views/issueList/overview.spec.tsx", // slowest
      "static/app/views/seerWorkflows/overview/index.spec.tsx", // slowest
      "static/app/views/navigation/commandPaletteGlobalActions.spec.tsx", // slowest
      "static/gsAdmin/views/customerDetails.spec.tsx", // slowest
      "static/app/views/explore/metrics/metricsTab.spec.tsx", // slowest
      "static/app/views/issueDetails/activitySection/index.spec.tsx", // spread
      "static/app/views/issueDetails/sidebar/metricDetectorTriggeredSection.spec.tsx", // spread
      "static/app/components/notificationActions/notificationActionManager.spec.tsx", // skip-sensitive
      "static/app/components/events/featureFlags/eventFeatureFlagDrawer.spec.tsx", // skip-sensitive
      "static/app/views/dashboards/widgetBuilder/hooks/useTraceMetricsVisualizeModeState.spec.tsx", // spread
      "static/app/views/settings/account/accountSecurity/index.spec.tsx", // skip-sensitive
      "static/app/views/issueDetails/eventGraph.spec.tsx", // skip-sensitive
      "static/app/views/seer/markdown/embeds/components/conversationsQuery.spec.tsx", // spread
      "static/app/views/issueList/noGroupsHandler/index.spec.tsx", // spread
      "static/app/views/settings/projectIssueGrouping/index.spec.tsx", // spread
      "static/app/utils/useTeamsById.spec.tsx", // spread
      "static/app/views/dashboards/revisionListItem.spec.tsx", // spread
      "static/app/views/dashboards/widgetCard/hooks/useTraceMetricsWidgetQuery.spec.tsx", // spread
      "static/app/views/explore/replays/detail/errorList/useErrorFilters.spec.tsx", // spread
      "static/app/views/dashboards/datasetConfig/errors.spec.tsx", // spread
      "static/app/views/settings/organizationIntegrations/installedIntegration.spec.tsx", // spread
      "static/app/views/detectors/components/forms/metric/useInitialMetricDetectorFormData.spec.tsx", // spread
      "static/app/components/arithmeticBuilder/conditionalFilter/conditionalFilterAutocomplete.spec.tsx", // spread
      "static/gsAdmin/views/instanceLevelOAuth/instanceLevelOAuth.spec.tsx", // spread
      "static/app/views/projectInstall/gettingStarted.spec.tsx", // spread
      "static/app/views/explore/metrics/parseAggregateExpression.spec.tsx", // spread
      "static/app/views/dashboards/widgetBuilder/issueWidget/utils.spec.tsx", // spread
      "static/app/views/dashboards/utils/transformTimeSeriesResponse.spec.tsx", // spread
      "static/app/views/insights/common/utils/getAlertsUrl.spec.tsx", // spread
      "static/app/utils/replays/playback/providers/replayPlayerPluginsContextProvider.spec.tsx", // spread
      "static/app/views/performance/traceDetails/traceRenderers/traceViewCalculations.spec.tsx", // spread
      "tests/js/sentry-test/snapshots/snapshotScenarios.spec.ts", // spread
      "static/app/utils/profiling/colors/utils.spec.tsx", // spread
    ],
    components: ["static/app/components/"],
    views: [
      "static/app/views/issueDetails/",
      "static/app/views/issueList/",
      "static/app/views/discover/",
      "static/app/views/automations/",
      "static/app/views/alerts/",
      "static/app/views/projectDetail/",
      "static/app/views/organizationStats/",
      "static/app/views/navigation/",
      "static/app/views/authV2/",
    ],
    all: [],
  },
  extraModes: ["ctrl-dom-nohacks"],
  workers: 6,
  options: {
    gc: { type: "boolean", default: false },
    shard: { type: "string" },
  },
  usage: "[--gc] [--shard i/n]",
  label: (flags, preset) =>
    `${preset}${flags.shard ? `-shard${(flags.shard as string).replace("/", "of")}` : ""}${flags.gc ? "-gc" : ""}`,
  // Upstream's package.json has no packageManager: manifest.json names the pnpm its CI uses.
  install: (ctx) => pnpmInstall(ctx, [], ctx.manifest.packageManager as string),
  bin: "node_modules/jest/bin/jest.js",
  versions: [
    "jest",
    "jsdom",
    "react",
    "react-dom",
    "@swc/jest",
    "@testing-library/react",
    "@testing-library/dom",
    "@testing-library/user-event",
    "@testing-library/jest-dom",
    "@sentry/jest-environment",
    "@floating-ui/react-dom",
  ],
  versionsFrom: ["tests/js", "."],
  releaseFrom: ["tests/js"],
  // Next to upstream's own jest-environment.cjs: the harness resolves what Sentry's tests/js does.
  harnessIn: "tests/js",
  prepare(ctx) {
    prepareJest(ctx);
    for (const file of readdirSync(join(import.meta.dirname, "harness")))
      copyFileSync(join(import.meta.dirname, "harness", file), join(ctx.harness, file));
  },
  command(ctx) {
    const config = join(ctx.harness, `${ctx.mode}.config.mjs`);
    writeFileSync(config, wrapper(ctx));
    return {
      argv: [
        // Workers inherit execArgv, so --expose-gc reaches them (harness/instrument.cjs).
        ...(ctx.flags.gc ? ["--expose-gc"] : []),
        // Upstream's launcher: NODE_ENV, TZ and its unhandled-rejection policy, then Jest.
        join(ctx.checkout, "tests/js/bin/test.mjs"),
        "--config",
        config,
        ...(ctx.flags.shard ? ["--shard", ctx.flags.shard as string] : []),
      ],
      env: {
        // Upstream's CI code paths. Without GITHUB_ACTIONS its launcher (scripts/jestLimits.js) lowers
        // --maxWorkers to what the machine's memory allows and caps each worker's heap at 2 GB.
        CI: "true",
        GITHUB_ACTIONS: "true",
        CTRL_DOM_DOWNSTREAM_RESOLVER: join(ctx.checkout, "tests/js/jestWorkspaceResolver.cjs"),
      },
    };
  },
  bucket(file) {
    const m = /^static\/(app|gsApp|gsAdmin)\/(components|views|utils|stores|actionCreators|[^/]+)\/([^/]+)/.exec(file);
    if (m) return m[2] === "components" || m[2] === "views" ? `${m[1]}/${m[2]}/${m[3]}` : `${m[1]}/${m[2]}`;
    return file.split("/").slice(0, 2).join("/");
  },
  describe: (ctx) => [
    '- ctrl-dom: `@ctrl/dom-jest-environment` composed like upstream\'s jsdom environment (harness/env-ctrl-dom.cjs); ctrl-dom-full: plus `preset: "@ctrl/dom"`',
    "- ctrl-dom-nohacks (an **experiment**): ctrl-dom-full plus harness/nohacks.ts undoing upstream's getComputedStyle, Floating UI and IntersectionObserver hacks",
    `- CI=true (upstream's CI code paths); ${ctx.flags.gc ? "**heap sampled after a forced GC per file (--gc; timings include the GCs)**" : "no forced GC"}${ctx.flags.shard ? `; shard ${ctx.flags.shard}` : ""}`,
  ],
  collect: (ctx) => {
    const dir = join(ctx.out, "workers");
    return existsSync(dir) ? readdirSync(dir).flatMap((file) => readJsonl(join(dir, file)) as WorkerSample[]) : [];
  },
  report: (ctx, runs) => workerMemory(ctx, runs),
});

/** Upstream's root jest.config.mjs, for one mode. */
function wrapper(ctx: ModeContext): string {
  const nohacks = ctx.mode === "ctrl-dom-nohacks";
  return `// Generated by downstream/sentry/run.ts for mode ${ctx.mode}: upstream's Jest config, unmodified, wrapped.
import upstream from '../../../jest.config.mjs';
const { testEnvironment, resolver, ...base } = upstream;
export default {
  ...base,
  // Upstream names its own composition of jsdom (tests/js/sentry-test/jest-environment.cjs); the
  // ctrl-dom modes compose @ctrl/dom-jest-environment the same way.
  ${jestSettings(ctx, "base", JSON.stringify(join(ctx.harness, "env-jsdom.cjs")), {
    ctrlDomEnvironment: join(ctx.harness, "env-ctrl-dom.cjs"),
    after: nohacks ? [join(ctx.harness, "nohacks.ts")] : [],
  })}
  ${nohacks ? `setupFiles: [${JSON.stringify(join(ctx.harness, "stash.cjs"))}, ...base.setupFiles],` : ""}
  // Upstream leaves node_modules/.pnpm/ (where a pnpm install of @ctrl/dom lands) untransformed;
  // downstream/release.ts installs into node_modules/.ctrl-dom/, which upstream's pattern does not
  // cover. Without this SWC would recompile @ctrl/dom's bundles, which no user pays.
  transformIgnorePatterns: [...base.transformIgnorePatterns${ctx.ctrlDom ? ", '/node_modules/\\\\.ctrl-dom/'" : ""}],
  testEnvironmentOptions: {
    ...base.testEnvironmentOptions,
    // Sentry's environment is built on a newer jsdom than jest-environment-jsdom 30's (which
    // @ctrl/dom-jest-environment otherwise defaults to: jsdom 26, no PointerEvent).
    compat: 'jsdom',
    // Local harness: never send telemetry.
    sentryConfig: { ...base.testEnvironmentOptions?.sentryConfig, init: { ...base.testEnvironmentOptions?.sentryConfig?.init, dsn: false } },
  },
  ${
    SENTRY_REPORTER
      ? "// CTRL_DOM_SENTRY_REPORTER=1: @ctrl/sentry-tests' reporter and runner, sending to SENTRY_DSN / SENTRY_SPOTLIGHT.\n  reporters: ['default', '@ctrl/sentry-tests/jest'],\n  testRunner: '@ctrl/sentry-tests/jest-runner',"
      : "reporters: ['default'],"
  }
};
`;
}

/** Per-worker memory growth across test files and environment setup time, per mode. */
function workerMemory(ctx: Context, runs: ModeRun[]): string[] {
  const md = [
    "## Jest worker memory across files",
    "",
    `Sampled after each test file's environment teardown in every worker (${ctx.flags.gc ? "after a forced full GC" : "no forced GC, so heap numbers include garbage"}). Slope: least-squares growth per file over each worker's files (first file excluded), median across workers. Upstream sets no \`workerIdleMemoryLimit\`.`,
    "",
    "| mode | workers | files/worker | env setup/file (median, p95) | heap after 1st file | heap after last file | heap growth/file | RSS growth/file | max worker RSS |",
    "| --- | --: | --: | --: | --: | --: | --: | --: | --: |",
  ];
  for (const run of runs) {
    const samples = run.extra as WorkerSample[];
    if (!samples.length) continue;
    const byPid = Map.groupBy(samples, (s) => s.pid);
    const slopes: number[] = [];
    const rssSlopes: number[] = [];
    const firsts: number[] = [];
    const lasts: number[] = [];
    for (const list of byPid.values()) {
      list.sort((a, b) => a.index - b.index);
      // Skip the first file (module graph warm-up) when there is enough data.
      const steady = list.length > 4 ? list.slice(1) : list;
      if (steady.length >= 3) {
        slopes.push(slope(steady.map((s) => s.heapUsed)));
        rssSlopes.push(slope(steady.map((s) => s.rss)));
      }
      firsts.push(list[0].heapUsed);
      lasts.push(list.at(-1)!.heapUsed);
    }
    const setup = samples.map((s) => s.envSetupMs).sort((a, b) => a - b);
    const p95 = setup[Math.min(setup.length - 1, Math.floor(0.95 * setup.length))];
    md.push(
      `| ${run.mode} | ${byPid.size} | ${median([...byPid.values()].map((l) => l.length))} | ${median(setup).toFixed(0)} ms, ${p95.toFixed(0)} ms | ${mib(median(firsts))} | ${mib(median(lasts))} | ${(median(slopes) / 2 ** 20).toFixed(2)} MiB | ${(median(rssSlopes) / 2 ** 20).toFixed(2)} MiB | ${mib(Math.max(...samples.map((s) => s.rss)))} |`,
    );
  }
  md.push("");
  return md;
}

/** Least-squares slope of `ys` over their index. */
function slope(ys: number[]): number {
  const mx = (ys.length - 1) / 2;
  const my = ys.reduce((a, b) => a + b, 0) / ys.length;
  let num = 0;
  let den = 0;
  for (let i = 0; i < ys.length; i++) {
    num += (i - mx) * (ys[i] - my);
    den += (i - mx) ** 2;
  }
  return num / den;
}
