// @vitest-environment-options {"timeSkip": false}
/**
 * The yield between actions in real time (timeSkip: false), the only mode in which
 * @ctrl/dom/user-event may replace upstream's `setTimeout(resolve, 0)` with `setImmediate`
 * (src/utils/misc/wait.ts; docs/deviations.md, "user-event `delay: 0`"): every timer upstream's
 * wait would run must still run before the next action. Each scenario runs with
 * @ctrl/dom/user-event and with stock @testing-library/user-event@14.6.8; the assertions are
 * identical, except where a row is marked as @ctrl/dom's own promise.
 */

import {clockStats} from '@ctrl/dom/internal'
import {userEvent as stockUserEvent} from '@testing-library/user-event'
import {describe, expect, test} from 'vitest'
import ctrlDomUserEvent from '../../../src/user-event/index.ts'

type UE = typeof stockUserEvent

const impls: Array<[name: string, userEvent: UE]> = [
  ['@ctrl/dom/user-event', ctrlDomUserEvent as unknown as UE],
  ['@testing-library/user-event', stockUserEvent],
]

/** Real time, busy: each step of the chains below costs this much whatever the machine's load. */
function busy(ms: number): void {
  const end = performance.now() + ms
  while (performance.now() < end);
}

/**
 * `steps` setImmediate tasks one after another, each busy for 2 ms (React's scheduler working
 * through render → commit → effects → render, a new immediate per slice); `done` after the last.
 */
function busyImmediateChain(steps: number, done: () => void): void {
  const step = (left: number) => {
    busy(2)
    if (left > 1) setImmediate(step, left - 1)
    else done()
  }
  setImmediate(step, steps)
}

/** Resolves once `log` has `entry`, polling once per event-loop turn. */
function logged(log: string[], entry: string): Promise<void> {
  return new Promise<void>(resolve => {
    const poll = () => (log.includes(entry) ? resolve() : setImmediate(poll))
    poll()
  })
}

test('this file runs without idle time skipping', () => {
  expect(clockStats()).toBeNull()
})

describe.each(impls)('%s', (name, userEvent) => {
  test('a click presses before a chain of busy immediates has finished that a timer firing in the wait between the pointer move and the press started', async () => {
    // Downstream regression (Sentry's settingsNavigationTour.spec, tempest/index.spec): a mocked
    // response or TanStack Query's notification timer fires inside one of the click's waits and
    // starts React's render → effect → render chain; upstream's 1 ms wait lets through about
    // one step of it before the press, not the whole chain.
    const input = document.createElement('input')
    document.body.append(input)
    const log: string[] = []
    input.addEventListener(
      'pointermove',
      () =>
        void setTimeout(
          () => busyImmediateChain(10, () => log.push('chain done')),
          0,
        ),
      {once: true},
    )
    input.addEventListener('pointerdown', () => log.push('pointerdown'))
    try {
      await userEvent.click(input)
      await logged(log, 'chain done')
      expect(log).toEqual(['pointerdown', 'chain done'])
    } finally {
      input.remove()
    }
  })

  test("a click presses before a chain of busy immediates queued before the call has finished: each wait lets through what upstream's 1 ms timer would", async () => {
    // Downstream regression (Sentry's settingsNavigationTour.spec): a tour that opens on its own
    // after a mocked response (TanStack Query's notification, then React renders and effects)
    // must open after a click made right away, as with stock user-event, not before it.
    const input = document.createElement('input')
    document.body.append(input)
    const log: string[] = []
    input.addEventListener('pointerdown', () => log.push('pointerdown'))
    try {
      busyImmediateChain(10, () => log.push('chain done'))
      await userEvent.click(input)
      await logged(log, 'chain done')
      expect(log).toEqual(['pointerdown', 'chain done'])
    } finally {
      input.remove()
    }
  })

  // @ctrl/dom/user-event's own promise (stock's 1 ms timer fires after the first step): React work
  // an action started is finished before the next action, however long each slice takes.
  test.skipIf(name === '@testing-library/user-event')(
    'a chain of busy immediates the previous keystroke started has finished before the next keystroke',
    async () => {
      const input = document.createElement('input')
      document.body.append(input)
      const log: string[] = []
      input.addEventListener('keydown', e => {
        const key = (e as unknown as {key: string}).key
        log.push(`keydown ${key}`)
        busyImmediateChain(4, () => log.push(`chain ${key} done`))
      })
      try {
        input.focus()
        await userEvent.keyboard('ab')
        expect(log).toEqual([
          'keydown a',
          'chain a done',
          'keydown b',
          'chain b done',
        ])
      } finally {
        input.remove()
      }
    },
  )

  test('a 0 ms timer scheduled while another timer is cleared has run when the call resolves', async () => {
    // Downstream regression (Base UI Select typeahead): clear-then-schedule leaves the number
    // of active timers unchanged, so the yield must count timer creation, not live timers.
    const button = document.createElement('button')
    document.body.append(button)
    let pending: ReturnType<typeof setTimeout> | undefined
    let commit: ReturnType<typeof setTimeout> | undefined
    let committed = ''
    button.addEventListener('keydown', e => {
      clearTimeout(pending)
      commit = setTimeout(
        () => (committed = (e as unknown as {key: string}).key),
        0,
      )
    })
    try {
      button.focus()
      const user = userEvent.setup()
      const commits: string[] = []
      for (let i = 0; i < 30; i++) {
        committed = ''
        pending = setTimeout(() => {}, 10_000)
        try {
          await user.keyboard('a')
          commits.push(committed)
        } finally {
          clearTimeout(pending)
          clearTimeout(commit)
        }
      }
      expect(commits).toEqual(Array(30).fill('a'))
    } finally {
      button.remove()
    }
  })

  test('a 0 ms timer scheduled before the API call runs before its first action', async () => {
    // Downstream regression (Base UI Select: focus inside act() schedules a 0 ms timer that
    // registers the list; the keydown must see it). Upstream's wait before the first action
    // flushes it, so the yield must consider timers that were already pending.
    const button = document.createElement('button')
    document.body.append(button)
    let ready = false
    const seen: boolean[] = []
    button.addEventListener('keydown', () => seen.push(ready))
    try {
      button.focus()
      const user = userEvent.setup()
      for (let i = 0; i < 20; i++) {
        ready = false
        const pending = setTimeout(() => (ready = true), 0)
        try {
          await user.keyboard('a')
        } finally {
          clearTimeout(pending)
        }
      }
      expect(seen).toEqual(Array(20).fill(true))
    } finally {
      button.remove()
    }
  })
})
