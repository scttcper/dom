/**
 * getTabDestination (packages/user-event/src/utils/focus/getTabDestination.ts) reads each
 * tabindex once and skips the sort when every value is 0; it must pick the element upstream's
 * function picks, for any mix of tabindex values (positive, negative, zero, missing, invalid),
 * disabled controls and radio groups.
 *
 * Specs: HTML — sequential focus navigation order: https://html.spec.whatwg.org/#sequential-focus-navigation-order
 *   (user-event approximates it; the oracle here is upstream, not the spec)
 * Upstream: https://github.com/testing-library/user-event/blob/v14.6.8/src/utils/focus/getTabDestination.ts
 */
import {getTabDestination as upstream} from '@testing-library/user-event/dist/esm/utils/focus/getTabDestination.js'
import {describe, expect, test, vi} from 'vitest'
import {getTabDestination} from '../../src/utils/focus/getTabDestination.ts'
import {isFocusable} from '../../src/utils/focus/isFocusable.ts'
import {FOCUSABLE_SELECTOR} from '../../src/utils/focus/selector.ts'

/** mulberry32: a seeded PRNG whose every output bit is usable (an LCG's low bits cycle). */
function mulberry32(seed: number): (n: number) => number {
  let a = seed >>> 0
  return n => {
    a = (a + 0x6d2b79f5) >>> 0
    let t = a
    t = Math.imul(t ^ (t >>> 15), t | 1)
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61)
    return ((((t ^ (t >>> 14)) >>> 0) / 4294967296) * n) | 0
  }
}

function outcome(f: () => unknown): unknown {
  try {
    return f()
  } catch (e) {
    return `throws ${String(e)}`
  }
}

const TABINDEX = [null, null, null, '0', '-1', '1', '2', '3', 'x', ' 2 ', '1e1']

describe('getTabDestination — https://html.spec.whatwg.org/#sequential-focus-navigation-order', () => {
  test('forward navigation from the last focusable control returns to the body', () => {
    document.body.innerHTML = '<button>First</button><button>Last</button>'
    const [, last] = document.querySelectorAll('button')

    expect(getTabDestination(last as never, false)).toBe(document.body)
  })

  test.each([
    ['explicit tab order', ' tabindex="2"', ' tabindex="1"'],
    ['document order', '', ''],
  ])(
    'matches upstream across forms, disabled groups and radios in %s',
    (_order, firstTabIndex, secondTabIndex) => {
      document.body.innerHTML = `
      <button>First</button>
      <form><input type="radio" name="delivery" checked${firstTabIndex}></form>
      <fieldset disabled>
        <legend><button>Legend</button></legend>
        <input type="radio" name="plan" checked>
      </fieldset>
      <form>
        <input type="radio" name="plan">
        <input type="radio" name="delivery" checked${secondTabIndex}>
        <input type="radio" name="plan">
        <input type="radio" name="constructor">
      </form>
      <button>Last</button>
    `
      const controls = [
        document.body,
        ...document.querySelectorAll('button, input'),
      ]
      for (const [index, el] of controls.entries()) {
        for (const shift of [false, true]) {
          expect(
            outcome(() => getTabDestination(el as any, shift)),
            `control ${index}, shift=${shift}`,
          ).toBe(outcome(() => upstream(el, shift)))
        }
      }
    },
  )

  test('checks visibility on ancestors and honors a replacement getComputedStyle', () => {
    document.body.innerHTML = `
      <div style="visibility: hidden"><button style="visibility: visible">Hidden</button></div>
      <button style="visibility: collapse">Collapsed</button>
      <button>Last</button>
    `
    const [hidden, collapsed, last] = document.querySelectorAll('button')
    expect(getTabDestination(document.body as any, false)).toBe(collapsed)

    const view = document.defaultView!
    const style = view.getComputedStyle.bind(view)
    using override = vi
      .spyOn(view, 'getComputedStyle')
      .mockImplementation(el =>
        el === collapsed ? style(hidden.parentElement!) : style(el),
      )
    expect(getTabDestination(document.body as any, false)).toBe(last)
    expect(override).toHaveBeenCalledWith(collapsed)
  })

  test('picks what upstream picks from every element, both directions, over 200 random forms', () => {
    const forms = 200
    const controlsPerForm = 12
    expect.assertions(forms * (controlsPerForm + 1) * 2)
    const rnd = mulberry32(7)
    for (let round = 0; round < forms; round++) {
      let html = ''
      for (let i = 0; i < controlsPerForm; i++) {
        const t = TABINDEX[rnd(TABINDEX.length)]
        const ti = t === null ? '' : ` tabindex="${t}"`
        const dis = rnd(6) === 0 ? ' disabled' : ''
        switch (rnd(5)) {
          case 0:
            html += `<input${ti}${dis}>`
            break
          case 1:
            html += `<button${ti}${dis}>b</button>`
            break
          case 2:
            html += `<input type="radio" name="g${rnd(2)}"${rnd(3) === 0 ? ' checked' : ''}${ti}${dis}>`
            break
          case 3:
            html += `<div${t === null ? ' tabindex="0"' : ti}>d</div>`
            break
          default:
            html += `<a href="#"${ti}>a</a>`
        }
      }
      document.body.innerHTML = html
      const candidates = [document.body, ...Array.from(document.body.children)]
      for (const active of candidates) {
        for (const shift of [false, true]) {
          // Shift+Tab from an element missing from the list (disabled, negative tabindex) throws
          // in upstream too (its index walks to -2): compare outcomes, errors included.
          expect(outcome(() => getTabDestination(active as any, shift))).toBe(
            outcome(() => upstream(active, shift)),
          )
        }
      }
    }
  })

  test('isFocusable matches FOCUSABLE_SELECTOR across all HTML, SVG, case, and namespaced-attribute branches', () => {
    document.body.innerHTML = `
      <input>
      <input type="text">
      <input type="hidden">
      <input type="HIDDEN">
      <input type="hidden" tabindex="0">
      <input type="hidden" contenteditable="">
      <input disabled>
      <input disabled tabindex="0">
      <input disabled contenteditable="true">
      <input disabled contenteditable="TRUE">
      <button>b</button>
      <button disabled>b</button>
      <button disabled contenteditable="">b</button>
      <select></select>
      <select disabled></select>
      <textarea></textarea>
      <textarea disabled></textarea>
      <a>no href</a>
      <a href="">empty href</a>
      <a href="#x">href</a>
      <details><summary>s</summary></details>
      <div><summary>orphan</summary></div>
      <div tabindex="0">t</div>
      <div tabindex="0" disabled>td</div>
      <div contenteditable="">ce</div>
      <div contenteditable="true">cet</div>
      <div contenteditable="false">cef</div>
      <fieldset disabled><legend><button>l</button></legend></fieldset>
      <svg><g tabindex="0"></g></svg>
    `
    // Namespaced attributes must not satisfy unprefixed CSS attribute selectors.
    const nsLink = document.createElement('a')
    nsLink.setAttributeNS('http://www.w3.org/1999/xlink', 'xlink:href', '#ns')
    document.body.append(nsLink)
    const nsDisabledBtn = document.createElement('button')
    nsDisabledBtn.setAttributeNS('http://example.com/ns', 'x:disabled', '')
    document.body.append(nsDisabledBtn)

    const all = Array.from(document.body.querySelectorAll('*'))
    expect(all.length).toBeGreaterThan(25)
    for (const el of all) {
      expect(isFocusable(el as any), el.outerHTML).toBe(
        el.matches(FOCUSABLE_SELECTOR),
      )
    }
  })
})
