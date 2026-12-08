// Ported from @testing-library/user-event v14.6.14 (MIT)
// https://github.com/testing-library/user-event/blob/v14.6.14/src/utils/misc/wait.ts
//
// Deviation (docs/deviations.md, "user-event `delay: 0`"): upstream awaits
// `setTimeout(resolve, delay)` before every keyboard/pointer action and once more when an API
// call finishes. Node clamps a 0 ms timeout to 1 ms, so `type(input, 'hello world')` idles for
// ~14 ms of wall time — the dominant cost of user-event in real suites.
//
// `wait()` keeps upstream semantics exactly. `yieldBetweenActions()` (between actions and at the
// end of every API call) uses it unless all of these hold, in which case it yields with
// `setImmediate` instead:
// - `delay: 0`, the default `advanceTimers`, and `setImmediate` is not faked or spied on;
// - on @ctrl/dom's idle-skipping clock, no timer falls due in the next millisecond: the shortcut
//   then lets that millisecond pass on the clock, as upstream's wait does there (Node's minimum),
//   so time between actions advances as in real time and animation frames still run between
//   actions (React Aria restores focus in one);
// - the timer globals are still the observing wrappers installed below (fake timers or a
//   replaced global turn the shortcut off);
// - no pending timer created through them is due within DUE_SOON_MS — i.e. no timer that
//   upstream's wait would have run (pre-existing 0 ms timers, clear-then-schedule, rAF shims on
//   `setTimeout(0)` all force the upstream wait);
// - the number of live timeouts not created through the wrappers has not grown since the last
//   full wait (timers created through references captured before import).
// So every timer callback upstream's wait would run still runs before the next action and
// before `await user.click()` resolves.
// `setImmediate` is still a macrotask boundary: microtasks, React's scheduler tasks (React
// schedules with `setImmediate` in Node) and their effects run between actions as before. A
// render that runs past React's 5 ms slice (a busy machine) continues in an immediate queued
// behind ours, so after either wait user-event yields again while immediates other than the
// clock's own are queued, up to MAX_YIELD_HOPS (upstream's 1 ms timer can lose that race too).
// That is only for work our own action started: immediates that were already queued when the
// wait first looked (after the microtasks queued so far), with none left over by the previous
// wait of the same API call. Immediates queued before the call's first action or left over by an
// earlier wait, and those a timer or I/O that fired during the wait queued (a mocked response or
// TanStack Query's notification starting React's render → effect → render chain), are someone
// else's: a wait lets them run only for the millisecond upstream's timer would, measured in real
// time from the start of the wait. Otherwise the whole chain ran between two actions that
// upstream separates by about one step of it.

import {
  immediatesPending,
  isClockTimer,
  realNow,
  skipIdleTime,
  yieldZeroDelay,
  type YieldEnd,
} from '../../ctrl-dom.ts'
import {type Instance} from '../../setup/index.ts'

type TimerFn = ((...args: never[]) => unknown) & {
  clock?: unknown
  _isMockFunction?: boolean
}

/** Same detection as @testing-library/dom's `jestFakeTimersAreEnabled`; also matches sinon/vitest (`clock`) and spies. */
function isFaked(fn: TimerFn | undefined): boolean {
  return (
    fn !== undefined &&
    (fn._isMockFunction === true || Object.hasOwn(fn, 'clock'))
  )
}

export function defaultAdvanceTimers(): Promise<void> {
  return Promise.resolve()
}

export function wait(config: Instance['config']) {
  const delay = config.delay
  if (typeof delay !== 'number') {
    return
  }
  return Promise.all([
    new Promise<void>(resolve => globalThis.setTimeout(() => resolve(), delay)),
    config.advanceTimers(delay),
  ])
}

function resolveOnImmediate(resolve: () => void) {
  globalThis.setImmediate(resolve)
}

/** Active (ref'ed) timeouts and intervals in this process. */
/** Queued immediates as of the last countTimeouts() (yieldAndSettle's first look on real timers). */
let immediatesCounted = 0

