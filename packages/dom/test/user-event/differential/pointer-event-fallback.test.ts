/**
 * Differential: the members of the pointer and mouse events user-event dispatches when the window
 * has no PointerEvent, and when a test installs its own PointerEvent or MouseEvent class; and of
 * the keyboard and input events when a test installs its own KeyboardEvent and InputEvent classes.
 *
 * jest-environment-jsdom 30 ships jsdom 26, which has no PointerEvent, and
 * @ctrl/dom-jest-environment's default `compat: "jsdom-26"` leaves ours off the global. user-event
 * then builds `click`, `auxclick`, `contextmenu` and `pointer*` events from a `PointerEvent`
 * subclass of the window's MouseEvent and sets their members with its initializers (upstream
 * src/event/createEvent.ts). Suites that want pointer events install a fake that keeps its init
 * (React Aria's installPointerEvent/installMouseEvent) and delete it again in `afterAll`; upstream
 * reads the window's constructors for every event.
 *
 * Comparison: stock @testing-library/user-event 14.6.14 on jsdom 26.1.0.
 * Subject: @ctrl/dom/user-event on @ctrl/dom installed with the jsdom-26 profile (installGlobals on
 * a host object, as the Jest environment installs it on the test global).
 *
 * Every event's Event, UIEvent, MouseEvent and PointerEvent members (KeyboardEvent and InputEvent
 * members for the keyboard events) are recorded during dispatch, and again once the scenario is
 * done: a retained event must keep its own values.
 *
 * Specs:
 * - Pointer Events, PointerEvent interface: https://w3c.github.io/pointerevents/#pointerevent-interface
 * - UI Events, MouseEvent interface: https://w3c.github.io/uievents/#interface-mouseevent
 * - UI Events, UIEvent interface: https://w3c.github.io/uievents/#interface-uievent
 * - UI Events, KeyboardEvent interface: https://w3c.github.io/uievents/#interface-keyboardevent
 * - UI Events, InputEvent interface: https://w3c.github.io/uievents/#interface-inputevent
 * Upstream: https://github.com/testing-library/user-event/blob/v14.6.14/src/event/createEvent.ts
 */

import {createRequire} from 'node:module'
import {createWindow, installGlobals} from '@ctrl/dom'
import {userEvent as stockUserEvent} from '@testing-library/user-event'
import {describe, expect, test} from 'vitest'
import ctrlDomUserEvent from '../../../src/user-event/index.ts'

type AnyUserEvent = typeof stockUserEvent
type User = ReturnType<AnyUserEvent['setup']>
type Win = Record<string, unknown> & {
  MouseEvent: new (type: string, init?: object) => MouseEvent
}

// jsdom 26.1, what jest-environment-jsdom 30 ships (no types of its own).
const require = createRequire(import.meta.url)
const {JSDOM} = require('jsdom-26') as {
  JSDOM: new (
    html: string,
    options: object,
  ) => {window: Win & {document: Document; close(): void}}
}

// oxfmt-ignore
const EVENT_TYPES = [
  'pointerover', 'pointerenter', 'pointerdown', 'pointermove', 'pointerup', 'pointercancel',
  'pointerout', 'pointerleave', 'mouseover', 'mouseenter', 'mousedown', 'mousemove', 'mouseup',
  'mouseout', 'mouseleave', 'click', 'auxclick', 'contextmenu', 'dblclick',
]

// Event members other than the cancellation state (docs/deviations.md: user-event cancellation)
// and timeStamp, then UIEvent's, MouseEvent's and PointerEvent's. Not MouseEvent's movementX/Y:
// jsdom 26 has neither, and every @ctrl/dom profile keeps them (window/compat.ts).
// oxfmt-ignore
const MEMBERS = [
  'type', 'target', 'currentTarget', 'eventPhase', 'bubbles', 'cancelable', 'composed', 'isTrusted',
  'view', 'detail', 'which',
  'screenX', 'screenY', 'clientX', 'clientY', 'x', 'y', 'pageX', 'pageY', 'offsetX', 'offsetY',
  'ctrlKey', 'shiftKey', 'altKey', 'metaKey', 'button', 'buttons', 'relatedTarget',
  'getModifierState',
  'pointerId', 'width', 'height', 'pressure', 'tangentialPressure', 'tiltX', 'tiltY', 'twist',
  'altitudeAngle', 'azimuthAngle', 'pointerType', 'isPrimary', 'persistentDeviceId',
  'getCoalescedEvents', 'getPredictedEvents',
]

