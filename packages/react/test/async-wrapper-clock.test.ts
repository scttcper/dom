// @vitest-environment node
/**
 * The React Testing Library asyncWrapper drain with a clock owned by each test.
 */
import { describe, expect, onTestFinished, test, vi } from "vitest";
import { VirtualClock, installClock } from "@ctrl/dom/internal";
import { getConfig } from "@ctrl/dom/react/pure";

function setupClock(skip: boolean) {
  const clock = new VirtualClock({ skip });
  const installed = installClock(clock, globalThis as unknown as Record<PropertyKey, unknown>);
  // Control whether the loop is idle independently of the runner's I/O.
  const busy = vi.spyOn(clock, "busy").mockReturnValue(null);
  onTestFinished(() => {
    busy.mockRestore();
    installed.uninstall();
  });
  const original = globalThis.setTimeout;
  const timer = vi.fn(original);
  // Preserve the clock's timer marker, as user-event's timer observer does.
  Object.defineProperties(timer, Object.getOwnPropertyDescriptors(original));
  Object.defineProperty(globalThis, "setTimeout", { value: timer });
  return { clock, timer };
}

describe("asyncWrapper's drain", () => {
  test("an idle skipping clock advances one millisecond without scheduling a timer", async () => {
    const { clock, timer } = setupClock(true);
    await getConfig().asyncWrapper(async () => {});
    expect(timer).not.toHaveBeenCalled();
    expect(clock.skipped).toBe(1);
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

  test("a queued foreign immediate (React's post-commit passive effects) runs before the drain resolves without scheduling a timer", async () => {
    const clock = new VirtualClock({ skip: true });
    const installed = installClock(clock, globalThis as unknown as Record<PropertyKey, unknown>);
    onTestFinished(() => installed.uninstall());
    const original = globalThis.setTimeout;
    const timer = vi.fn(original);
    Object.defineProperties(timer, Object.getOwnPropertyDescriptors(original));
    Object.defineProperty(globalThis, "setTimeout", { value: timer });

    const order: string[] = [];
    setImmediate(() => order.push("passive-effect"));
    await getConfig().asyncWrapper(async () => {});
    order.push("drained");
    expect(order).toEqual(["passive-effect", "drained"]);
    expect(timer).not.toHaveBeenCalled();
    expect(clock.skipped).toBeGreaterThanOrEqual(1);
  });
});
