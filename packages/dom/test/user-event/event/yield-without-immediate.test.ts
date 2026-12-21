/**
 * The yield between actions on the idle-skipping clock when the global has no setImmediate, as in
 * @ctrl/dom-jest-environment and jest-environment-jsdom (src/utils/misc/wait.ts;
 * docs/deviations.md, "user-event `delay: 0`").
 *
 * Spec: HTML Standard — Event loop processing model:
 *   https://html.spec.whatwg.org/multipage/webappapis.html#event-loop-processing-model
 */
import {setImmediate as nodeSetImmediate} from 'node:timers'
import {clockStats} from '@ctrl/dom/internal'
import {afterEach, beforeEach, describe, expect, test, vi} from 'vitest'
import userEvent from '../../../src/user-event/index.ts'

let button: HTMLButtonElement

beforeEach(() => {
  button = document.createElement('button')
  document.body.append(button)
  vi.stubGlobal('setImmediate', undefined)
})

afterEach(() => {
  vi.unstubAllGlobals()
  button.remove()
})

describe('no global setImmediate — https://html.spec.whatwg.org/multipage/webappapis.html#event-loop-processing-model', () => {
  test('a click schedules no timer', async () => {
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
    const clicked = vi.fn()
    button.addEventListener('click', clicked)

    await userEvent.click(button as never)

    expect(clockStats()).not.toBeNull()
    expect(clicked).toHaveBeenCalledTimes(1)
    expect(delays).toEqual([])
  })

  test('immediates a keystroke queued through node:timers finish before the next keystroke', async () => {
    const log: string[] = []
    const later = (hops: number, done: () => void): void => {
      nodeSetImmediate(() => (hops === 1 ? done() : later(hops - 1, done)))
    }
    button.addEventListener('keydown', e => {
      const key = (e as unknown as {key: string}).key
      log.push(`keydown ${key}`)
      later(3, () => log.push(`${key} done`))
    })
    button.focus()

    await userEvent.keyboard('ab')

    expect(log).toEqual(['keydown a', 'a done', 'keydown b', 'b done'])
  })
})
