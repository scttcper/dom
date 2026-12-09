// Vitest environment for the Base UI runner's `--profile DIR`: the installed
// `@ctrl/dom/vitest-environment` with the options the ctrlDom() plugin passes (url, userAgent), plus
// a CPU profile of each worker from environment setup to teardown (Vitest ends its workers before
// `--cpu-prof` would write one). run.ts copies it into the checkout's `.ctrl-dom-harness/`, so the
// import below resolves to the published package, never this workspace's sources.

import { writeFileSync } from "node:fs";
import { Session } from "node:inspector/promises";
import { join } from "node:path";
import stock from "@ctrl/dom/vitest-environment";

export default {
  name: "ctrl-dom-profile",
  viteEnvironment: "client",
  prewarmModules: false,

  async setup(global: object, options: object) {
    const profiler = new Session();
    profiler.connect();
    await profiler.post("Profiler.enable");
    await profiler.post("Profiler.setSamplingInterval", { interval: 250 });
    await profiler.post("Profiler.start");
    const environment = await stock.setup(global as never, options as never);
    return {
      async teardown() {
        await environment.teardown(global as never);
        const { profile } = await profiler.post("Profiler.stop");
        const dir = process.env.CTRL_DOM_DOWNSTREAM_PROFILE!;
        writeFileSync(join(dir, `${process.pid}-${Date.now()}.cpuprofile`), JSON.stringify(profile));
        profiler.disconnect();
      },
    };
  },
};
