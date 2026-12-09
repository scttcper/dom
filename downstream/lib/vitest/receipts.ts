// Vite plugin for the Vitest suites' wrapper configs: records module resolutions in
// $CTRL_DOM_DOWNSTREAM_OUT/modules.jsonl, once per process (lib/runner.ts checks them):
//   - react: where react and react-dom modules resolve;
//   - workspace: a module resolved into this repository outside the checkout (our sources instead
//     of the installed package);
//   - stock: in ctrl-dom-full, a stock Testing Library module of a package --shims substitutes.
// It runs after Vite's aliases (ctrlDom()'s rewrites arrive as @ctrl/dom/* specifiers). Vitest's
// on-disk module cache skips resolution for modules it has cached.
import { appendFileSync } from "node:fs";
import { join } from "node:path";

export function receipts() {
  const env = process.env;
  const repo = `${env.CTRL_DOM_DOWNSTREAM_REPO}/`;
  const checkout = `${env.CTRL_DOM_DOWNSTREAM_CHECKOUT}/`;
  const shims = env.CTRL_DOM_DOWNSTREAM_SHIMS!.split(",").filter(Boolean);
  const seen = new Set<string>();
  const record = (kind: string, request: string, id: string) => {
    const line = JSON.stringify({ kind, request, id });
    if (seen.has(line)) return;
    seen.add(line);
    appendFileSync(join(env.CTRL_DOM_DOWNSTREAM_OUT!, "modules.jsonl"), line + "\n");
  };
  return {
    name: "ctrl-dom-downstream-receipts",
    enforce: "pre" as const,
    async resolveId(this: any, source: string, importer: string | undefined, options: any) {
      const resolved = await this.resolve(source, importer, { ...options, skipSelf: true });
      const id: string | undefined = resolved?.id.split("?")[0];
      if (id === undefined) return resolved;
      const react = /^(.*\/node_modules\/(?:react|react-dom))\//.exec(id);
      if (react) record("react", "", `${react[1]}/`);
      if (id.startsWith(repo) && !id.startsWith(checkout)) record("workspace", source, id);
      const stock = /\/node_modules\/@testing-library\/(react|dom|user-event|jest-dom)\//.exec(id);
      if (stock && shims.includes(stock[1])) record("stock", source, id);
      return resolved;
    },
  };
}
