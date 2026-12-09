/**
 * Event interfaces the window lacks or a test replaces (src/user-event/event/createEvent.ts):
 * - Under `compat: "jsdom-26"` (`@ctrl/dom-jest-environment`'s default), `PointerEvent` is hidden,
 *   so user-event builds a native `PointerEvent` subclass of `MouseEvent` with prototype getters
 *   (zero `Object.defineProperty` calls unless explicit layout coords are passed).
 * - When a test installs or removes its own event subclass (e.g. React Aria's `FakePointerEvent`),
 *   user-event reads the window's constructor per event and uses upstream's path so retained events
 *   keep their own init dictionary.
 *
 * Specs:
 * - Pointer Events, PointerEvent: https://w3c.github.io/pointerevents/#pointerevent-interface
 * - UI Events, MouseEvent / KeyboardEvent / InputEvent: https://w3c.github.io/uievents/#interface-mouseevent
 * Upstream: https://github.com/testing-library/user-event/blob/v14.6.14/src/event/createEvent.ts
 */
import {createWindow, installGlobals, type Event} from '@ctrl/dom'
import {userEvent as stockUserEvent} from '@testing-library/user-event'
import {JSDOM} from 'jsdom'
import {describe, expect, test, vi} from 'vitest'
import {createTestWindow} from '../../create-test-window.ts'
import {createEvent} from '../../../src/user-event/event/createEvent.ts'
import ctrlDomUserEvent from '../../../src/user-event/index.ts'

type Win = Record<string, unknown> & {
  MouseEvent: new (type: string, init?: object) => MouseEvent
}

// oxfmt-ignore
const POINTER_MEMBERS = [
  'type', 'bubbles', 'cancelable', 'composed', 'detail', 'which',
  'screenX', 'screenY', 'clientX', 'clientY', 'x', 'y',
  'ctrlKey', 'shiftKey', 'altKey', 'metaKey', 'button', 'buttons',
  'pointerId', 'width', 'height', 'pressure', 'tangentialPressure',
  'tiltX', 'tiltY', 'twist', 'pointerType', 'isPrimary',
] as const

function snapshotPointer(e: Event, window: Win) {
  const rec = e as unknown as Record<string, unknown>
  const out: Record<string, unknown> = {
    constructor: e.constructor.name,
    instanceOfMouseEvent: e instanceof window.MouseEvent,
    toStringTag: Object.prototype.toString.call(e),
  }
  for (const k of POINTER_MEMBERS) out[k] = rec[k]
  return out
}

function makeEnv(kind: 'jsdom' | 'ctrl-dom') {
  const html =
    '<!doctype html><html><body><button id="a">a</button><span id="b">b</span><input id="i"></body></html>'
  if (kind === 'jsdom') {
    const dom = new JSDOM(html, {pretendToBeVisual: true})
    delete (dom.window as unknown as Record<string, unknown>).PointerEvent
    return {
      window: dom.window as unknown as Win,
      document: dom.window.document,
      close: () => dom.window.close(),
    }
  }
  const win = createWindow({compat: 'jsdom-26', html})
  const host: Record<string, unknown> = {}
  const uninstall = installGlobals(win, host)
  return {
    window: host as Win,
    document: win.document as unknown as Document,
    close() {
      uninstall()
      win.close()
    },
  }
}