// mouse* and dblclick are MouseEvents, which every profile has: user-event builds them with
// @ctrl/dom's MouseEvent, whose pageX/pageY/offsetX/offsetY read clientX/clientY when `coords`
// leaves them out, where upstream's own getters read 0 (docs/deviations.md). Still compared for
// the events built from a test's MouseEvent subclass, which take upstream's path.
const LAYOUT_MEMBERS = new Set(['pageX', 'pageY', 'offsetX', 'offsetY'])
// oxfmt-ignore
const MOUSE_EVENT_TYPES = new Set([
  'mouseover', 'mouseenter', 'mousedown', 'mousemove', 'mouseup', 'mouseout', 'mouseleave', 'dblclick',
])
const NATIVE_MOUSE_EVENT_MEMBERS = MEMBERS.filter(m => !LAYOUT_MEMBERS.has(m))

type MembersOf = (type: string) => readonly string[]
const allMembers: MembersOf = () => MEMBERS
const withoutNativeMouseEventLayout: MembersOf = type =>
  MOUSE_EVENT_TYPES.has(type) ? NATIVE_MOUSE_EVENT_MEMBERS : MEMBERS

// oxfmt-ignore
const MODIFIER_KEYS = [
  'Alt', 'AltGraph', 'CapsLock', 'Control', 'Fn', 'FnLock', 'Hyper', 'Meta', 'NumLock',
  'ScrollLock', 'Shift', 'Super', 'Symbol', 'SymbolLock', 'Accel', 'OS',
]

function describeValue(value: unknown, window: Win): unknown {
  if (typeof value === 'function') return 'function'
  if (value === window) return 'window'
  if (typeof value !== 'object' || value === null) return value
  const node = value as Element
  if (node.nodeType === 9) return '#document'
  if (node.nodeType === 1) return node.id || node.tagName.toLowerCase()
  return String(value)
}

function snapshot(event: Event, window: Win, membersOf: MembersOf) {
  const e = event as unknown as Record<string, unknown> & MouseEvent
  const out: Record<string, unknown> = {
    constructor: e.constructor.name,
    instanceOfMouseEvent: e instanceof window.MouseEvent,
    toStringTag: Object.prototype.toString.call(e),
  }
  for (const key of membersOf(e.type)) out[key] = describeValue(e[key], window)
  out.modifierState = MODIFIER_KEYS.filter(k => e.getModifierState(k))
  return out
}

interface Env {
  window: Win
  document: Document
  close(): void
}

const HTML =
  '<div id="outer"><button id="a">a</button><span id="b">b</span></div>'

function jsdom26Env(): Env {
  const dom = new JSDOM(`<!doctype html><html><body>${HTML}</body></html>`, {
    pretendToBeVisual: true,
  })
  return {
    window: dom.window,
    document: dom.window.document,
    close: () => dom.window.close(),
  }
}

function ctrlDomJsdom26Env(): Env {
  const window = createWindow({
    compat: 'jsdom-26',
    html: `<!doctype html><html><body>${HTML}</body></html>`,
  })
  const host: Record<string, unknown> = {}
  const uninstall = installGlobals(window, host)
  return {
    window: host as Win,
    document: window.document as unknown as Document,
    close() {
      uninstall()
      window.close()
    },
  }
}

interface Scenario {
  name: string
  run(user: User, document: Document, window: Win): Promise<unknown>
}

/** The event types a scenario listens for and what it records of each event. */
interface Recorder {
  types: readonly string[]
  snapshot(event: Event, window: Win): Record<string, unknown>
}

const pointerEvents = (membersOf: MembersOf): Recorder => ({
  types: EVENT_TYPES,
  snapshot: (e, window) => snapshot(e, window, membersOf),
})

