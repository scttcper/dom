/**
 * Downstream repro (Sentry: tabs.spec.tsx "Tabs overflow routing preserves selection when an
 * overflowing link is opened with a modifier"):
 *
 *   await waitFor(() => expect(errorSpy).toHaveBeenCalled());
 *   expect(errorSpy.mock.calls.flat().every(message =>
 *     String(message).includes('Not implemented: navigation to another Document'))).toBe(true);
 *
 * jest-environment-jsdom(-abstract) 30 on jsdom 27+ calls `virtualConsole.forwardTo(console)`,
 * whose jsdomError forwarder prints `console.error(e.message)`, then its own "jsdomError"
 * listener prints `console.error(e)`. So a navigation diagnostic reaches the test's console as
 * two calls, ["Not implemented: …"] and [Error]. @ctrl/dom-jest-environment under the "jsdom-30"
 * profile forwards jsdom 26's `sendTo` shape for the first call instead,
 * `console.error(error.stack, error.detail)`: the extra `undefined` argument stringifies to
 * "undefined" and the `.every(...)` check fails. (The Vitest environment already prints
 * `error.message` for jsdom 27+.)
 *
 * jsdom: https://github.com/jsdom/jsdom/blob/30.1.3/lib/jsdom/virtual-console.js (forwardTo)
 * Jest:  https://github.com/jestjs/jest/blob/v30.4.1/packages/jest-environment-jsdom-abstract/src/index.ts
 * Owner: jest-environment (forwardNotImplemented in packages/jest-environment/src/index.ts).
 */
import { expect, test } from 'vitest';
import { differential, requireFromReact } from './engines.ts';
import CtrlDomEnvironment from '../../../packages/jest-environment/src/index.ts';

const { JSDOM, VirtualConsole } = requireFromReact('jsdom');

function capturingConsole(calls: unknown[][]): Console {
  return { ...console, error: (...args: unknown[]) => void calls.push(args) } as Console;
}

/** jest-environment-jsdom-abstract 30's virtual console wiring for jsdom >= 27. */
function jsdomAsJestBuildsIt(calls: unknown[][]): any {
  const target = capturingConsole(calls);
  const virtualConsole = new VirtualConsole();
  virtualConsole.forwardTo(target);
  virtualConsole.on('jsdomError', (error: Error) => target.error(error));
  return new JSDOM('<!doctype html>', { url: 'http://localhost/', virtualConsole }).window;
}

differential("jsdom 'Not implemented' diagnostics on the test's console (jsdom-30 profile)", (_make, engine) => {
  test('a cross-document link click logs only arguments that contain the message', async () => {
    const calls: unknown[][] = [];
    let window: any;
    let env: CtrlDomEnvironment | undefined;
    if (engine === 'jsdom') {
      window = jsdomAsJestBuildsIt(calls);
    } else {
      env = new CtrlDomEnvironment(
        {
          globalConfig: {},
          projectConfig: {
            testEnvironmentOptions: { compat: 'jsdom-30', timeSkip: false },
            globals: {},
            fakeTimers: {},
            testPath: 'x.test.js',
          },
        } as never,
        { console, docblockPragmas: {}, testPath: 'x.test.js' } as never,
      );
      await env.setup();
      // jest-runner installs the test file's console on the environment's global.
      (env.global as any).console = capturingConsole(calls);
      window = (env.global as any).window;
    }
    try {
      window.document.body.innerHTML = '<a href="/elsewhere/">Attachments</a>';
      window.document.querySelector('a').click();
      await new Promise((resolve) => setTimeout(resolve, 20));
      expect(calls.length).toBeGreaterThan(0);
      expect(
        calls.flat().map((arg) => String(arg).includes('Not implemented: navigation to another Document')),
      ).toEqual(calls.flat().map(() => true));
    } finally {
      await env?.teardown();
    }
  });
});