describe('PointerEvent missing from the window — https://w3c.github.io/pointerevents/#pointerevent-interface', () => {
  test('fallback events use prototype getters with zero Object.defineProperty calls unless layout coords are given', () => {
    const window = createTestWindow()
    Object.defineProperty(window, 'PointerEvent', {
      value: undefined,
      configurable: true,
    })
    const el = window.document.body!.appendChild(
      window.document.createElement('button'),
    )
    const native = new (
      window as unknown as {MouseEvent: new (type: string) => object}
    ).MouseEvent('pointerdown')

    using defineProperty = vi.spyOn(Object, 'defineProperty')
    const event = createEvent('pointerdown', el as never, {
      pointerType: 'pen',
      pointerId: 2,
      buttons: 1,
      isPrimary: true,
      clientX: 3,
    }) as unknown as Record<string, unknown>

    expect(defineProperty).not.toHaveBeenCalled()
    expect(event).toBeInstanceOf(
      (window as unknown as {MouseEvent: new () => unknown}).MouseEvent,
    )
    expect(event.constructor.name).toBe('PointerEvent')
    expect(Object.getOwnPropertyNames(event)).toEqual(
      Object.getOwnPropertyNames(native),
    )
    expect([
      event.pointerType,
      event.pointerId,
      event.width,
      event.height,
      event.pressure,
      event.isPrimary,
      event.buttons,
      event.clientX,
      event.pageX,
    ]).toEqual(['pen', 2, 1, 1, 0.5, true, 1, 3, 3])

    // Explicit layout coords override pageX/offsetX just like createNativeEvent.
    const withCoords = createEvent(
      'pointerdown',
      el as never,
      {
        clientX: 3,
        pageX: 40,
        offsetX: 5,
      } as never,
    ) as unknown as Record<string, unknown>
    expect([withCoords.clientX, withCoords.pageX, withCoords.offsetX]).toEqual([
      3, 40, 5,
    ])
  })

  test('under jsdom-26, click/touch/modifiers match stock user-event and reuse one fallback class', async ({
    onTestFinished,
  }) => {
    const types = [
      'pointerdown',
      'pointermove',
      'pointerup',
      'mousedown',
      'mouseup',
      'click',
      'contextmenu',
    ]
    const run = async (
      kind: 'jsdom' | 'ctrl-dom',
      ue: typeof stockUserEvent,
    ) => {
      const env = makeEnv(kind)
      onTestFinished(() => env.close())
      const events: Event[] = []
      for (const t of types) {
        env.document.addEventListener(t, (e: unknown) =>
          events.push(e as Event),
        )
      }
      const user = ue.setup({document: env.document} as never)
      const a = env.document.getElementById('a')!
      const b = env.document.getElementById('b')!
      await user.keyboard('{Shift>}')
      await user.click(a)
      await user.pointer([
        {keys: '[MouseRight]', target: a, coords: {clientX: 10, clientY: 20}},
        {keys: '[TouchA>]', target: a},
        {keys: '[TouchB>]', target: b},
        {keys: '[/TouchB][/TouchA]'},
      ])
      return {
        events,
        snapshots: events.map(e => snapshotPointer(e, env.window)),
      }
    }

    const expected = await run('jsdom', stockUserEvent)
    const actual = await run(
      'ctrl-dom',
      ctrlDomUserEvent as unknown as typeof stockUserEvent,
    )

    expect(actual.snapshots).toEqual(expected.snapshots)
    const pointerEvents = actual.events.filter(
      e => e.constructor.name === 'PointerEvent',
    )
    expect(pointerEvents.length).toBeGreaterThan(0)
    expect(new Set(pointerEvents.map(e => e.constructor)).size).toBe(1)
    for (const e of pointerEvents) {
      expect(Object.getOwnPropertyNames(e)).toEqual(['isTrusted'])
    }
  })
})

