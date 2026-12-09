// Measurement-only subclassing shared by every mode's environment (identical in all modes):
//   - per-file environment setup time: constructor + setup() of the environment;
//   - per-file teardown time;
//   - worker memory after each file's teardown (RSS, heap used; with run.ts --gc the heap is sampled
//     after a full GC, the leak signal), with the file's index within its worker;
// appended to $CTRL_DOM_DOWNSTREAM_OUT/workers/<pid>.jsonl. Nothing here changes behaviour except
// the optional GC (enabled for every mode alike).
"use strict";
const fs = require("node:fs");
const path = require("node:path");

const out = process.env.CTRL_DOM_DOWNSTREAM_OUT;
const checkout = process.env.CTRL_DOM_DOWNSTREAM_CHECKOUT;
// node --expose-gc (run.ts --gc); workers inherit the flag.
const gc = globalThis.gc;
let fileIndex = 0;

function record(entry) {
  fs.mkdirSync(path.join(out, "workers"), { recursive: true });
  fs.appendFileSync(path.join(out, "workers", `${process.pid}.jsonl`), JSON.stringify(entry) + "\n");
}

function instrument(Base) {
  return class InstrumentedEnvironment extends Base {
    constructor(config, context) {
      const start = performance.now();
      super(config, context);
      this.__ctrlDomTiming = {
        start,
        constructed: performance.now(),
        testPath: path.relative(checkout, context.testPath),
      };
    }

    async setup() {
      const t = performance.now();
      await super.setup();
      const now = performance.now();
      this.__ctrlDomTiming.setupMs = now - this.__ctrlDomTiming.start;
      this.__ctrlDomTiming.setupOnlyMs = now - t;
      this.__ctrlDomTiming.setupDone = now;
    }

    async teardown() {
      const timing = this.__ctrlDomTiming;
      const t = performance.now();
      await super.teardown();
      const tornDown = performance.now();
      gc?.();
      const mem = process.memoryUsage();
      record({
        pid: process.pid,
        worker: process.env.JEST_WORKER_ID ?? null,
        index: fileIndex++,
        file: timing?.testPath,
        envSetupMs: timing?.setupMs,
        runMs: timing?.setupDone ? t - timing.setupDone : null,
        teardownMs: tornDown - t,
        rss: mem.rss,
        heapUsed: mem.heapUsed,
        external: mem.external,
        arrayBuffers: mem.arrayBuffers,
        gc: Boolean(gc),
      });
    }
  };
}

module.exports = { instrument };
