// Ported from @testing-library/user-event v14.6.14 (MIT)
// https://github.com/testing-library/user-event/blob/v14.6.14/src/event/dispatchEvent.ts

import type {Element, Event} from '../dom-types.ts'
import {suppressActivation} from '../ctrl-dom.ts'
import {type Instance} from '../setup/index.ts'
import {type EventType, type EventTypeInit} from './types.ts'
import {behavior, type BehaviorPlugin} from './behavior/index.ts'
import {wrapEvent} from './wrapEvent.ts'
import {isKeyboardEvent, isMouseEvent} from './eventMap.ts'
import {createEvent} from './createEvent.ts'

export function dispatchUIEvent<K extends EventType>(
  this: Instance,
  target: Element,
  type: K,
  init?: EventTypeInit<K>,
  preventDefault: boolean = false,
) {
  // Upstream merges `{...init, ...getUIEventModifiers()}`; createEvent writes the modifiers into
  // the init copy it makes anyway (same members, same precedence: modifiers win).
  const modifiers =
    isMouseEvent(type) || isKeyboardEvent(type) ? this.system : undefined

  const event = createEvent(type, target, init, modifiers)

  return dispatchEvent.call(this, target, event, preventDefault)
}

export function dispatchEvent(
  this: Instance,
  target: Element,
  event: Event,
  preventDefault: boolean = false,
) {
  const type = event.type as EventType
  const behaviorImplementation = preventDefault
    ? () => {}
    : (behavior[type] as BehaviorPlugin<EventType> | undefined)?.(
        event,
        target,
        this,
      )

  if (behaviorImplementation) {
    // On @ctrl/dom the event carries a flag that makes dispatch skip the DOM's own activation
    // behavior, which upstream gets by canceling the event up front and faking
    // `defaultPrevented`/`preventDefault` with two own properties per event (below, still used for
    // another DOM's events). The canceled flag is then the listeners' own, and dispatchEvent's
    // result says whether one of them set it (docs/deviations.md lists where that differs from
    // upstream's count of `preventDefault()` calls; test/event/default-prevented.test.ts).
    if (suppressActivation(event)) {
      const notPrevented = wrapEvent(() => target.dispatchEvent(event), target)
      if (notPrevented) {
        behaviorImplementation()
      }
      return notPrevented
    }

    event.preventDefault()
    let defaultPrevented = false
    Object.defineProperty(event, 'defaultPrevented', {
      get: () => defaultPrevented,
    })
    Object.defineProperty(event, 'preventDefault', {
      value: () => {
        defaultPrevented = event.cancelable
      },
    })

    wrapEvent(() => target.dispatchEvent(event), target)

    if (!defaultPrevented as boolean) {
      behaviorImplementation()
    }

    return !defaultPrevented
  }

  return wrapEvent(() => target.dispatchEvent(event), target)
}

export function dispatchDOMEvent<K extends EventType>(
  target: Element,
  type: K,
  init?: EventTypeInit<K>,
) {
  const event = createEvent(type, target, init)
  wrapEvent(() => target.dispatchEvent(event), target)
}
