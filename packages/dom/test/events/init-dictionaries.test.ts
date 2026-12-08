/**
 * Event init dictionaries: conversion order, defaults and the errors the constructors throw.
 *
 * Specs:
 *   WebIDL — https://webidl.spec.whatwg.org/#es-dictionary (members are converted base
 *     dictionary first, each dictionary's members in lexicographic order; a getter on the
 *     ECMAScript object observes the order), https://webidl.spec.whatwg.org/#es-overloads
 *     (arguments are converted left to right: the type string before the dictionary)
 *   UI Events — https://w3c.github.io/uievents/#dictdef-uieventinit,
 *     https://w3c.github.io/uievents/#dictdef-eventmodifierinit,
 *     https://w3c.github.io/uievents/#dictdef-mouseeventinit,
 *     https://w3c.github.io/uievents/#dictdef-keyboardeventinit,
 *     https://w3c.github.io/uievents/#dictdef-inputeventinit
 *   Pointer Events — https://w3c.github.io/pointerevents/#dom-pointereventinit,
 *     https://w3c.github.io/pointerevents/#dom-pointerevent-getcoalescedevents
 *
 * Differential against jsdom (webidl2js-generated converters are the oracle for the order).
 * The constructors read `new.target.name` only to build an error message, so the messages are
 * pinned for subclasses too.
 */
import { beforeAll, describe, expect, test } from 'vitest';
import { JSDOM } from 'jsdom';
import * as ctrlDom from '@ctrl/dom';

type Ctor = new (type: string, init?: object) => object;
type Win = Record<string, Ctor>;

let ours: Win;
let theirs: Win;

beforeAll(() => {
  const window = ctrlDom.createWindow();
  const dom = new JSDOM('');
  ours = window as unknown as Win;
  theirs = dom.window as unknown as Win;
  return () => {
    window.close();
    dom.window.close();
  };
});

/** The member names a constructor reads from its init dictionary, in order (repeats collapsed). */
function readOrder(Ctor: Ctor): string[] {
  const log: string[] = [];
  const dict = new Proxy(
    {},
    {
      get(_t, key) {
        if (typeof key === 'string' && key !== log.at(-1)) log.push(key);
        return undefined;
      },
    },
  );
  new Ctor('type', dict);
  return log;
}

describe('dictionary member order (differential vs jsdom) — https://webidl.spec.whatwg.org/#es-dictionary', () => {
  test.each([
    'Event',
    'CustomEvent',
    'UIEvent',
    'FocusEvent',
    'MouseEvent',
    'PointerEvent',
    'WheelEvent',
    'KeyboardEvent',
    'CompositionEvent',
    'TouchEvent',
  ])("%s: base dictionary first, then each dictionary's members in lexicographic order", (name) => {
    const expected = readOrder(theirs[name]);
    expect(expected.length).toBeGreaterThan(2);
    expect(readOrder(ours[name])).toEqual(expected);
  });

  test('InputEvent: reads dataTransfer just before inputType in the jsdom dictionary order', () => {
    const expected = readOrder(theirs.InputEvent);
    const actual = readOrder(ours.InputEvent);
    expect(expected.length).toBeGreaterThan(2);
    expect(actual.filter((member) => expected.includes(member))).toEqual(expected);
    // The pinned jsdom version omits dataTransfer. Check its position separately.
    const shared = expected.filter((member) => member !== 'dataTransfer');
    expect(actual).toEqual(shared.toSpliced(shared.indexOf('inputType'), 0, 'dataTransfer'));
  });

  // EventModifierInit's members before MouseEventInit's / KeyboardEventInit's; UIEventInit's
  // `detail` before `view`; PointerEventInit alphabetically.
  test.each([
    ['MouseEvent', 'clientX', 'altKey'],
    ['KeyboardEvent', 'key', 'charCode'],
    ['PointerEvent', 'pointerId', 'altitudeAngle'],
    ['UIEvent', 'view', 'detail'],
    ['TouchEvent', 'touches', 'changedTouches'],
  ])('%s: a throwing getter for %s is preceded by %s', (name, later, first) => {
    const throwing = () => {
      const dict: Record<string, unknown> = {};
      for (const member of [later, first]) {
        Object.defineProperty(dict, member, {
          get() {
            throw new Error(member);
          },
          enumerable: true,
        });
      }
      return dict;
    };
    const error = expect.objectContaining({ message: first });
    expect(() => new theirs[name]('x', throwing())).toThrow(error);
    expect(() => new ours[name]('x', throwing())).toThrow(error);
  });

  test('the type is converted before the dictionary is validated — https://webidl.spec.whatwg.org/#es-overloads', () => {
    const sym = Symbol('t') as unknown as string;
    // jsdom: "parameter 1 is a symbol, which cannot be converted to a string." (not the
    // dictionary error) — ours words it like V8 but fails on the same argument.
    const notADict = 5 as unknown as object;
    expect(() => new theirs.UIEvent(sym, notADict)).toThrow(/parameter 1/);
    expect(() => new ours.UIEvent(sym, notADict)).toThrow(/Symbol/);
    expect(() => new ours.UIEvent(sym, notADict)).not.toThrow(/Init/);
  });
});

