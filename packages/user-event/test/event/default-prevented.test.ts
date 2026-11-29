/**
 * Default behavior and cancellation of the events user-event dispatches on @ctrl/dom.
 *
 * user-event implements an event's default behavior itself (typing a key, activating a label's
 * control) and has to keep the DOM from doing it too. Upstream cancels the event before
 * dispatching it and fakes `defaultPrevented` / `preventDefault` with two own properties per
 * event (https://github.com/testing-library/user-event/blob/v14.6.8/src/event/dispatchEvent.ts).
 * On @ctrl/dom the event carries a flag that makes dispatch skip activation behavior instead
 * (packages/dom/src/events/Event.ts `suppressActivation`), and the canceled flag is the
 * listeners' own. The tests listen to events that have a behavior in user-event: `keypress`
 * (typing the character; a printable key's `keydown` has none and is dispatched as is) and a
 * `click` on a label.
 *
 * Specs:
 *   DOM §2.2 Event: canceled flag, preventDefault(), defaultPrevented, returnValue — https://dom.spec.whatwg.org/#canceled-flag
 *   DOM §2.9 dispatch, steps 5.4–5.5 and 11 (activation behavior) — https://dom.spec.whatwg.org/#concept-event-dispatch
 *   DOM §2.10 inner invoke, step 10 (passive listeners) — https://dom.spec.whatwg.org/#concept-event-listener-inner-invoke
 *   HTML §8.1.8.1 the event handler processing algorithm, step 5 (return value false) — https://html.spec.whatwg.org/#the-event-handler-processing-algorithm
 *   HTML §4.10.4 the label element's activation behavior — https://html.spec.whatwg.org/#the-label-element
 */

import {describe, expect, test} from 'vitest'
import ctrlDomUserEvent from '../../src/index.ts'

type CtrlDomDom = {
  createWindow(options?: {html?: string}): {document: Document}
}
const ctrlDom = (await import('@ctrl/dom' as string).catch(
  () => null,
)) as CtrlDomDom | null

function setup(body: string) {
  const {document} = ctrlDom!.createWindow({
    html: `<!doctype html><html><body>${body}</body></html>`,
  })
  const user = ctrlDomUserEvent.setup({document: document as never})
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const $ = (id: string) => document.getElementById(id) as any
  return {document, user, $}
}

describe.skipIf(ctrlDom === null)(
  'canceled flag of dispatched events — https://dom.spec.whatwg.org/#canceled-flag',
  () => {
    test('defaultPrevented is false until a listener calls preventDefault(), then true for later listeners; the behavior is skipped', async () => {
      const {user, $} = setup('<input id="i">')
      const seen: boolean[] = []
      $('i').addEventListener('keypress', (e: Event) => {
        seen.push(e.defaultPrevented)
        if ((e as KeyboardEvent).key === 'b') e.preventDefault()
        seen.push(e.defaultPrevented)
      })
      $('i').addEventListener('keypress', (e: Event) => {
        seen.push(e.defaultPrevented)
      })
      await user.type($('i'), 'abc')
      // a: [false, false, false], b: [false, true, true], c: [false, false, false]
      expect(seen).toEqual([
        false,
        false,
        false,
        false,
        true,
        true,
        false,
        false,
        false,
      ])
      expect($('i').value).toBe('ac')
    })

    test('the events are not given own defaultPrevented / preventDefault properties', async () => {
      const {user, $} = setup('<input id="i">')
      const own: string[][] = []
      $('i').addEventListener('keypress', (e: Event) => {
        own.push(
          Object.getOwnPropertyNames(e).filter(
            name => name === 'defaultPrevented' || name === 'preventDefault',
          ),
        )
      })
      await user.type($('i'), 'a')
      expect(own).toEqual([[]])
    })
  },
)

describe.skipIf(ctrlDom === null)(
  'activation behavior — https://dom.spec.whatwg.org/#concept-event-dispatch',
  () => {
    test('a click on a label activates its control once: user-event dispatches the click at the control, the DOM does not', async () => {
      const {user, $} = setup(
        '<label id="l" for="c">label</label><input id="c" type="checkbox">',
      )
      let clicks = 0
      $('c').addEventListener('click', () => clicks++)
      await user.click($('l'))
      expect([clicks, $('c').checked]).toEqual([1, true])
    })

    test('a click listener on the label that calls preventDefault() keeps the control from being activated', async () => {
      const {user, $} = setup(
        '<label id="l" for="c">label</label><input id="c" type="checkbox">',
      )
      let clicks = 0
      $('c').addEventListener('click', () => clicks++)
      $('l').addEventListener('click', (e: Event) => e.preventDefault())
      await user.click($('l'))
      expect([clicks, $('c').checked]).toEqual([0, false])
    })
  },
)

// Where upstream's faked `preventDefault` differs from a browser, @ctrl/dom follows the browser
// (docs/deviations.md, user-event): upstream counts only calls of its own `preventDefault`.
describe.skipIf(ctrlDom === null)(
  'other ways of setting or not setting the canceled flag (ours: as a browser, unlike upstream on jsdom)',
  () => {
    test('returnValue = false cancels the event (https://dom.spec.whatwg.org/#dom-event-returnvalue): the key is not typed', async () => {
      const {user, $} = setup('<input id="i">')
      $('i').addEventListener('keypress', (e: Event) => {
        if ((e as KeyboardEvent).key === 'b') e.returnValue = false
      })
      await user.type($('i'), 'abc')
      expect($('i').value).toBe('ac')
    })

    test('an event handler IDL attribute returning false cancels the event (event handler processing algorithm, step 5): the key is not typed', async () => {
      const {user, $} = setup('<input id="i">')
      $('i').onkeypress = (e: KeyboardEvent) => e.key !== 'b'
      await user.type($('i'), 'abc')
      expect($('i').value).toBe('ac')
    })

    test('an onclick handler on a label returning false keeps the control from being activated', async () => {
      const {user, $} = setup(
        '<label id="l" for="c">label</label><input id="c" type="checkbox">',
      )
      let clicks = 0
      $('c').addEventListener('click', () => clicks++)
      $('l').onclick = () => false
      await user.click($('l'))
      expect([clicks, $('c').checked]).toEqual([0, false])
    })

    test('returnValue reads true in a listener until the event is canceled (https://dom.spec.whatwg.org/#dom-event-returnvalue)', async () => {
      const {user, $} = setup('<input id="i">')
      const seen: boolean[] = []
      $('i').addEventListener('keypress', (e: Event) => {
        seen.push(e.returnValue)
        e.preventDefault()
        seen.push(e.returnValue)
      })
      await user.type($('i'), 'a')
      expect(seen).toEqual([true, false])
    })

    test('preventDefault() in a passive listener is ignored (inner invoke, step 10): the key is typed', async () => {
      const {user, $} = setup('<input id="i">')
      const seen: boolean[] = []
      $('i').addEventListener(
        'keypress',
        (e: Event) => {
          e.preventDefault()
          seen.push(e.defaultPrevented)
        },
        {passive: true},
      )
      await user.type($('i'), 'a')
      expect(seen).toEqual([false])
      expect($('i').value).toBe('a')
    })
  },
)
