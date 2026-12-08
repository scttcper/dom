import {expect, test, vi} from 'vitest'
import {
  createConfig,
  createInstance,
} from '../../../src/user-event/setup/setup.ts'
import {assertPointerEvents} from '../../../src/user-event/utils/pointer/cssPointerEvents.ts'

// Modern DOMs resolve inherited values in getComputedStyle. Force the fallback style walk to
// exercise the inherited diagnostics in the upstream suite.
// https://github.com/testing-library/user-event/blob/v14.6.14/tests/utils/pointer/cssPointerEvents.ts
test.each([
  ['span[data-testid]', ['   SPAN(testId=target)']],
  ['button', ['   BUTTON(label=foo)']],
  ['input', ['   LABEL', '    INPUT(label=An input element with a reall…)']],
] as const)(
  'reports the declaring ancestor and blocked %s',
  (selector, targetLines) => {
    document.body.innerHTML = `
    <div id="foo" style="pointer-events: none">
      <span id="listlabel">Some list</span>
      <ul aria-labelledby="listlabel">
        <li aria-label="List entry">
          <span data-testid="target"></span>
          <button>foo</button>
          <label>An input element with a really long label text<input></label>
        </li>
      </ul>
    </div>
  `
    const ancestor = document.querySelector('#foo')!
    const target = document.querySelector(selector)!
    using style = vi.spyOn(window, 'getComputedStyle').mockImplementation(
      element =>
        ({
          pointerEvents: element === ancestor ? 'none' : 'inherit',
        }) as CSSStyleDeclaration,
    )

    const {instance} = createInstance(createConfig())
    expect(() => assertPointerEvents(instance, target as never)).toThrow(
      new Error(
        [
          'Unable to perform pointer interaction as the element inherits `pointer-events: none`:',
          '',
          'DIV#foo  <-- This element declared `pointer-events: none`',
          ' UL(label=Some list)',
          '  LI(label=List entry)',
          ...targetLines.slice(0, -1),
          `${targetLines.at(-1)}  <-- Asserted pointer events here`,
        ].join('\n'),
      ),
    )
    expect(style).toHaveBeenLastCalledWith(ancestor)
  },
)
