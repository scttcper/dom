// What the Vitest suites' wrapper configs share. Each ctrl-dom mode is configured as packages/dom's
// README tells users: `ctrlDom()` for the whole stack (ctrl-dom-full), `ctrlDom({ testingLibrary:
// false })` for the DOM alone (ctrl-dom). A --shims subset uses the latter plus ctrlDom()'s own
// aliases for the named packages.
import { copyFileSync } from "node:fs";
import { join } from "node:path";
import type { Context, ModeContext } from "./runner.ts";

/** ctrlDom()'s Testing Library aliases (packages/dom/src/vitest-environment/plugin.ts), per --shims name. */
const ALIASES: Record<string, string> = {
  react: "{ find: /^@testing-library\\/react(\\/.*)?$/, replacement: '@ctrl/dom/react$1' }",
  dom: "{ find: /^@testing-library\\/dom$/, replacement: '@ctrl/dom/testing-library' }",
  "user-event": "{ find: /^@testing-library\\/user-event$/, replacement: '@ctrl/dom/user-event' }",
  "jest-dom": "{ find: /^@testing-library\\/jest-dom(\\/.*)?$/, replacement: '@ctrl/dom/jest-dom$1' }",
};

/** Copies the probe and the resolution recorder next to the generated configs. */
export function prepareVitest(ctx: Context): void {
  for (const file of ["probe.ts", "receipts.ts"])
    copyFileSync(join(import.meta.dirname, "vitest", file), join(ctx.harness, file));
}

/** Imports for a generated config: the recorder (`receipts()`) and, in the ctrl-dom modes, ctrlDom. */
export function vitestImports(ctx: ModeContext): string {
  return [
    "import { receipts } from './receipts.ts';",
    ...(ctx.ctrlDom ? ["import { ctrlDom } from '@ctrl/dom/vitest';"] : []),
  ].join("\n");
}

/** The ctrl-dom modes' `ctrlDom(...)` call with the suite's `options` (null for jsdom). */
export function ctrlDomPlugin(ctx: ModeContext, options: string[] = []): string | null {
  if (!ctx.ctrlDom) return null;
  return `ctrlDom({ ${[...(ctx.full && ctx.allShims ? [] : ["testingLibrary: false"]), ...options].join(", ")} })`;
}

/** `resolve.alias` for a --shims subset in ctrl-dom-full, as an object-literal entry ("" otherwise). */
export function shimAliases(ctx: ModeContext): string {
  return ctx.full && !ctx.allShims ? `alias: [${ctx.shims.map((s) => ALIASES[s]).join(", ")}],` : "";
}

/** How a report names a mode's configuration. */
export function describeVitest(ctx: Context, options = ""): string[] {
  const extra = options ? `, ${options}` : "";
  return [
    `- ctrl-dom: \`ctrlDom({ testingLibrary: false${extra} })\`; ctrl-dom-full: ${
      ctx.allShims
        ? `\`ctrlDom(${options ? `{ ${options} }` : ""})\``
        : `ctrl-dom plus ctrlDom()'s aliases for ${ctx.shims.map((s) => `@testing-library/${s}`).join(", ")}`
    }`,
  ];
}

/**
 * `server.deps.inline` additions: with a --shims subset, the stock Testing Library packages left in
 * place, so their imports of the substituted ones go through the aliases (externalized, Node would
 * load the stock copies next to them).
 */
export function shimInline(ctx: ModeContext): string[] {
  return ctx.full && !ctx.allShims ? ["/@testing-library\\/(react|dom|user-event|jest-dom)\\//"] : [];
}

/** The probe, for the project's setupFiles (first). */
export function vitestProbe(ctx: Context): string {
  return join(ctx.harness, "probe.ts");
}