function countTimeouts(): number {
  const resources = process.getActiveResourcesInfo()
  let n = 0
  let immediates = 0
  for (let i = 0; i < resources.length; i++) {
    const type = resources[i]
    if (type === 'Timeout') n++
    else if (type === 'Immediate') immediates++
  }
  immediatesCounted = immediates
  return n
}

// --- timer deadlines observed through the globals ---------------------------------------
//
// user-event wraps `globalThis.setTimeout`/`setInterval`/`clearTimeout`/`clearInterval` (when
// it is imported and again at the start of each API call if something replaced them) to know
// the deadline of every pending timer created through them. Upstream's wait,
// `setTimeout(resolve, 0)`, runs every timer due within ~1 ms before resolving; skipping it is
// only safe when no pending timer could be due that soon.

/** Timers due within this many ms of now count as "would run during upstream's wait". */
const DUE_SOON_MS = 4
/** A tracked timer this overdue has been cleared by a means we do not observe (e.g. numeric id). */
const STALE_MS = 50

interface PendingTimer {
  due: number
  interval: number
  objectHandle: WeakRef<HostHandle> | null
  primitiveHandle: unknown
}

type TimerGlobals = {
  setTimeout: TimerFn
  setInterval: TimerFn
  clearTimeout: TimerFn
  clearInterval: TimerFn
}
type AnyFn = (...args: unknown[]) => unknown

const pendingTimers = new Set<PendingTimer>()
type HostHandle = {hasRef?: () => boolean; _destroyed?: boolean}
function isObjectHandle(handle: unknown): handle is HostHandle {
  return (
    (typeof handle === 'object' && handle !== null) ||
    typeof handle === 'function'
  )
}
const objectTimers = new WeakMap<HostHandle, PendingTimer>()
const primitiveTimers = new Map<unknown, PendingTimer>()
// A host may cancel the timer through an old clear function, a numeric ID or Symbol.dispose.
// Once the scheduled callback is gone, its deadline can go too.
const collected = new FinalizationRegistry<PendingTimer>(forgetTimer)

function forgetTimer(timer: PendingTimer) {
  if (!pendingTimers.delete(timer)) return
  collected.unregister(timer)
  if (timer.objectHandle === null) {
    if (primitiveTimers.get(timer.primitiveHandle) === timer)
      primitiveTimers.delete(timer.primitiveHandle)
  } else {
    const handle = timer.objectHandle.deref()
    if (handle !== undefined && objectTimers.get(handle) === timer)
      objectTimers.delete(handle)
  }
}

const observed = new WeakMap<TimerFn, keyof TimerGlobals>()

function copyProps(wrapper: object, original: object) {
  // keep `util.promisify.custom`, `__promisify__`, name, length
  Object.defineProperties(wrapper, Object.getOwnPropertyDescriptors(original))
}

function wrapSchedule(name: 'setTimeout' | 'setInterval') {
  const g = globalThis as unknown as TimerGlobals
  const current = g[name]
  if (
    observed.get(current) === name ||
    typeof current !== 'function' ||
    isFaked(current)
  )
    return
  const original = current as unknown as AnyFn
  const isInterval = name === 'setInterval'
  // The clock's timers need no tracking: it knows their deadlines (canYieldWithImmediate).
  if (isClockTimer(original)) {
    observed.set(current, name)
    return
  }
  const wrapper = function (
    this: unknown,
    callback: unknown,
    delay?: unknown,
    ...args: unknown[]
  ) {
    if (typeof callback !== 'function') {
      return original.call(this, callback, delay, ...args)
    }
    const ms = Math.max(1, Number(delay) || 0)
    const timer: PendingTimer = {
      due: performance.now() + ms,
      interval: isInterval ? ms : 0,
      objectHandle: null,
      primitiveHandle: undefined,
    }
    let completed = false
    const run = function (this: unknown, ...runArgs: unknown[]) {
      if (isInterval) timer.due = performance.now() + timer.interval
      else {
        completed = true
        forgetTimer(timer)
      }
      return Reflect.apply(callback, this, runArgs)
    }
    const handle = original.call(this, run, delay, ...args)
    if (completed) return handle
    if (isObjectHandle(handle)) {
      timer.objectHandle = new WeakRef(handle)
      objectTimers.set(handle, timer)
    } else {
      timer.primitiveHandle = handle
      primitiveTimers.set(handle, timer)
    }
    pendingTimers.add(timer)
    collected.register(run, timer, timer)
    return handle
  } as unknown as TimerFn
  copyProps(wrapper, original)
  observed.set(wrapper, name)
  g[name] = wrapper
}

