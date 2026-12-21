// `pnpm bench:deopts`: fail when optimized code of ours keeps bailing out. Timings hide a deopt loop
// until it is large, so this reads V8's own trace instead.
//
//   pnpm bench:deopts                             every React and DOM workload, against the built dist/
//   pnpm bench:deopts --workloads react/,dom/svg  ids or id prefixes (comma separated)
//
// One bailout per site is how V8 learns a new shape. A site that bails out again after warmup is
// recompiled each time with feedback that does not settle: usually a field added after construction,
// a field holding two types, or one helper fed many shapes. Bailouts in React and Node are ignored.
// No timing is taken, so workloads run in parallel.

import { spawn } from "node:child_process";
import { readFileSync } from "node:fs";
import { availableParallelism } from "node:os";
import { fileURLToPath } from "node:url";
import { parseArgs } from "node:util";
import type { AnyWorkload } from "./workloads/types.ts";
import { allWorkloads } from "./workloads/index.ts";

const { values: flags } = parseArgs({
  options: {
    workloads: { type: "string" },
    iterations: { type: "string", default: "80" },
    warmup: { type: "string", default: "80" },
  },
});

const BAILOUT_RE = /bailout \(kind: [^,]+, reason: (.*?)\): begin\. deoptimizing \S+ <JSFunction ([^<]*?) ?<([^>]*)>/;
const POSITION_RE = /;;; deoptimize at <([^>]+):(\d+):(\d+)>/;
const OURS = "/packages/dom/dist/";

const patterns = flags.workloads?.split(",").filter(Boolean);
const queue = allWorkloads.filter(
  (w) => w.kind !== "startup" && (!patterns || patterns.some((p) => w.id.startsWith(p))),
);
if (queue.length === 0) throw new Error(`--workloads ${flags.workloads}: no workload matches`);

/** Bundles are minified, so show the code at the bailout next to the function's name. */
function excerpt(url: string, line: number, column: number): string {
  const code = readFileSync(fileURLToPath(url.startsWith("file:") ? url : `file://${url}`), "utf8").split("\n")[
    line - 1
  ];
  return `${code.slice(Math.max(0, column - 50), column - 1)}⟦${code.slice(column - 1, column + 30)}`;
}

async function repeatedBailouts(w: AnyWorkload): Promise<string[]> {
  const config = w.kind === "react" ? "ctrl-dom-full" : "ctrl-dom";
  const child = spawn(
    process.execPath,
    // oxfmt-ignore
    ["--trace-deopt-verbose", "--trace-file-names", "--no-warnings", "worker.ts", w.id, config, flags.iterations, flags.warmup],
    { cwd: import.meta.dirname, stdio: ["ignore", "pipe", "inherit"] },
  );
  const chunks: Buffer[] = [];
  for await (const chunk of child.stdout) chunks.push(chunk);
  const out = Buffer.concat(chunks).toString();
  const result = out.split("\n").findLast((l) => l.startsWith("@@RESULT "));
  if (!result?.startsWith('@@RESULT {"ok":true')) throw new Error(`${w.id}: ${result ?? "worker printed no result"}`);

  const sites = new Map<string, number>();
  for (const trace of out.slice(out.indexOf("@@WARM")).split("[bailout").slice(1)) {
    const bailout = BAILOUT_RE.exec(`bailout${trace}`);
    if (!bailout?.[3].includes(OURS)) continue;
    const at = POSITION_RE.exec(trace);
    const where = at === null ? "" : `\n      ${excerpt(at[1], Number(at[2]), Number(at[3]))}`;
    const site = `${bailout[2] || "(anonymous)"}: ${bailout[1]}${where}`;
    sites.set(site, (sites.get(site) ?? 0) + 1);
  }
  return [...sites].filter(([, n]) => n > 1).map(([site, n]) => `  ${n}× ${site}`);
}

const total = queue.length;
let failed = 0;
await Promise.all(
  Array.from({ length: Math.min(8, availableParallelism()) }, async () => {
    for (let w = queue.shift(); w !== undefined; w = queue.shift()) {
      const repeated = await repeatedBailouts(w);
      if (repeated.length === 0) continue;
      failed++;
      console.log(`${w.id}\n${repeated.join("\n")}`);
    }
  }),
);
console.log(`${total - failed} of ${total} workloads settle after warmup`);
process.exitCode = failed === 0 ? 0 : 1;
