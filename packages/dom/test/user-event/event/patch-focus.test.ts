/**
 * HTML Standard — Focus update steps: https://html.spec.whatwg.org/#focus-update-steps
 * Upstream focus patch tests: https://github.com/testing-library/user-event/blob/v14.6.14/tests/document/patchFocus.ts
 */
import {createWindow, HTMLElement, type CustomElementRegistry} from '@ctrl/dom'
import {describe, expect, onTestFinished, test} from 'vitest'
import {patchFocus} from '../../../src/user-event/document/patchFocus.ts'
import type {
  Document,
  FocusEvent,
  HTMLElement as UserEventHTMLElement,
} from '../../../src/user-event/dom-types.ts'

function setup() {
  const window = createWindow()
  onTestFinished(() => window.close())
  const document = window.document as unknown as Document
  let active: HTMLElement | null = null

  // Model the hidden document that needs the patch. The methods only update
  // activeElement, so all focus events observed here come from patchFocus.
  Object.defineProperties(document, {
    visibilityState: {value: 'hidden'},
    activeElement: {get: () => active ?? document.body},
  })
  class SilentFocusTarget extends HTMLElement {
    focus() {
      active = this
    }

    blur() {
      active = null
    }
  }
  patchFocus({
    prototype: SilentFocusTarget.prototype as unknown as UserEventHTMLElement,
  })
  const customElements = window.customElements as CustomElementRegistry
  customElements.define('silent-focus-target', SilentFocusTarget)
  document.body.innerHTML =
    '<silent-focus-target id="a"></silent-focus-target><silent-focus-target id="b"></silent-focus-target>'

  const a = document.querySelector('#a')!
  const b = document.querySelector('#b')!
  const events: Array<[string, string, string | null]> = []
  for (const target of [a, b]) {
    for (const type of ['focus', 'focusin', 'blur', 'focusout']) {
      target.addEventListener(type, (event: FocusEvent) => {
        const relatedTarget = event.relatedTarget as UserEventHTMLElement | null
        events.push([target.id, type, relatedTarget?.id ?? null])
      })
    }
  }

  return {a, b, document, events}
}

describe('Focus update steps — https://html.spec.whatwg.org/#focus-update-steps', () => {
  test('patchFocus emits focus and blur events with the correct related targets', () => {
    const {a, b, document, events} = setup()

    a.focus()
    expect(document.activeElement).toBe(a)
    b.focus()
    expect(document.activeElement).toBe(b)
    a.blur()
    expect(document.activeElement).toBe(b)
    b.blur()
    expect(document.activeElement).toBe(document.body)

    expect(events).toEqual([
      ['a', 'focus', null],
      ['a', 'focusin', null],
      ['a', 'blur', 'b'],
      ['a', 'focusout', 'b'],
      ['b', 'focus', 'a'],
      ['b', 'focusin', 'a'],
      ['b', 'blur', null],
      ['b', 'focusout', null],
    ])
  })

  test('patchFocus omits focusin when a focus listener blurs the target', () => {
    const {a, document, events} = setup()
    a.addEventListener('focus', () => a.blur())

    a.focus()

    expect(document.activeElement).toBe(document.body)
    expect(events).toEqual([
      ['a', 'focus', null],
      ['a', 'blur', null],
      ['a', 'focusout', null],
    ])
  })
})
