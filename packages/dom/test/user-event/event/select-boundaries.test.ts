/**
 * selectBoundaries (packages/user-event/src/event/selection/selectBoundaries.ts) replaces
 * upstream's `selection.removeAllRanges(); selection.addRange(range.cloneRange())` in the mouse
 * selection code: it must leave the selection upstream's two calls leave.
 *
 * Specs:
 *   Selection.addRange — https://w3c.github.io/selection-api/#dom-selection-addrange
 *   Selection.setBaseAndExtent — https://w3c.github.io/selection-api/#dom-selection-setbaseandextent
 * Upstream: https://github.com/testing-library/user-event/blob/v14.6.14/src/event/selection/setSelectionPerMouse.ts
 *   and modifySelectionPerMouse.ts
 */
import {describe, expect, onTestFinished, test} from 'vitest'
import {$ranges} from '@ctrl/dom/internal'
import userEvent from '../../../src/user-event/index.ts'
import {selectBoundaries} from '../../../src/user-event/event/selection/selectBoundaries.ts'

declare const document: any

/** What upstream does with a range of these boundary points. */
function upstream(
  startNode: any,
  startOffset: number,
  endNode: any,
  endOffset: number,
) {
  const range = document.createRange()
  range.setStart(startNode, startOffset)
  range.setEnd(endNode, endOffset)
  const selection = document.getSelection()
  selection.removeAllRanges()
  selection.addRange(range.cloneRange())
}

function snapshot() {
  const s = document.getSelection()
  return {
    rangeCount: s.rangeCount,
    anchor: [s.anchorNode, s.anchorOffset],
    focus: [s.focusNode, s.focusOffset],
    type: s.type,
    direction: s.direction,
    text: s.toString(),
  }
}

describe('selectBoundaries — https://w3c.github.io/selection-api/#dom-selection-addrange', () => {
  test('leaves the selection that adding a range with those boundary points leaves', () => {
    document.body.innerHTML =
      '<p>one <b>two</b> three</p><p>four</p><input value="five">'
    const [first, second] = document.querySelectorAll('p')
    const cases: Array<[any, number, any, number]> = [
      [first.firstChild, 1, first.firstChild, 1],
      [first.firstChild, 0, first.firstChild, 3],
      [first.firstChild, 2, first.lastChild, 4],
      [first, 0, second, 1],
      [first.querySelector('b').firstChild, 1, second.firstChild, 2],
      [document.body, 0, document.body, 3],
    ]
    for (const [sn, so, en, eo] of cases) {
      upstream(sn, so, en, eo)
      const expected = snapshot()
      document.getSelection().collapse(document.body, 0)
      selectBoundaries(document, sn, so, en, eo)
      expect(snapshot()).toEqual(expected)
    }
  })

  test('boundary points outside the document or in a shadow tree empty the selection, as addRange ignores such a range', () => {
    document.body.innerHTML = '<p>text</p><div id="host"></div>'
    const detached = document.createElement('p')
    detached.textContent = 'detached'
    const shadow = document.getElementById('host').attachShadow({mode: 'open'})
    shadow.innerHTML = '<span>shadow</span>'
    for (const node of [detached.firstChild, shadow.firstChild.firstChild]) {
      document.getSelection().selectAllChildren(document.body)
      upstream(node, 0, node, 2)
      const expected = snapshot()
      document.getSelection().selectAllChildren(document.body)
      selectBoundaries(document, node, 0, node, 2)
      expect(snapshot()).toEqual(expected)
      expect(expected.rangeCount).toBe(0)
    }
  })

  test('repeated mouse clicks leave no live range behind: the anchor of a press is unregistered when the press ends', async () => {
    document.body.innerHTML =
      '<button>One</button><button>Two</button><p>Some text</p>'
    const [first, second] = document.querySelectorAll('button')
    const p = document.querySelector('p')
    const user = userEvent.setup()

    // The selection keeps one range of its own once a click has put it somewhere.
    await user.click(first)
    await user.click(p)
    const afterFirstClicks = document[$ranges].refs.length
    await user.click(second)
    await user.click(p)
    await user.click(first)
    await user.click(p)
    await user.click(second)
    expect(document[$ranges].refs.length).toBe(afterFirstClicks)
  })

  // The anchor of a press is a live range (https://dom.spec.whatwg.org/#concept-live-range), as
  // upstream's `document.createRange()` is: what the page does to the DOM between mousedown and
  // the next move moves it (replace data https://dom.spec.whatwg.org/#concept-cd-replace step 8,
  // remove https://dom.spec.whatwg.org/#concept-node-remove steps 4-7).
  test('the anchor of a press follows a text change before the drag: its offset moves to the replaced data, not to the old offset clamped', async () => {
    document.body.innerHTML = '<p>abcdefghij</p>'
    const p = document.querySelector('p')
    const text = p.firstChild
    const user = userEvent.setup()

    await user.pointer({keys: '[MouseLeft>]', target: p, offset: 8})
    text.data = 'hi'
    await user.pointer([{target: p, offset: 1}, {keys: '[/MouseLeft]'}])
    expect(document.getSelection().toString()).toBe('h')
  })

  test('the anchor of a press follows the removal of the element it is in: the drag goes on from where the element was', async () => {
    document.body.innerHTML = '<p id="a">first</p><p id="b">second</p>'
    const a = document.getElementById('a')
    const b = document.getElementById('b')
    const user = userEvent.setup()

    await user.pointer({keys: '[MouseLeft>]', target: a, offset: 2})
    a.remove()
    await user.pointer([{target: b, offset: 3}, {keys: '[/MouseLeft]'}])
    expect(document.getSelection().toString()).toBe('sec')
  })

  test('a click where the caret already is still replaces the range: one selectionchange per click (https://w3c.github.io/selection-api/#selectionchange-event)', async () => {
    document.body.innerHTML = '<p>abc</p>'
    const p = document.querySelector('p')
    let changes = 0
    const count = () => changes++
    document.addEventListener('selectionchange', count)
    onTestFinished(() => document.removeEventListener('selectionchange', count))
    const user = userEvent.setup()

    const perClick: number[] = []
    for (let click = 0; click < 3; click++) {
      changes = 0
      await user.click(p)
      await new Promise(resolve => setTimeout(resolve, 15))
      perClick.push(changes)
    }
    expect(perClick).toEqual([1, 1, 1])
  })
})