async function runScenario(
  userEvent: AnyUserEvent,
  makeEnv: () => Env,
  s: Scenario,
  recorder: Recorder,
) {
  const env = makeEnv()
  try {
    const events: Event[] = []
    const during: Array<Record<string, unknown>> = []
    for (const type of recorder.types) {
      env.document.addEventListener(
        type,
        e => {
          events.push(e)
          during.push(recorder.snapshot(e, env.window))
        },
        {capture: true},
      )
    }
    const user = userEvent.setup({document: env.document} as never)
    await s.run(user, env.document, env.window)
    const after = events.map(e => recorder.snapshot(e, env.window))
    return {during, after}
  } finally {
    env.close()
  }
}

const $ = (document: Document, id: string) => document.getElementById(id)!

const withoutPointerEvent: Scenario[] = [
  {name: 'click', run: (user, d) => user.click($(d, 'a'))},
  {name: 'double click', run: (user, d) => user.dblClick($(d, 'a'))},
  {
    name: 'click while Shift, Control, Alt, Meta and CapsLock are active',
    run: async (user, d) => {
      await user.keyboard('{Shift>}{Control>}{Alt>}{Meta>}{CapsLock}')
      await user.click($(d, 'a'))
    },
  },
  {
    name: 'right click (contextmenu)',
    run: (user, d) => user.pointer({keys: '[MouseRight]', target: $(d, 'a')}),
  },
  {
    name: 'middle click (auxclick)',
    run: (user, d) => user.pointer({keys: '[MouseMiddle]', target: $(d, 'a')}),
  },
  {
    name: 'press, move to another element, release',
    run: (user, d) =>
      user.pointer([
        {keys: '[MouseLeft>]', target: $(d, 'a')},
        {target: $(d, 'b')},
        {keys: '[/MouseLeft]'},
      ]),
  },
  {
    name: 'press and release with two buttons held',
    run: (user, d) =>
      user.pointer([
        {keys: '[MouseLeft>][MouseRight>]', target: $(d, 'a')},
        {keys: '[/MouseRight][/MouseLeft]'},
      ]),
  },
  {
    name: 'explicit coordinates, with and without the layout-dependent ones',
    run: (user, d) =>
      user.pointer([
        {
          target: $(d, 'a'),
          coords: {
            clientX: 10,
            clientY: 20,
            pageX: 30,
            pageY: 40,
            offsetX: 5,
            offsetY: 6,
            screenX: 70,
            screenY: 80,
          },
        },
        {keys: '[MouseLeft]', target: $(d, 'a'), coords: {x: 11, y: 21}},
        {target: $(d, 'b'), coords: {clientX: 3}},
      ]),
  },
  {
    name: 'touch press, move and release',
    run: (user, d) =>
      user.pointer([
        {keys: '[TouchA>]', target: $(d, 'a')},
        {pointerName: 'TouchA', target: $(d, 'b'), coords: {clientX: 4}},
        {keys: '[/TouchA]', target: $(d, 'b')},
      ]),
  },
  {
    name: 'multi-touch: the second touch is not primary',
    run: (user, d) =>
      user.pointer([
        {keys: '[TouchA>]', target: $(d, 'a')},
        {keys: '[TouchB>]', target: $(d, 'b')},
        {keys: '[/TouchB][/TouchA]'},
      ]),
  },
  {
    name: 'hover and unhover',
    run: async (user, d) => {
      await user.hover($(d, 'b'))
      await user.unhover($(d, 'b'))
    },
  },
]

// Copied from React Aria (Apache-2.0):
// https://github.com/adobe/react-spectrum/blob/main/packages/@react-aria/test-utils/src/testSetup.ts
// installMouseEvent and definePointerEvent, on the given window instead of the global.
function installMouseEvent(window: Win) {
  window.MouseEvent = class FakeMouseEvent extends window.MouseEvent {
    _init: {pageX: number; pageY: number}
    constructor(name: string, init: {pageX: number; pageY: number}) {
      super(name, init)
      this._init = init
    }
    get pageX() {
      return this._init.pageX
    }
    get pageY() {
      return this._init.pageY
    }
  } as unknown as Win['MouseEvent']
}

