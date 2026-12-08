/**
 * Compatibility checks for Testing Library's Async Methods.
 * waitFor — https://testing-library.com/docs/dom-testing-library/api-async/#waitfor
 * waitForElementToBeRemoved — https://testing-library.com/docs/dom-testing-library/api-async/#waitforelementtoberemoved
 * HTML Standard — Timers (waitFor's timeout and interval on the environment's clock):
 *   https://html.spec.whatwg.org/multipage/timers-and-user-prompts.html#timers
 */
import { setImmediate as nextTurn } from "node:timers/promises";
import { afterEach, describe, expect, test, vi } from "vitest";
import { queryAllByTestId, waitFor, waitForElementToBeRemoved } from "../../../src/testing-library/index.ts";

afterEach(() => {
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

function controlPollingClock() {
  vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout", "setInterval", "clearInterval"] });
  // A bound timer omits Vitest's clock marker so waitFor uses its polling and observer path.
  vi.stubGlobal("setTimeout", setTimeout.bind(globalThis));
}

describe("waitFor — https://testing-library.com/docs/dom-testing-library/api-async/#waitfor", () => {
  test("an interval of zero retries a failing callback without a mutation", async () => {
    controlPollingClock();
    const callback = vi
      .fn<() => string>()
      .mockImplementationOnce(() => {
        throw new Error("not ready");
      })
      .mockReturnValue("ready");
    const result = waitFor(callback, { interval: 0, timeout: 100, onTimeout: (error) => error });

    vi.advanceTimersByTime(1);
    const checksAfterFirstTick = callback.mock.calls.length;
    vi.advanceTimersByTime(99);

    await expect(result).resolves.toBe("ready");
    expect(checksAfterFirstTick).toBe(2);
  });
});

describe("waitFor's timeout and interval on the environment's clock — https://testing-library.com/docs/dom-testing-library/api-async/#waitfor, https://html.spec.whatwg.org/multipage/timers-and-user-prompts.html#timers", () => {
  /** Busy-waits `ms` of real time. */
  const stall = (ms: number) => {
    const end = performance.now() + ms;
    while (performance.now() < end);
  };
  /** Throws for the first `failures` calls, then returns "ready". */
  const readyAfter = (failures: number) => {
    const callback = vi.fn<() => string>(() => "ready");
    for (let i = 0; i < failures; i++)
      callback.mockImplementationOnce(() => {
        throw new Error("not ready");
      });
    return callback;
  };

  test("the timeout is set before the interval, as upstream: with interval 50 and timeout 100 it ends the wait before a third check, even when 2 ms of real time pass after the interval is set", async () => {
    const setInterval = globalThis.setInterval;
    vi.stubGlobal("setInterval", (...args: Parameters<typeof setInterval>) => {
      const id = setInterval(...args);
      stall(2);
      return id;
    });
    const callback = readyAfter(2);
    await expect(waitFor(callback, { interval: 50, timeout: 100, onTimeout: (error) => error })).rejects.toThrow(
      "not ready",
    );
    expect(callback).toHaveBeenCalledTimes(2);
  });

  test("interval 1.1 and timeout 1.9 both wait 1 ms: the timeout, set first, ends the wait before the interval's check", async () => {
    const callback = readyAfter(1);
    await expect(waitFor(callback, { interval: 1.1, timeout: 1.9, onTimeout: (error) => error })).rejects.toThrow(
      "not ready",
    );
    expect(callback).toHaveBeenCalledTimes(1);
  });
});

describe("waitForElementToBeRemoved — https://testing-library.com/docs/dom-testing-library/api-async/#waitforelementtoberemoved", () => {
  test("the default timeout expires at exactly 1000 ms on the fake clock", async () => {
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout", "performance"] });
    const element = document.createElement("div");
    const start = performance.now();
    let elapsed: number | undefined;

    await expect(
      waitForElementToBeRemoved(() => element, {
        onTimeout(error) {
          elapsed = performance.now() - start;
          return error;
        },
      }),
    ).rejects.toThrow("Timed out in waitForElementToBeRemoved.");
    expect(elapsed).toBe(1000);
  });

  test("observer delivery resolves the wait only after every matching element is removed", async () => {
    controlPollingClock();
    const container = document.createElement("div");
    container.innerHTML = '<div data-testid="item"></div><div data-testid="item"></div>';
    const query = () => queryAllByTestId(container, "item");
    const [first, second] = query();
    const settled = vi.fn();
    const outcome = waitForElementToBeRemoved(query, {
      container,
      timeout: 100,
      interval: 200,
      onTimeout: (error) => error,
    }).then(
      () => settled(),
      (error: unknown) => settled(error),
    );

    first.id = "mutated";
    await nextTurn();
    const settledAfterAttributeChange = settled.mock.calls.length;

    first.remove();
    await nextTurn();
    const settledAfterPartialRemoval = settled.mock.calls.length;

    second.remove();
    await nextTurn();
    vi.advanceTimersByTime(100);
    await outcome;

    expect(settledAfterAttributeChange).toBe(0);
    expect(settledAfterPartialRemoval).toBe(0);
    expect(settled).toHaveBeenCalledExactlyOnceWith();
  });
});
