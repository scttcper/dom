/**
 * Event interfaces the window lacks (src/user-event/event/createEvent.ts): upstream user-event
 * substitutes a bare subclass (e.g. `class PointerEvent extends MouseEvent {}`) and sets every init
 * member with its initializers, about 30 own getters per pointer event.
 * @ctrl/dom-jest-environment hides PointerEvent by default (jsdom 26 parity), so this is the path
 * React Aria's suite takes; the @ctrl/dom path must not drop pointerType/width/pressure there, and
 * builds the event from one init dictionary instead (test/user-event/differential/
 * pointer-event-fallback.test.ts compares every member with upstream on jsdom 26).
 *
 * Specs: Pointer Events — PointerEventInit: https://w3c.github.io/pointerevents/#pointerevent-interface
 * Upstream: https://github.com/testing-library/user-event/blob/v14.6.14/src/event/createEvent.ts
 */
import {createWindow, installGlobals, type Event} from '@ctrl/dom'
import {describe, expect, test, vi} from 'vitest'
import {createTestWindow} from '../../create-test-window.ts'
import {createEvent} from '../../../src/user-event/event/createEvent.ts'
import userEvent from '../../../src/user-event/index.ts'

describe('PointerEvent missing from the window — https://w3c.github.io/pointerevents/#pointerevent-interface', () => {
  test('pointer events are fallback-class instances with the PointerEventInit members set, like upstream', () => {
    const window = createTestWindow()
    Object.defineProperty(window, 'PointerEvent', {
      value: undefined,
      configurable: true,
    })
    const element = window.document.body!.appendChild(
      window.document.createElement('button'),
    )
    const event = createEvent('pointerdown', element as never, {
      pointerType: 'mouse',
      buttons: 1,
      isPrimary: true,
    }) as unknown as Record<string, unknown>
    expect(event).toBeInstanceOf(
      (window as unknown as {MouseEvent: new () => unknown}).MouseEvent,
    )
    expect(event.constructor.name).toBe('PointerEvent')
    expect(event.pointerType).toBe('mouse')
    expect(event.width).toBe(1)
    expect(event.height).toBe(1)
    expect(event.pressure).toBe(0.5)
    expect(event.isPrimary).toBe(true)
    expect(event.buttons).toBe(1)
  })

  test("the fallback's members are prototype getters: user-event defines no property on the event", () => {
    const window = createTestWindow()
    Object.defineProperty(window, 'PointerEvent', {
      value: undefined,
      configurable: true,
    })
    const element = window.document.body!.appendChild(
      window.document.createElement('button'),
    )
    const native = new (
      window as unknown as {MouseEvent: new (type: string) => object}
    ).MouseEvent('pointerdown')
    // `coords` members: user-event spreads them into the init (pageX is not PointerEventInit's).
    const init = {
      pointerType: 'pen',
      pointerId: 2,
      buttons: 1,
      clientX: 3,
      pageX: 4,
    }
    using defineProperty = vi.spyOn(Object, 'defineProperty')
    const event = createEvent('pointerdown', element as never, init)
    expect(defineProperty).not.toHaveBeenCalled()
    expect(Object.getOwnPropertyNames(event)).toEqual(
      Object.getOwnPropertyNames(native),
    )
  })

  test('under the jsdom-26 profile, every pointer event of a click is one class with only native own properties', async ({
    onTestFinished,
  }) => {
    const window = createWindow({
      compat: 'jsdom-26',
      html: '<!doctype html><html><body><button>b</button></body></html>',
    })
    const uninstall = installGlobals(window, {})
    onTestFinished(() => {
      uninstall()
      window.close()
    })
    const {document} = window
    const events: Event[] = []
    for (const type of ['pointerdown', 'pointerup', 'click'])
      document.addEventListener(type, e => events.push(e as never))
    const user = userEvent.setup({document: document as never})
    await user.click(document.querySelector('button') as never)

    expect(events.map(e => e.type)).toEqual([
      'pointerdown',
      'pointerup',
      'click',
    ])
    expect(new Set(events.map(e => e.constructor)).size).toBe(1)
    expect(events[0].constructor.name).toBe('PointerEvent')
    expect(events.map(e => Object.getOwnPropertyNames(e))).toEqual([
      ['isTrusted'],
      ['isTrusted'],
      ['isTrusted'],
    ])
  })
})
