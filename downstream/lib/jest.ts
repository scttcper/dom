// What the Jest suites' wrapper configs share. Each ctrl-dom mode is configured as packages/dom's
// README tells Jest users: `testEnvironment: "@ctrl/dom-jest-environment"` (ctrl-dom) or `preset:
// "@ctrl/dom"` (ctrl-dom-full). A --shims subset cannot be the preset, which maps all four: it is
// the environment plus the installed preset's moduleNameMapper entries for the named packages.
import { copyFileSync } from "node:fs";
import { createRequire } from "node:module";
import { join } from "node:path";
import type { Context, ModeContext } from "./runner.ts";

/** Copies the probe and the recording resolver next to the generated configs. */
export function prepareJest(ctx: Context): void {
  for (const file of ["probe.cjs", "resolver.cjs"])
    copyFileSync(join(import.meta.dirname, "jest", file), join(ctx.harness, file));
}

/**
 * The mode's settings, as object-literal source to spread after `upstream` (an expression for
 * upstream's config without its testEnvironment: Jest spreads a config over its preset, so even an
 * undefined key would beat the preset's). `environment` is upstream's testEnvironment, for jsdom.
 * Upstream's own resolver, if any, goes in $CTRL_DOM_DOWNSTREAM_RESOLVER (resolver.cjs wraps it).
 * Options: `moduleNameMapper` entries for the ctrl-dom modes' configs, `ctrlDomEnvironment` in
 * place of "@ctrl/dom-jest-environment" (a composition of it, as upstream composes jsdom), and
 * setup files to run `after` upstream's.
 */
export function jestSettings(
  ctx: ModeContext,
  upstream: string,
  environment: string,
  options: { moduleNameMapper?: Record<string, string>; ctrlDomEnvironment?: string; after?: string[] } = {},
): string {
  const { harness, full, allShims, shims } = ctx;
  const mapper = { ...options.moduleNameMapper, ...(full && !allShims ? presetEntries(ctx) : {}) };
  // setupFilesAfterEnv are resolved before moduleNameMapper applies: name ours directly.
  const jestDom =
    full && shims.includes("jest-dom")
      ? `.map((file) => file.replace(/^@testing-library\\/jest-dom(?=\\/|$)/, '@ctrl/dom/jest-dom'))`
      : "";
  const preset = ctx.ctrlDom && full && allShims;
  const testEnvironment = !ctx.ctrlDom
    ? environment
    : options.ctrlDomEnvironment
      ? JSON.stringify(options.ctrlDomEnvironment)
      : preset
        ? null
        : "'@ctrl/dom-jest-environment'";
  return [
    ...(preset ? ["preset: '@ctrl/dom',"] : []),
    ...(testEnvironment ? [`testEnvironment: ${testEnvironment},`] : []),
    `resolver: ${JSON.stringify(join(harness, "resolver.cjs"))},`,
    `setupFilesAfterEnv: [${JSON.stringify(join(harness, "probe.cjs"))}, ...(${upstream}.setupFilesAfterEnv ?? [])${jestDom}${(options.after ?? []).map((file) => `, ${JSON.stringify(file)}`).join("")}],`,
    `moduleNameMapper: { ...${upstream}.moduleNameMapper, ...${JSON.stringify(mapper)} },`,
    // One cache per mode: the mappings differ.
    `cacheDirectory: ${JSON.stringify(join(ctx.checkout, "node_modules/.cache/jest-ctrl-dom", ctx.mode))},`,
  ].join("\n  ");
}

/** The installed `preset: "@ctrl/dom"`'s moduleNameMapper entries for the --shims packages. */
function presetEntries(ctx: Context): Record<string, string> {
  const { moduleNameMapper } = createRequire(import.meta.url)(join(ctx.installed!.dom, "jest-preset.cjs"));
  return Object.fromEntries(
    Object.entries<string>(moduleNameMapper).filter(([find]) =>
      ctx.shims.includes(/^\^@testing-library\/([a-z-]+)/.exec(find)?.[1] ?? ""),
    ),
  );
}