function definePointerEvent(window: Win) {
  window.PointerEvent = class FakePointerEvent extends window.MouseEvent {
    _init: {
      pageX: number
      pageY: number
      pointerType: string
      pointerId: number
      width: number
      height: number
    }
    constructor(name: string, init: FakePointerEvent['_init']) {
      super(name, init)
      this._init = init
    }
    get pointerType() {
      return this._init.pointerType ?? 'mouse'
    }
    get pointerId() {
      return this._init.pointerId
    }
    get pageX() {
      return this._init.pageX
    }
    get pageY() {
      return this._init.pageY
    }
    get width() {
      return this._init.width
    }
    get height() {
      return this._init.height
    }
  }
}

const touchPress = (user: User, d: Document) =>
  user.pointer({keys: '[TouchA]', target: $(d, 'a'), coords: {pageX: 9}})

const withInstalledClasses: Scenario[] = [
  {
    name: 'FakePointerEvent installed before setup: click, then a touch press',
    run: async (user, d, w) => {
      definePointerEvent(w)
      await user.click($(d, 'a'))
      await touchPress(user, d)
    },
  },
  {
    name: 'FakePointerEvent installed after earlier clicks',
    run: async (user, d, w) => {
      await user.click($(d, 'a'))
      definePointerEvent(w)
      await user.click($(d, 'a'))
      await touchPress(user, d)
    },
  },
  {
    name: 'FakePointerEvent deleted after use',
    run: async (user, d, w) => {
      definePointerEvent(w)
      await user.click($(d, 'a'))
      delete w.PointerEvent
      await user.click($(d, 'a'))
      await touchPress(user, d)
    },
  },
  {
    name: 'FakeMouseEvent installed before setup: mouse and pointer events',
    run: async (user, d, w) => {
      installMouseEvent(w)
      await user.click($(d, 'a'))
      await touchPress(user, d)
    },
  },
  {
    name: 'FakeMouseEvent installed after earlier clicks, then restored',
    run: async (user, d, w) => {
      const original = w.MouseEvent
      await user.click($(d, 'a'))
      installMouseEvent(w)
      await user.click($(d, 'a'))
      w.MouseEvent = original
      await user.click($(d, 'a'))
    },
  },
  {
    name: 'FakeMouseEvent and a FakePointerEvent extending it',
    run: async (user, d, w) => {
      installMouseEvent(w)
      definePointerEvent(w)
      await user.dblClick($(d, 'a'))
      await touchPress(user, d)
    },
  },
]

// The keyboard and input events user-event dispatches while typing, and their Event, UIEvent,
// KeyboardEvent and InputEvent members.
// oxfmt-ignore
const KEYBOARD_EVENT_TYPES = ['keydown', 'keypress', 'beforeinput', 'input', 'keyup']
// oxfmt-ignore
const KEYBOARD_MEMBERS = [
  'type', 'target', 'currentTarget', 'eventPhase', 'bubbles', 'cancelable', 'composed', 'isTrusted',
  'view', 'detail', 'which',
  'key', 'code', 'location', 'repeat', 'isComposing', 'charCode', 'keyCode',
  'ctrlKey', 'shiftKey', 'altKey', 'metaKey',
  'data', 'inputType',
]
// Events built from @ctrl/dom's KeyboardEvent read the `charCode` they were given, 0 on `keydown`
// and `keyup`, where upstream's own getter reads null (docs/deviations.md). Still compared for the
// events built from a test's KeyboardEvent subclass, which take upstream's path.
const NATIVE_KEYBOARD_MEMBERS = KEYBOARD_MEMBERS.filter(m => m !== 'charCode')

const keyboardEvents: Recorder = {
  types: KEYBOARD_EVENT_TYPES,
  snapshot(event, window) {
    const e = event as unknown as Record<string, unknown> & KeyboardEvent
    const out: Record<string, unknown> = {constructor: e.constructor.name}
    const members =
      e.constructor.name === 'KeyboardEvent'
        ? NATIVE_KEYBOARD_MEMBERS
        : KEYBOARD_MEMBERS
    for (const key of members) out[key] = describeValue(e[key], window)
    out.modifierState = MODIFIER_KEYS.filter(k => e.getModifierState?.(k))
    return out
  },
}