function wrapClear(name: 'clearTimeout' | 'clearInterval') {
  const g = globalThis as unknown as TimerGlobals
  const current = g[name]
  if (
    observed.get(current) === name ||
    typeof current !== 'function' ||
    isFaked(current)
  )
    return
  const original = current as unknown as AnyFn
  const wrapper = function (this: unknown, handle: unknown) {
    const timer = isObjectHandle(handle)
      ? objectTimers.get(handle)
      : primitiveTimers.get(handle)
    if (timer !== undefined) forgetTimer(timer)
    return original.call(this, handle)
  } as unknown as TimerFn
  copyProps(wrapper, original)
  observed.set(wrapper, name)
  g[name] = wrapper
}

function observeTimerGlobals() {
  wrapSchedule('setTimeout')
  wrapSchedule('setInterval')
  wrapClear('clearTimeout')
  wrapClear('clearInterval')
}

function timerGlobalsObserved(): boolean {
  const g = globalThis as unknown as TimerGlobals
  return (
    observed.get(g.setTimeout) === 'setTimeout' &&
    observed.get(g.setInterval) === 'setInterval' &&
    observed.get(g.clearTimeout) === 'clearTimeout' &&
    observed.get(g.clearInterval) === 'clearInterval'
  )
}

/** Whether a timer created through the wrappers may be due within upstream's wait. */
function trackedTimerDueSoon(): boolean {
  if (pendingTimers.size === 0) return false
  const now = performance.now()
  for (const timer of pendingTimers) {
    if (timer.due <= now + DUE_SOON_MS) {
      const destroyed = timer.objectHandle?.deref()?._destroyed
      if (
        destroyed === true ||
        (destroyed === undefined &&
          timer.interval === 0 &&
          timer.due < now - STALE_MS)
      ) {
        forgetTimer(timer)
        continue
      }
      return true
    }
  }
  return false
}

/**
 * Live timeouts not created through the wrappers (created before user-event was imported, or
 * through a reference captured earlier) as of the last full wait. Their deadlines are unknown;
 * any short one was flushed by that wait, so only an increase is suspicious.
 */
let untrackedBaseline = -1

function untrackedTimeouts(): number {
  const live = countTimeouts()
  let trackedRefed = 0
  for (const timer of pendingTimers) {
    const handle = timer.objectHandle?.deref()
    if (handle?._destroyed === true) forgetTimer(timer)
    else if (handle?.hasRef?.() !== false) trackedRefed++
  }
  return live - trackedRefed
}

if (typeof globalThis.setImmediate === 'function') {
  observeTimerGlobals()
}

/**
 * Whether the last wait of the current API call left none of others' immediates queued, so
 * those the next wait finds queued when it first looks were queued by our action since
 * (yieldAndSettle). False at the start of each call: what is queued before its first action is
 * not ours.
 */
let settled = false

/**
 * Start of an API call: re-install the observers if something replaced the timer globals, and
 * count what is queued as not ours (settled).
 */
export function markTimers(config: Instance['config']) {
  settled = false
  if (config.delay === 0 && config.advanceTimers === defaultAdvanceTimers) {
    observeTimerGlobals()
  }
}