describe('test-installed event subclasses — https://w3c.github.io/uievents/#interface-mouseevent', () => {
  test('reads window constructors per event and gives subclasses fresh init objects', async ({
    onTestFinished,
  }) => {
    const env = makeEnv('ctrl-dom')
    onTestFinished(() => env.close())
    const w = env.window
    const d = env.document
    const user = ctrlDomUserEvent.setup({document: d as never})
    const btn = d.getElementById('a')!
    const input = d.getElementById('i')!

    const seen: Event[] = []
    for (const t of ['pointerdown', 'mousedown', 'keydown', 'input']) {
      d.addEventListener(t, (e: unknown) => seen.push(e as Event), {
        capture: true,
      })
    }

    // Before installing: fallback PointerEvent.
    await user.click(btn)
    expect(seen.find(e => e.type === 'pointerdown')?.constructor.name).toBe(
      'PointerEvent',
    )

    // Install fake subclasses whose prototype getters read `this._init` (like React Aria's
    // FakePointerEvent): if createEvent passed a reused scratch dict instead of upstream's path,
    // later events would overwrite earlier retained events' values.
    const OrigMouse = w.MouseEvent
    const OrigKb = w.KeyboardEvent as new (t: string, i?: object) => object
    const OrigInput = w.InputEvent as new (t: string, i?: object) => object
    const OrigFocus = w.FocusEvent as new (t: string, i?: object) => object
    w.MouseEvent = class FakeMouseEvent extends OrigMouse {
      _init: Record<string, unknown>
      constructor(t: string, init: Record<string, unknown>) {
        super(t, init)
        this._init = init
      }
      get pageX() {
        return this._init.pageX as number
      }
    } as unknown as Win['MouseEvent']
    w.PointerEvent = class FakePointerEvent extends w.MouseEvent {
      _init: Record<string, unknown>
      constructor(t: string, init: Record<string, unknown>) {
        super(t, init)
        this._init = init
      }
      get pointerType() {
        return (this._init.pointerType as string) ?? 'mouse'
      }
    }
    w.KeyboardEvent = class FakeKeyboardEvent extends OrigKb {
      _init: Record<string, unknown>
      constructor(t: string, init: Record<string, unknown>) {
        super(t, init)
        this._init = init
      }
      get key() {
        return this._init.key as string
      }
    }
    w.InputEvent = class FakeInputEvent extends OrigInput {
      _init: Record<string, unknown>
      constructor(t: string, init: Record<string, unknown>) {
        super(t, init)
        this._init = init
      }
      get data() {
        return this._init.data as string
      }
    }
    w.FocusEvent = class FakeFocusEvent extends OrigFocus {
      _init: Record<string, unknown>
      constructor(t: string, init: Record<string, unknown>) {
        super(t, init)
        this._init = init
      }
    }

    seen.length = 0
    await user.click(btn)
    await user.pointer({keys: '[TouchA]', target: btn, coords: {pageX: 9}})
    await user.type(input, 'ab')

    const byType = (type: string) => seen.filter(e => e.type === type)
    const pointers = byType('pointerdown') as unknown as Array<{
      constructor: {name: string}
      pointerType: string
      pageX: number
    }>
    expect(
      pointers.map(e => [e.constructor.name, e.pointerType, e.pageX]),
    ).toEqual([
      ['FakePointerEvent', 'mouse', 0],
      ['FakePointerEvent', 'touch', 9],
      ['FakePointerEvent', 'mouse', 0],
    ])
    expect(byType('mousedown')[0].constructor.name).toBe('FakeMouseEvent')
    const focusEv = createEvent('focus', btn as never, {
      relatedTarget: input as never,
    }) as unknown as {constructor: {name: string}; relatedTarget: unknown}
    expect(focusEv.constructor.name).toBe('FakeFocusEvent')
    expect(focusEv.relatedTarget).toBe(input)
    const keys = byType('keydown') as unknown as Array<{
      constructor: {name: string}
      key: string
    }>
    const inputs = byType('input') as unknown as Array<{
      constructor: {name: string}
      data: string
    }>
    expect(keys.map(e => [e.constructor.name, e.key])).toEqual([
      ['FakeKeyboardEvent', 'a'],
      ['FakeKeyboardEvent', 'b'],
    ])
    expect(inputs.map(e => [e.constructor.name, e.data])).toEqual([
      ['FakeInputEvent', 'a'],
      ['FakeInputEvent', 'b'],
    ])

    // Delete PointerEvent and restore MouseEvent: back to FallbackPointerEvent.
    delete w.PointerEvent
    w.MouseEvent = OrigMouse
    seen.length = 0
    await user.click(btn)
    expect(byType('pointerdown')[0].constructor.name).toBe('PointerEvent')
    expect(byType('mousedown')[0].constructor.name).toBe('MouseEvent')
  })
})
