// Vitest environment for the Base UI runner's opt-in diagnostics: `--triage` and
// CTRL_DOM_DOWNSTREAM_PROFILE. Every other run (the tracked results among them) uses the ctrlDom()
// plugin's own environment, configured as a user would (run.ts).
//
// run.ts copies this file into the checkout's `.ctrl-dom-harness/` and points `test.environment`
// at the copy, so `@ctrl/dom/vitest-environment` below resolves to the published package installed
// in the checkout, never this workspace's sources. It runs that environment with the options the
// plugin passes (`environmentOptions["ctrl-dom"]`: url, userAgent, compile cache), so the window,
// the virtual clock and error forwarding are what users get, and adds only:
//
//   - the `--triage` shims (`environmentOptions["ctrl-dom-downstream"].triage`);
//   - a CPU profile per worker (CTRL_DOM_DOWNSTREAM_PROFILE=dir);
//   - `globalThis.__ctrlDomDownstream`, so the runner's identity probe can check that the test realm
//     runs on the window this environment created, and record which triage shims patched anything.
//
// The plugin sets up its warm workers only for its own environment, so they are off under this
// one: the opt-ins are diagnostics, not the configuration the results describe.

import { writeFileSync } from "node:fs";
import { Session } from "node:inspector/promises";
import { join } from "node:path";
import stock from "@ctrl/dom/vitest-environment";

interface EnvironmentOptions {
  "ctrl-dom-downstream"?: { triage?: boolean };
  [key: string]: unknown;
}

type Global = Record<PropertyKey, unknown>;

// Triage-only shims (run.ts --triage): work around known blockers that are already filed in
// TRIAGE.md (each with a repro), to see the failures behind them. Every shim reports what it
// had to patch; a shim that patches nothing means the blocker is fixed and it can be deleted.
// Results produced this way are labelled in the report and are NOT compatibility results.
const TRIAGE_TAGS =
  "a abbr area audio b base body br button canvas caption col colgroup data datalist dd del details dialog div dl dt em embed fieldset figure font form frame frameset h1 head hr html i iframe img input ins label legend li link map marquee menu meta meter nav object ol optgroup option output p param picture pre progress q script section select slot source span style table tbody td template textarea tfoot th thead time title tr track u ul video unknown-el".split(
    " ",
  );

const TRIAGE_SHIMS: Record<string, (global: Global, document: any) => { patched: string[]; restore: () => void }> = {
  // repros/html-elements-interface-objects.test.ts
  interfaces(global, document) {
    const patched: string[] = [];
    for (const tag of TRIAGE_TAGS) {
      let ctor: any = document.createElement(tag).constructor;
      while (typeof ctor === "function" && ctor.name && ctor.name !== "Object") {
        if (global[ctor.name] === undefined) {
          Object.defineProperty(global, ctor.name, {
            value: ctor,
            writable: true,
            configurable: true,
            enumerable: false,
          });
          patched.push(ctor.name);
        }
        ctor = Object.getPrototypeOf(ctor);
      }
    }
    return { patched, restore: () => {} };
  },
  // repros/dom-core-node-constants-on-prototype.test.ts
  "node-constants"(global) {
    const Node = global.Node as any;
    const patched: string[] = [];
    for (const key of Object.getOwnPropertyNames(Node)) {
      if (!/^[A-Z_]+$/.test(key) || typeof Node[key] !== "number" || key in Node.prototype) continue;
      Object.defineProperty(Node.prototype, key, { value: Node[key], configurable: true, enumerable: true });
      patched.push(key);
    }
    return { patched, restore: () => patched.forEach((key) => delete Node.prototype[key]) };
  },
};

export default {
  name: "ctrl-dom-downstream",
  viteEnvironment: "client",
  prewarmModules: false,

  async setup(global: Global, options: EnvironmentOptions) {
    // CTRL_DOM_DOWNSTREAM_PROFILE=dir: a CPU profile of each worker from environment setup to
    // teardown (Vitest ends its workers before --cpu-prof would write one).
    const profileDir = process.env.CTRL_DOM_DOWNSTREAM_PROFILE;
    const profiler = profileDir ? new Session() : null;
    if (profiler !== null) {
      profiler.connect();
      await profiler.post("Profiler.enable");
      await profiler.post("Profiler.setSamplingInterval", { interval: 250 });
      await profiler.post("Profiler.start");
    }
    const { "ctrl-dom-downstream": downstream, ...stockOptions } = options ?? {};
    const environment = await stock.setup(global as never, stockOptions as never);
    const document = global.document as { createElement(tag: string): unknown };
    const triageAdded: string[] = [];
    const triageRestores: Array<() => void> = [];
    if (downstream?.triage) {
      for (const [name, shim] of Object.entries(TRIAGE_SHIMS)) {
        const { patched, restore } = shim(global, document);
        if (patched.length) triageAdded.push(`${name}(${patched.length})`);
        triageRestores.push(restore);
      }
    }
    Object.defineProperty(global, "__ctrlDomDownstream", {
      value: { document, triageAdded },
      configurable: true,
      enumerable: false,
      writable: true,
    });
    return {
      async teardown() {
        delete global.__ctrlDomDownstream;
        for (const restore of triageRestores) restore();
        await environment.teardown(global as never);
        if (profiler !== null) {
          const { profile } = await profiler.post("Profiler.stop");
          writeFileSync(join(profileDir!, `${process.pid}-${Date.now()}.cpuprofile`), JSON.stringify(profile));
          profiler.disconnect();
        }
      },
    };
  },
};
