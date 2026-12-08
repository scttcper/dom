/**
 * Downstream repro (Sentry: views/navigation/settingsNavigationTour.spec.tsx "leaves focus in a
 * field the user is typing in when the tour starts"; ctrl-dom-full only, `--shims user-event`).
 *
 * The test renders a tour that starts on its own once a mocked API response arrives (TanStack
 * Query notify timer → React render → passive effect `startTour()` → render → the guide's effect
 * opens a `role="dialog"` and focuses it), and immediately `userEvent.click()`s a text field. The
 * guide closes on a pointer press that starts outside it while it is open. With stock user-event
 * the click lands while React is still working through that chain (each pointer action waits only
 * for upstream's `setTimeout(resolve, 0)`), the guide opens afterwards, sees an editable field
 * focused, leaves focus alone, and `findByRole('dialog')` finds it.
 *
 * @ctrl/dom/user-event's `yieldBetweenActions()` (packages/user-event/src/utils/misc/wait.ts,
 * `yieldAndSettle`) keeps yielding with `setImmediate`, up to MAX_YIELD_HOPS (20) times, for as
 * long as other code has immediates queued. React's scheduler queues each render, commit and
 * passive-effect flush as a new immediate, so the whole chain runs inside one user-event wait:
 * the dialog opens and takes focus between the pointer move and the press, the press then counts
 * as "outside", the tour ends and never comes back.
 *
 * Here React's chain is a series of `setImmediate` steps, each a couple of milliseconds of work.
 * Upstream's 1 ms timer fires in the next timers phase after one step; ours lets all of them run
 * before the pointer action.
 *
 * Owner: user-event. Both cases run on @ctrl/dom; the comparison package is stock user-event.
 */
import { afterEach, describe, expect, test } from 'vitest';
import { createWindow, installGlobals } from '../../../packages/dom/src/index.ts';
import { installClock, VirtualClock } from '../../../packages/dom/src/internal.ts';
import { requireFromReact } from './engines.ts';

const implementations = {
  stock: () => (requireFromReact('@testing-library/user-event') as { default: any }).default,
  'ctrl-dom': async () => (await import('../../../packages/user-event/src/index.ts')).default as any,
};

const cleanups: Array<() => void> = [];
afterEach(() => {
  while (cleanups.length) cleanups.pop()!();
});

const busy = (ms: number) => {
  const end = Date.now() + ms;
  while (Date.now() < end);
};

describe.each(Object.keys(implementations) as Array<keyof typeof implementations>)(
  'user-event %s on @ctrl/dom',
  (impl) => {
    test.each([
      ['real timers', false],
      ["idle-skipping clock (Sentry's environment)", true],
    ] as const)(
      'click() presses before a chain of busy setImmediate steps queued before it has finished (%s)',
      async (_, withClock) => {
        const window = createWindow({ url: 'http://localhost/' });
        cleanups.push(installGlobals(window, globalThis as never));
        if (withClock) {
          const { uninstall } = installClock(new VirtualClock({ skip: true }), globalThis as never);
          cleanups.push(uninstall);
        }
        const userEvent = await implementations[impl]();
        const input = document.createElement('input');
        document.body.append(input);
        const log: string[] = [];
        input.addEventListener('pointerdown', () => log.push('pointerdown'));

        // React's scheduler working through render → commit → effects → render: each task a new
        // immediate, each a few milliseconds of work.
        let steps = 0;
        const step = () => {
          busy(2);
          if (++steps < 10) setImmediate(step);
          else log.push('chain done');
        };
        setImmediate(step);

        await userEvent.click(input);
        await new Promise<void>((resolve) => {
          const poll = () => (log.includes('chain done') ? resolve() : setImmediate(poll));
          poll();
        });
        expect(log).toEqual(['pointerdown', 'chain done']);
      },
    );
  },
);
