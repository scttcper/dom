/**
 * Downstream repro (Sentry: components/seer/markdown/embeds/components/issuesQuery.spec.tsx
 * "issues query embed renders matching issues in a collapsible block"; ctrl-dom-full only, about
 * two warm runs in three, never on a cold one).
 *
 * The test awaits `findByRole('button', {name: 'Related issues'})`, then
 * `findByText('JAVASCRIPT-991')`. The embed renders the query token `JAVASCRIPT-991` first; about
 * 13 ms later a TanStack Query notification (`setTimeout(0)`) renders the issue row, which shows the
 * same short ID. `findByText` only resolves while there is one match: started after the row, it
 * retries "Found multiple elements" on every 50 ms interval until Jest's 5 s test timeout (also on
 * the virtual clock, so the run still takes under 2 s) beats its own 10 s.
 *
 * Which side of the row `findByRole` returns on is decided by Testing Library's asyncWrapper drain:
 * - Stock @testing-library/react 16.3: `await new Promise(r => setTimeout(r, 0))`. That timer is
 *   scheduled before the notification's, so it fires first ((due, seq) order) and `findByText`
 *   starts with the token alone.
 * - @ctrl/dom/react (packages/react/src/pure.ts finishAsyncWrapper) calls the clock's
 *   `yieldZeroDelay` (packages/dom/src/window/clock.ts) instead. That wait is not on the timer
 *   heap. When the work that resolved `findByRole` ran more than MAX_TURNLESS_MS (1 ms real) since
 *   the last loop turn, the wait takes a `setImmediate` turn. If the clock already has a
 *   continuation immediate queued (`fireNext`: a timer fired while another was due within 1 ms, and
 *   that one was cleared since), the continuation runs first. `fireNext` then fires the heap's
 *   earliest timer, the notification set after the wait began, up to 1 ms early. The wait resolves
 *   after it, so `findByRole` returns after the row.
 *
 * Whether those two conditions hold depends on real time (how long the token's commit took), hence
 * warm runs fail and cold ones (transforms make every timer overdue in a different pattern) pass.
 *
 * Expected: a 0 ms wait ends before any timer set after it began, as the timer it stands in for would.
 * Owner: window (clock: yieldZeroDelay / fireNext); call site react (pure.ts finishAsyncWrapper),
 * and user-event's yieldBetweenActions uses the same wait.
 */
import { afterEach, expect, test } from 'vitest';
import { VirtualClock, installClock } from '../../../packages/dom/src/internal.ts';
import { getConfig as getOurConfig } from '../../../packages/react/src/pure.ts';
import { requireFromReact } from './engines.ts';

const stock = requireFromReact('@testing-library/react/pure') as typeof import('../../../packages/react/src/pure.ts');

type AsyncWrapper = (cb: () => Promise<unknown>) => Promise<unknown>;

let uninstall: (() => void) | undefined;
afterEach(() => {
  uninstall?.();
  uninstall = undefined;
});

function busyWait(ms: number): void {
  const end = performance.now() + ms;
  while (performance.now() < end);
}

/**
 * Timers `a` and `b` fall due together: `a` fires and the clock queues a continuation for `b`.
 * `a` (the commit that resolves findByRole's waitFor) clears `b`, works for 2 ms, and drains through
 * the library's asyncWrapper; a microtask later a 0 ms timer is set (TanStack's notification).
 */
async function drainThenNotify(asyncWrapper: AsyncWrapper): Promise<string[]> {
  const installed = installClock(new VirtualClock({ skip: true }), globalThis as never);
  uninstall = installed.uninstall;
  const order: string[] = [];
  await new Promise<void>((done) => {
    let b: unknown;
    setTimeout(() => {
      clearTimeout(b as never);
      busyWait(2);
      void asyncWrapper(async () => {}).then(() => {
        order.push('drained');
        done();
      });
      queueMicrotask(() => setTimeout(() => order.push('notification'), 0));
    }, 5);
    b = setTimeout(() => order.push('b'), 5);
  });
  await new Promise((resolve) => setTimeout(resolve, 20));
  return order;
}

test.each([
  ['stock @testing-library/react', () => stock.getConfig().asyncWrapper as AsyncWrapper],
  ['@ctrl/dom/react', () => getOurConfig().asyncWrapper as AsyncWrapper],
])("%s: asyncWrapper's drain ends before a 0 ms timer set after it began", async (_name, asyncWrapper) => {
  expect(await drainThenNotify(asyncWrapper())).toEqual(['drained', 'notification']);
});