/** `delay: 0`, the default `advanceTimers`, and real timers: nothing replaced or faked. */
function realTimersAtZeroDelay(config: Instance['config']): boolean {
  if (config.delay !== 0 || config.advanceTimers !== defaultAdvanceTimers)
    return false
  const setImmediate = globalThis.setImmediate as TimerFn | undefined
  return (
    typeof setImmediate === 'function' &&
    !isFaked(setImmediate) &&
    timerGlobalsObserved()
  )
}

function canYieldWithImmediate(config: Instance['config']): boolean {
  if (!realTimersAtZeroDelay(config)) return false
  // On @ctrl/dom's idle-skipping clock the observed globals' timers are the clock's: upstream's
  // wait runs those due within its 1 ms and no other, which skipIdleTime checks against every one
  // of them. The deadline tracking and the count of Node's Timeouts are for Node's own timers
  // (where the clock's never show up as Timeouts, so that count misread every fired timer).
  if (isClockTimer(globalThis.setTimeout)) return skipIdleTime(1)
  if (trackedTimerDueSoon()) return false
  const untracked = untrackedTimeouts()
  if (untrackedBaseline === -1 || untracked > untrackedBaseline) return false
  if (!skipIdleTime(1)) return false
  untrackedBaseline = untracked
  return true
}

/** Bound on repeated yields while other immediates are queued (a self-rescheduling immediate never settles). */
const MAX_YIELD_HOPS = 20

export function yieldBetweenActions(
  config: Instance['config'],
): Promise<unknown> | undefined {
  // With the shortcut off and nothing to track (fake timers replaced the observed globals), the
  // very promise upstream awaits: callers resolve after as many microtask turns as upstream's.
  // Work that settles in promise reactions (a mutation's onSuccess) races them: one async layer
  // more here, and the setState in onSuccess landed after the call's asyncWrapper had restored
  // React's act environment (Sentry's passwordReset.spec under jest.useFakeTimers()).
  if (!realTimersAtZeroDelay(config) && !timerGlobalsObserved()) {
    return wait(config)
  }
  return yieldAndSettle(config)
}

async function yieldAndSettle(config: Instance['config']) {
  // Others' immediates are our action's work when the previous wait of the call left none and
  // they were queued when this one first looked, before a timer could fire during it.
  let ours = false
  // Real time the wait began (realNow: the clock replaces performance.now). -Infinity: the
  // millisecond upstream's timer stands for is already over when the wait ends.
  let start = -Infinity
  const clockZeroDelay =
    realTimersAtZeroDelay(config) && isClockTimer(globalThis.setTimeout)
  if (clockZeroDelay) {
    // 0: the loop was idle; 1: ended at its timer or behind immediates queued during it;
    // 2: behind immediates queued when it first looked (YieldEnd, @ctrl/dom window/clock.ts).
    const end = await new Promise<YieldEnd>(resolve => yieldZeroDelay(resolve))
    if (end === 0) {
      settled = true
      return
    }
    ours = settled && end === 2
    // yieldZeroDelay let others' immediates run until its millisecond had passed, or ended at
    // its 0 ms timer's place among the clock's timers: where upstream's timer would have fired.
  } else if (canYieldWithImmediate(config)) {
    // canYieldWithImmediate counted the queued immediates (untrackedTimeouts) just now.
    ours = settled && immediatesCounted !== 0
    if (!ours) start = realNow()
    await new Promise<void>(resolveOnImmediate)
  } else {
    ours = settled && realTimersAtZeroDelay(config) && immediatesPending()
    await wait(config)
    if (timerGlobalsObserved() && !isClockTimer(globalThis.setTimeout))
      untrackedBaseline = untrackedTimeouts()
  }
  // After either wait: upstream's 1 ms timer can also fire before a busy render's continuation,
  // which we wait for when it is ours.
  if (realTimersAtZeroDelay(config)) {
    for (let hop = 0; immediatesPending(); hop++) {
      if (hop === MAX_YIELD_HOPS || (!ours && realNow() - start >= 1)) {
        settled = false
        return
      }
      await new Promise<void>(resolveOnImmediate)
    }
    settled = true
  }
}
