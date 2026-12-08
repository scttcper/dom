/**
 * waitFor's failed checks defer the prettyDOM of their TestingLibraryElementError until the
 * message is read (packages/testing-library/src/config.ts `lazyElementErrors`), and the error a
 * findBy* or waitFor rejects with reads exactly as upstream's.
 *
 * Upstream: https://github.com/testing-library/dom-testing-library/blob/main/src/config.ts
 * (getElementError), https://github.com/testing-library/dom-testing-library/blob/main/src/wait-for.js
 * (checkCallback keeps the last error; onTimeout wraps its message with getElementError again).
 */
import { inspect } from 'node:util';
import { JSDOM } from 'jsdom';
import * as stock from '@testing-library/dom';
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';
import { findByText, getByText, waitFor } from '../../../src/testing-library/index.ts';

function form(doc = document): HTMLElement {
  const container = doc.createElement('div');
  container.innerHTML = `<form><label for="a">Name</label><input id="a" value="x"><p>Saved</p></form>`;
  doc.body.append(container);
  return container;
}

function missingError(container: HTMLElement, text: string): Error {
  const query = vi.fn(() => getByText(container, text));
  expect(query).toThrow(Error);
  return query.mock.results[0]!.value as Error;
}

beforeEach(() => vi.stubEnv('CTRL_DOM_DEBUG', undefined));

afterEach(() => {
  document.body.innerHTML = '';
  vi.useRealTimers();
  vi.unstubAllEnvs();
});

describe('waitFor failed checks under real timers — https://github.com/testing-library/dom-testing-library/blob/main/src/wait-for.js', () => {
  test('build no message until it is read, then read as the eager message and settle to a data property', async () => {
    const container = form();
    const fail = () => getByText(container, 'Nope');
    const check = vi
      .fn<() => unknown>()
      .mockImplementationOnce(fail)
      .mockImplementationOnce(fail)
      .mockImplementationOnce(fail);
    await waitFor(check);
    expect(check.mock.results.map(({ type }) => type)).toEqual(['throw', 'throw', 'throw', 'return']);
    const failed = check.mock.results.slice(0, 3).map(({ value }) => value as Error);
    for (const error of failed) {
      expect(error.name).toBe('TestingLibraryElementError');
      expect(Object.getOwnPropertyDescriptor(error, 'message')!.get).toBeTypeOf('function');
    }
    const expected = missingError(container, 'Nope').message;
    expect(failed[0]!.message).toBe(expected);
    expect(Object.getOwnPropertyDescriptor(failed[0]!, 'message')).toEqual({
      value: expected,
      writable: true,
      enumerable: false,
      configurable: true,
    });
    expect(failed[1]!.stack!.split('\n')[0]).toBe(`TestingLibraryElementError: ${expected.split('\n')[0]}`);
  });

  test("carry nothing but an Error's own properties, before and after the message is read: what the message is built from stays off the object, where util.inspect and console.log would print it", async () => {
    const container = form();
    const check = vi.fn<() => unknown>().mockImplementationOnce(() => getByText(container, 'Nope'));
    await waitFor(check);
    expect(check).toHaveBeenCalledTimes(2);
    const { type, value: failed } = check.mock.results[0]!;
    expect(type).toBe('throw');
    const eager = new Error('x');
    eager.name = 'TestingLibraryElementError';
    const keys = Reflect.ownKeys(eager).map(String).sort();
    expect(Reflect.ownKeys(failed).map(String).sort()).toEqual(keys);
    const message = missingError(container, 'Nope').message;
    const printed = inspect(failed).replace(/\n\s+at .*/g, '');
    expect(printed).toBe(`Error [TestingLibraryElementError]: ${message}`);
    expect(Reflect.ownKeys(failed).map(String).sort()).toEqual(keys);
  });

  test("a findBy* timeout rejects with upstream's message: the last error's, wrapped by onTimeout", async () => {
    async function timeoutMessage(find: typeof stock.findByText, doc: Document): Promise<string> {
      const container = form(doc);
      const status = container.querySelector('p')!;
      const checked = new Set<string>();
      // A function matcher's string representation is included in the missing-text error.
      const missing = Object.assign(
        (text: string) => {
          checked.add(text);
          return false;
        },
        { toString: () => `Missing after ${status.textContent}` },
      );
      const result = find(container, missing, undefined, { timeout: 100, interval: 1_000 });
      queueMicrotask(() => {
        status.textContent = 'Updated';
      });
      await expect(result).rejects.toBeInstanceOf(Error);
      expect([...checked]).toEqual(expect.arrayContaining(['Saved', 'Updated']));
      const [rejection] = await Promise.allSettled([result]);
      return ((rejection as PromiseRejectedResult).reason as Error).message;
    }

    const dom = new JSDOM();
    try {
      const expected = await timeoutMessage(stock.findByText, dom.window.document);
      expect(expected).toContain('Missing after Updated');
      expect(expected).not.toContain('Missing after Saved');
      expect(await timeoutMessage(findByText, document)).toBe(expected);
    } finally {
      dom.window.close();
    }
  });

  test('outside waitFor, getBy* errors are built eagerly', () => {
    const container = form();
    const error = missingError(container, 'Nope');
    expect(Object.getOwnPropertyDescriptor(error, 'message')!.value).toContain('Unable to find an element');
  });
});

describe('waitFor failed checks under fake timers — https://github.com/testing-library/dom-testing-library/blob/main/src/wait-for.js', () => {
  test('keep eager messages: one advance can mutate the DOM and time out with no check in between', async () => {
    vi.useFakeTimers();
    const container = form();
    const status = container.querySelector('p')!;
    setTimeout(() => {
      status.textContent = 'Updated';
    }, 5);
    const check = vi.fn(() => getByText(container, 'Nope'));
    const result = waitFor(check, {
      container,
      timeout: 10,
      interval: 50,
      // Rewriting the stack would read the message before the descriptor check.
      showOriginalStackTrace: true,
      // Keep the callback's own DOM dump, without appending a second one at timeout.
      onTimeout: (error) => error,
    });
    await expect(result).rejects.toBeInstanceOf(Error);
    expect(check).toHaveBeenCalledTimes(1);
    const { type, value: failed } = check.mock.results[0]!;
    expect(type).toBe('throw');
    expect(Object.getOwnPropertyDescriptor(failed, 'message')!.value).toBeTypeOf('string');
    await expect(result).rejects.toThrow('Saved');
    await expect(result).rejects.not.toThrow('Updated');
    expect(status.textContent).toBe('Updated');
  });
});
