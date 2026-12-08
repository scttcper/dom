/**
 * React 19 controlled form controls on @ctrl/dom.
 *
 * React's inputValueTracking wraps the `value`/`checked` property descriptors from
 * HTMLInputElement/HTMLTextAreaElement.prototype and fires onChange only when the DOM value
 * differs from the tracked one. These tests pin that contract:
 *   https://html.spec.whatwg.org/#dom-input-value (accessors on the prototype)
 *   https://html.spec.whatwg.org/#the-input-element:activation-behaviour (click → input/change)
 *   https://html.spec.whatwg.org/#the-select-element (select value / change)
 */
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';
import { createWindow, installGlobals, type SubmitEvent } from '@ctrl/dom';
import { act, useState } from 'react';
import type { Root } from 'react-dom/client';
import { setUIValue } from '../../../src/html/forms/ui.ts';

// react-dom feature-detects the DOM (`canUseDOM`, `'oninput' in document`) when it is first
// evaluated, so it must load after a window is installed as the global — as in a jsdom/ctrl-dom
// vitest environment.
const bootstrapWindow = createWindow();
const bootstrap = installGlobals(bootstrapWindow);
const { createRoot } = await import('react-dom/client').finally(() => {
  bootstrap();
  bootstrapWindow.close();
});

// biome-ignore lint: untyped DOM surface in tests
let window: any;
let uninstall: () => void;
let root: Root | undefined;
let container: any;

beforeEach(() => {
  window = createWindow();
  uninstall = installGlobals(window);
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  // TODO(html-elements): remove once HTMLIFrameElement is exposed (react-dom's getActiveElementDeep uses it).
  const g = globalThis as { HTMLIFrameElement?: unknown };
  if (typeof g.HTMLIFrameElement !== 'function') vi.stubGlobal('HTMLIFrameElement', class HTMLIFrameElement {});
  container = window.document.createElement('div');
  window.document.body.appendChild(container);
  root = createRoot(container);
});

afterEach(() => {
  try {
    act(() => root?.unmount());
  } finally {
    root = undefined;
    vi.unstubAllGlobals();
    uninstall();
    window.close();
  }
});

function render(node: React.ReactNode): void {
  act(() => root!.render(node));
}

/** What user-event does for typing: set the UI value, then dispatch a bubbling input event. */
function type(el: any, value: string): void {
  act(() => {
    setUIValue(el, value);
    el.dispatchEvent(new window.InputEvent('input', { bubbles: true }));
  });
}

describe('controlled inputs — https://html.spec.whatwg.org/#dom-input-value', () => {
  test('text input: onChange fires for a UI edit and the controlled value sticks', () => {
    const seen: string[] = [];
    function C() {
      const [v, setV] = useState('a');
      return <input value={v} onChange={(e) => (seen.push(e.target.value), setV(e.target.value.toUpperCase()))} />;
    }
    render(<C />);
    const el = container.firstChild;
    expect(el.value).toBe('a');
    type(el, 'ab');
    expect(seen).toEqual(['ab']);
    expect(el.value).toBe('AB');
  });

  test('a rejected change is reverted to the controlled value', () => {
    function C() {
      return <input value="fixed" onChange={() => {}} />;
    }
    render(<C />);
    const el = container.firstChild;
    type(el, 'other');
    expect(el.value).toBe('fixed');
  });

  test('checkbox: click toggles, onChange fires, controlled state wins', () => {
    const seen: boolean[] = [];
    function C() {
      const [on, setOn] = useState(false);
      return (
        <input type="checkbox" checked={on} onChange={(e) => (seen.push(e.target.checked), setOn(e.target.checked))} />
      );
    }
    render(<C />);
    const el = container.firstChild;
    act(() => el.click());
    expect(seen).toEqual([true]);
    expect(el.checked).toBe(true);
    act(() => el.click());
    expect(el.checked).toBe(false);
  });

  test('radios: onChange fires for the clicked radio and the group stays exclusive', () => {
    const seen: string[] = [];
    function C() {
      const [v, setV] = useState('a');
      return (
        <div>
          {['a', 'b'].map((x) => (
            <input
              key={x}
              type="radio"
              name="g"
              value={x}
              checked={v === x}
              onChange={(e) => (seen.push(e.target.value), setV(x))}
            />
          ))}
        </div>
      );
    }
    render(<C />);
    const [a, b] = container.querySelectorAll('input');
    act(() => b.click());
    expect(seen).toEqual(['b']);
    expect([a.checked, b.checked]).toEqual([false, true]);
  });

  test('select: change event updates the controlled value', () => {
    const seen: string[] = [];
    function C() {
      const [v, setV] = useState('2');
      return (
        <>
          <select
            value={v}
            onChange={(e) => {
              seen.push(e.target.value);
              setV(e.target.value);
            }}
          >
            <option value="1">one</option>
            <option value="2">two</option>
          </select>
          <output>{v}</output>
        </>
      );
    }
    render(<C />);
    const el = container.querySelector('select');
    const output = container.querySelector('output');
    expect(el.value).toBe('2');
    expect(output.textContent).toBe('2');
    act(() => {
      el.options[0].selected = true;
      el.dispatchEvent(new window.Event('change', { bubbles: true }));
    });
    expect(seen).toEqual(['1']);
    expect(output.textContent).toBe('1');
    expect(el.value).toBe('1');
    expect(el.selectedIndex).toBe(0);
  });

  test('textarea: onChange fires for a UI edit', () => {
    const seen: string[] = [];
    function C() {
      const [v, setV] = useState('x');
      return <textarea value={v} onChange={(e) => (seen.push(e.target.value), setV(e.target.value))} />;
    }
    render(<C />);
    const el = container.firstChild;
    expect(el.value).toBe('x');
    type(el, 'xy');
    expect(seen).toEqual(['xy']);
    expect(el.value).toBe('xy');
  });

  test('form onSubmit receives the clicked button and FormData includes the updated controlled value', () => {
    let entries: [string, unknown][] = [];
    let submitter: unknown;
    function C() {
      const [user, setUser] = useState('ann');
      return (
        <form
          onSubmit={(e) => {
            e.preventDefault();
            submitter = (e.nativeEvent as SubmitEvent).submitter;
            entries = [...new window.FormData(e.currentTarget)];
          }}
        >
          <input name="user" value={user} onChange={(e) => setUser(e.target.value.toUpperCase())} />
          <button>go</button>
        </form>
      );
    }
    render(<C />);
    type(container.querySelector('input'), 'annie');
    const button = container.querySelector('button');
    act(() => button.click());
    expect(submitter).toBe(button);
    expect(entries).toEqual([['user', 'ANNIE']]);
  });
});
