/**
 * The yield between actions when the global has no setImmediate, as in @ctrl/dom-jest-environment
 * (src/user-event/utils/misc/wait.ts).
 *
 * Spec: https://html.spec.whatwg.org/multipage/webappapis.html#event-loop-processing-model
 */
import {setImmediate as nodeSetImmediate} from 'node:timers'
import {expect, onTestFinished, test, vi} from 'vitest'
import userEvent from '../../../src/user-event/index.ts'

test('without a global setImmediate, keystrokes schedule no timer and wait for immediates the previous one queued', async () => {
  const original = globalThis.setTimeout
  const delays: unknown[] = []
  // Not a vi.fn(): user-event takes a mocked timer for a faked one.
  const counted = (callback: () => void, delay?: number) => {
    delays.push(delay)
    return original(callback, delay)
  }
  // Preserve the clock's timer marker, as user-event's timer observer does.
  Object.defineProperties(counted, Object.getOwnPropertyDescriptors(original))
  vi.stubGlobal('setTimeout', counted)
  vi.stubGlobal('setImmediate', undefined)
  const button = document.createElement('button')
  document.body.append(button)
  onTestFinished(() => {
    vi.unstubAllGlobals()
    button.remove()
  })
  const log: string[] = []
  button.addEventListener('keydown', e => {
    const {key} = e as unknown as {key: string}
    log.push(`keydown ${key}`)
    nodeSetImmediate(() => {
      // Outlast the millisecond the first wait stands for, as a slow React render does.
      const end = performance.now() + 2
      while (performance.now() < end);
      nodeSetImmediate(() => log.push(`${key} done`))
    })
  })
  button.focus()

  await userEvent.keyboard('ab')

  expect(log).toEqual(['keydown a', 'a done', 'keydown b', 'b done'])
  expect(delays).toEqual([])
})