// Fakes in the style of React Aria's FakePointerEvent: they keep their init and read members from
// it, so an init dictionary shared between events would change the retained events' values.
function installKeyboardAndInputEvents(window: Win) {
  const {KeyboardEvent, InputEvent} = window as unknown as Record<
    string,
    new (type: string, init: object) => object
  >
  window.KeyboardEvent = class FakeKeyboardEvent extends KeyboardEvent {
    _init: {key?: string; code?: string}
    constructor(type: string, init: FakeKeyboardEvent['_init']) {
      super(type, init)
      this._init = init
    }
    get key() {
      return this._init.key
    }
    get code() {
      return this._init.code
    }
  }
  window.InputEvent = class FakeInputEvent extends InputEvent {
    _init: {data?: string | null; inputType?: string}
    constructor(type: string, init: FakeInputEvent['_init']) {
      super(type, init)
      this._init = init
    }
    get data() {
      return this._init.data
    }
    get inputType() {
      return this._init.inputType
    }
  }
}

const typeIntoInput = async (user: User, d: Document) => {
  const input = d.body.appendChild(d.createElement('input'))
  input.focus()
  await user.keyboard('ab{Shift>}C{/Shift}{Backspace}')
}

const withInstalledKeyboardClasses: Scenario[] = [
  {
    name: 'FakeKeyboardEvent and FakeInputEvent installed before typing',
    run: async (user, d, w) => {
      installKeyboardAndInputEvents(w)
      await typeIntoInput(user, d)
    },
  },
  {
    name: 'FakeKeyboardEvent and FakeInputEvent installed after earlier typing',
    run: async (user, d, w) => {
      await typeIntoInput(user, d)
      installKeyboardAndInputEvents(w)
      await typeIntoInput(user, d)
    },
  },
]

describe('PointerEvent interface missing from the window — https://w3c.github.io/pointerevents/#pointerevent-interface', () => {
  test.each(withoutPointerEvent)(
    'same Event, UIEvent, MouseEvent and PointerEvent members as upstream on jsdom 26: $name',
    async s => {
      const expected = await runScenario(
        stockUserEvent,
        jsdom26Env,
        s,
        pointerEvents(withoutNativeMouseEventLayout),
      )
      const actual = await runScenario(
        ctrlDomUserEvent as unknown as AnyUserEvent,
        ctrlDomJsdom26Env,
        s,
        pointerEvents(withoutNativeMouseEventLayout),
      )
      expect(expected.during.map(e => e.constructor)).toContain('PointerEvent')
      expect(actual).toEqual(expected)
    },
  )
})

describe('MouseEvent and PointerEvent interfaces replaced by a test — https://w3c.github.io/uievents/#interface-mouseevent', () => {
  test.each(withInstalledClasses)(
    "uses the window's classes at each event and keeps each retained event's values, like upstream on jsdom 26: $name",
    async s => {
      const expected = await runScenario(
        stockUserEvent,
        jsdom26Env,
        s,
        pointerEvents(allMembers),
      )
      const actual = await runScenario(
        ctrlDomUserEvent as unknown as AnyUserEvent,
        ctrlDomJsdom26Env,
        s,
        pointerEvents(allMembers),
      )
      expect(expected.after.length).toBeGreaterThan(0)
      expect(actual.after).toEqual(expected.after)
      expect(actual.during).toEqual(expected.during)
    },
  )
})

describe('KeyboardEvent and InputEvent interfaces replaced by a test — https://w3c.github.io/uievents/#interface-keyboardevent, https://w3c.github.io/uievents/#interface-inputevent', () => {
  test.each(withInstalledKeyboardClasses)(
    "uses the window's classes at each event and keeps each retained event's values, like upstream on jsdom 26: $name",
    async s => {
      const expected = await runScenario(
        stockUserEvent,
        jsdom26Env,
        s,
        keyboardEvents,
      )
      const actual = await runScenario(
        ctrlDomUserEvent as unknown as AnyUserEvent,
        ctrlDomJsdom26Env,
        s,
        keyboardEvents,
      )
      expect(expected.after.map(e => e.constructor)).toContain(
        'FakeKeyboardEvent',
      )
      expect(actual.after).toEqual(expected.after)
      expect(actual.during).toEqual(expected.during)
    },
  )
})