describe('constructor errors name the constructed interface — https://webidl.spec.whatwg.org/#dfn-create-exception', () => {
  test.each(['UIEvent', 'MouseEvent', 'PointerEvent', 'KeyboardEvent', 'InputEvent', 'CustomEvent'])(
    '%s: missing argument and non-object dictionary (differential vs jsdom for the former)',
    (name) => {
      const missing = expect.objectContaining({
        message: `Failed to construct '${name}': 1 argument required, but only 0 present.`,
      });
      expect(() => new (theirs[name] as unknown as new () => object)()).toThrow(missing);
      expect(() => new (ours[name] as unknown as new () => object)()).toThrow(missing);
      expect(() => new ours[name]('x', 5 as never)).toThrow(
        expect.objectContaining({
          message: `Failed to construct '${name}': The provided value is not of type '${name}Init'.`,
        }),
      );
    },
  );

  test.each([
    ['PointerEvent', 'clientX', NaN, 'is not a finite floating-point value.'],
    ['MouseEvent', 'screenY', 'abc', 'is not a finite floating-point value.'],
    ['WheelEvent', 'deltaZ', Infinity, 'is not a finite floating-point value.'],
    ['PointerEvent', 'pressure', 1e40, 'is outside the range of a float.'],
    ['PointerEvent', 'width', NaN, 'is not a finite floating-point value.'],
    ['ProgressEvent', 'loaded', NaN, 'is not a finite floating-point value.'],
  ] as const)('%s: conversion failure for %s names the member and interface', (name, member, value, reason) => {
    expect(() => new ours[name]('x', { [member]: value })).toThrow(
      expect.objectContaining({ message: `Failed to construct '${name}': member ${member} ${reason}` }),
    );
  });

  test.each(['UIEvent', 'FocusEvent', 'MouseEvent', 'PointerEvent', 'KeyboardEvent', 'WheelEvent'])(
    '%s: a non-Window view throws the same error as jsdom',
    (name) => {
      const error = expect.objectContaining({
        message: `Failed to construct '${name}': member view is not of type Window.`,
      });
      expect(() => new theirs[name]('x', { view: 1 })).toThrow(error);
      expect(() => new ours[name]('x', { view: {} })).toThrow(error);
    },
  );

  test('a subclass constructed with new reports its own name', () => {
    class Sub extends ctrlDom.PointerEvent {}
    expect(() => new (Sub as unknown as new () => object)()).toThrow(
      expect.objectContaining({ message: "Failed to construct 'Sub': 1 argument required, but only 0 present." }),
    );
    expect(() => new Sub('x', { clientX: NaN })).toThrow(
      expect.objectContaining({
        message: "Failed to construct 'Sub': member clientX is not a finite floating-point value.",
      }),
    );
    expect(() => new Sub('x', { view: {} as never })).toThrow(
      expect.objectContaining({ message: "Failed to construct 'Sub': member view is not of type Window." }),
    );
  });
});

describe('defaults without a dictionary — https://w3c.github.io/pointerevents/#dom-pointereventinit', () => {
  test.each([undefined, null])('PointerEvent with %s init has the dictionary defaults', (init) => {
    const e = new ctrlDom.PointerEvent('pointerdown', init);
    expect([e.pointerId, e.width, e.height, e.pressure, e.tangentialPressure]).toEqual([0, 1, 1, 0, 0]);
    expect([e.tiltX, e.tiltY, e.twist, e.altitudeAngle, e.azimuthAngle]).toEqual([0, 0, 0, Math.PI / 2, 0]);
    expect([e.pointerType, e.isPrimary, e.persistentDeviceId]).toEqual(['', false, 0]);
    expect([e.clientX, e.screenX, e.button, e.buttons, e.detail, e.view, e.relatedTarget]).toEqual([
      0,
      0,
      0,
      0,
      0,
      null,
      null,
    ]);
    expect([e.ctrlKey, e.shiftKey, e.altKey, e.metaKey, e.getModifierState('CapsLock')]).toEqual([
      false,
      false,
      false,
      false,
      false,
    ]);
  });

  test('getCoalescedEvents/getPredictedEvents return a fresh array each call, never a shared one', () => {
    const a = new ctrlDom.PointerEvent('pointermove');
    const b = new ctrlDom.PointerEvent('pointermove', null);
    const first = a.getCoalescedEvents();
    first.push(b);
    expect(a.getCoalescedEvents()).toEqual([]);
    expect(b.getCoalescedEvents()).toEqual([]);
    expect(a.getCoalescedEvents()).not.toBe(b.getCoalescedEvents());
    expect(a.getPredictedEvents()).not.toBe(a.getPredictedEvents());
    expect(Object.isFrozen(a.getPredictedEvents())).toBe(false);
  });

  test('KeyboardEvent, MouseEvent, InputEvent and UIEvent defaults with a null dictionary', () => {
    const k = new ctrlDom.KeyboardEvent('keydown', null);
    expect([k.key, k.code, k.location, k.repeat, k.isComposing, k.charCode, k.keyCode]).toEqual([
      '',
      '',
      0,
      false,
      false,
      0,
      0,
    ]);
    const m = new ctrlDom.MouseEvent('click', null);
    expect([m.clientX, m.clientY, m.movementX, m.button, m.buttons, m.relatedTarget]).toEqual([0, 0, 0, 0, 0, null]);
    const i = new ctrlDom.InputEvent('input', null);
    expect([i.data, i.inputType, i.isComposing, i.dataTransfer]).toEqual([null, '', false, null]);
    const u = new ctrlDom.UIEvent('resize', null);
    expect([u.view, u.detail, u.which]).toEqual([null, 0, 0]);
  });
});
