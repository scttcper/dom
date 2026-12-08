import { expect, test, vi } from 'vitest';
import { makeCtrlDomWindow, makeJsdomWindow, observe } from '../src/harness.ts';

test.each([
  ['@ctrl/dom', makeCtrlDomWindow],
  ['jsdom', makeJsdomWindow],
] as const)('observe closes the %s window even if the scenario throws', (_name, makeWindow) => {
  vi.useFakeTimers();
  try {
    const window = makeWindow();
    const callback = vi.fn();
    const observation = observe((w) => {
      w.setTimeout(callback, 0);
      throw new TypeError();
    }, window);
    expect(observation).toEqual({ threw: 'TypeError' });
    vi.runAllTimers();
    expect(callback).not.toHaveBeenCalled();
  } finally {
    vi.useRealTimers();
  }
});
