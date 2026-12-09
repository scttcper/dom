/**
 * Differential: the members of the pointer and mouse events user-event dispatches when the window
 * has no PointerEvent, and when a test installs its own PointerEvent or MouseEvent class.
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
 * Every event's Event, UIEvent, MouseEvent and PointerEvent members are recorded during dispatch,
 * and again once the scenario is done: a retained event must keep its own values.
 *
 * Specs:
 * - Pointer Events, PointerEvent interface: https://w3c.github.io/pointerevents/#pointerevent-interface
 * - UI Events, MouseEvent interface: https://w3c.github.io/uievents/#interface-mouseevent
 * - UI Events, UIEvent interface: https://w3c.github.io/uievents/#interface-uievent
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

function snapshot(event: Event, window: Win) {
  const e = event as unknown as Record<string, unknown> & MouseEvent
  const out: Record<string, unknown> = {
    constructor: e.constructor.name,
    instanceOfMouseEvent: e instanceof window.MouseEvent,
    toStringTag: Object.prototype.toString.call(e),
  }
  for (const key of MEMBERS) out[key] = describeValue(e[key], window)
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

async function runScenario(
  userEvent: AnyUserEvent,
  makeEnv: () => Env,
  s: Scenario,
) {
  const env = makeEnv()
  try {
    const events: Event[] = []
    const during: Array<Record<string, unknown>> = []
    for (const type of EVENT_TYPES) {
      env.document.addEventListener(
        type,
        e => {
          events.push(e)
          during.push(snapshot(e, env.window))
        },
        {capture: true},
      )
    }
    const user = userEvent.setup({document: env.document} as never)
    await s.run(user, env.document, env.window)
    const after = events.map(e => snapshot(e, env.window))
    return {during, after}
  } finally {
    env.close()
  }
}

const $ = (document: Document, id: string) => document.getElementById(id)!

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

describe('MouseEvent and PointerEvent interfaces replaced by a test — https://w3c.github.io/uievents/#interface-mouseevent', () => {
  test.each(withInstalledClasses)(
    "uses the window's classes at each event and keeps each retained event's values, like upstream on jsdom 26: $name",
    async s => {
      const expected = await runScenario(stockUserEvent, jsdom26Env, s)
      const actual = await runScenario(
        ctrlDomUserEvent as unknown as AnyUserEvent,
        ctrlDomJsdom26Env,
        s,
      )
      expect(expected.after.length).toBeGreaterThan(0)
      expect(actual.after).toEqual(expected.after)
      expect(actual.during).toEqual(expected.during)
    },
  )
})
