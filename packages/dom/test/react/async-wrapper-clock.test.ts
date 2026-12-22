// @vitest-environment node
/**
 * The React Testing Library asyncWrapper drain (upstream's `setTimeout(resolve, 0)` after every
 * waitFor, findBy* and user-event call) with a clock owned by each test: where the drain ends
 * relative to the page's timers and immediates.
 *
 * Specs:
 *   HTML Standard — Timers: https://html.spec.whatwg.org/multipage/timers-and-user-prompts.html#timers
 *   HTML Standard — Event loop processing model:
 *     https://html.spec.whatwg.org/multipage/webappapis.html#event-loop-processing-model
 */
import { describe, expect, onTestFinished, test, vi } from "vitest";
import { VirtualClock, installClock } from "@ctrl/dom/internal";
import { getConfig } from "@ctrl/dom/react/pure";

/** A skipping (or real-time) clock on the global, with its setTimeout spied on. */
function installSpiedClock(skip: boolean) {
  const clock = new VirtualClock({ skip });
  const installed = installClock(clock, globalThis as unknown as Record<PropertyKey, unknown>);
  onTestFinished(() => installed.uninstall());
  const original = globalThis.setTimeout;
  const timer = vi.fn(original);
  // Preserve the clock's timer marker, as user-event's timer observer does.
  Object.defineProperties(timer, Object.getOwnPropertyDescriptors(original));
  Object.defineProperty(globalThis, "setTimeout", { value: timer });
  return { clock, timer };
}

/** installSpiedClock, with the loop idle as far as the clock can tell whatever the runner has in flight. */
function setupClock(skip: boolean) {
  const spied = installSpiedClock(skip);
  const busy = vi.spyOn(spied.clock, "busy").mockReturnValue(null);
  onTestFinished(() => busy.mockRestore());
  return spied;
}

/** Busy-waits `ms` of real time. */
const stall = (ms: number) => {
  const end = performance.now() + ms;
  while (performance.now() < end);
};

describe("asyncWrapper's drain — https://html.spec.whatwg.org/multipage/timers-and-user-prompts.html#timers, https://html.spec.whatwg.org/multipage/webappapis.html#event-loop-processing-model", () => {
  test("an idle skipping clock advances one millisecond without scheduling a timer: skipped, less what passed in real time when the drain took a real turn", async () => {
    const { clock, timer } = setupClock(true);
    const before = clock.now();
    await getConfig().asyncWrapper(async () => {});
    expect(timer).not.toHaveBeenCalled();
    expect(clock.now() - before).toBeGreaterThanOrEqual(1);
    expect(clock.skipped).toBeLessThanOrEqual(1);
  });

  test("without a global setImmediate (Jest, as under jsdom) it still schedules no timer", async () => {
    const { clock, timer } = setupClock(true);
    vi.stubGlobal("setImmediate", undefined);
    onTestFinished(() => void vi.unstubAllGlobals());
    const before = clock.now();
    await getConfig().asyncWrapper(async () => {});
    expect(timer).not.toHaveBeenCalled();
    expect(clock.now() - before).toBeGreaterThanOrEqual(1);
  });

  test.each([
    ["skipping", true],
    ["non-skipping", false],
  ])("a queued 0 ms timer on the %s clock runs before the drain resolves", async (_mode, skip) => {
    const { timer } = setupClock(skip);
    const order: string[] = [];
    setTimeout(() => order.push("timer"), 0);
    await getConfig().asyncWrapper(async () => {});
    order.push("drained");
    expect(order).toEqual(["timer", "drained"]);
    // The app's timer and the drain's own 0 ms timer.
    expect(timer).toHaveBeenCalledTimes(2);
  });

  test("an immediate queued before the drain (React's passive effects) runs first, and no timer is scheduled though it queues another", async () => {
    const { timer } = installSpiedClock(true);
    const order: string[] = [];
    setImmediate(() => {
      order.push("passive effects");
      setImmediate(() => order.push("queued by them"));
    });
    await getConfig().asyncWrapper(async () => {});
    order.push("drained");
    expect(order[0]).toBe("passive effects");
    expect(timer).not.toHaveBeenCalled();
  });

  test("a 0 ms timer set by the immediate the drain waits behind, which then works 3 ms and queues another, runs after the drain and before that other immediate: the drain's own 0 ms timer order", async () => {
    const { timer } = installSpiedClock(true);
    const order: string[] = [];
    setImmediate(() => {
      order.push("immediate");
      setTimeout(() => order.push("timer"), 0);
      stall(3);
      setImmediate(() => order.push("next immediate"));
    });
    await getConfig().asyncWrapper(async () => {});
    order.push("drained");
    await new Promise<void>((resolve) => setTimeout(resolve, 5));
    expect(order).toEqual(["immediate", "drained", "timer", "next immediate"]);
    // The app's timer and the test's own: none for the drain.
    expect(timer).toHaveBeenCalledTimes(2);
  });
});
