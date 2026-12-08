// Ported from @testing-library/user-event v14.6.14 (MIT)
// https://github.com/testing-library/user-event/blob/v14.6.14/src/system/pointer/pointer.ts

import type {Element, PointerEventInit} from '../../dom-types.ts'
import {type Instance} from '../../setup/index.ts'
import {
  assertPointerEvents,
  getTreeDiff,
  hasPointerEvents,
} from '../../utils/index.ts'
import {isDifferentPointerPosition, PointerLocation} from './shared.ts'
import {Buttons, getMouseEventButton, MouseButton} from './buttons.ts'

export interface PointerMovePlan {
  prevTarget: Element
  nextTarget: Element
  leave: readonly Element[]
  enter: readonly Element[]
  init: PointerEventInit
}

const EMPTY_ELEMENTS: readonly Element[] = Object.freeze([])

type PointerInit = {
  pointerId: number
  pointerType: string
  isPrimary: boolean
}

export class Pointer {
  constructor(
    {pointerId, pointerType, isPrimary}: PointerInit,
    buttons: Buttons,
  ) {
    this.pointerId = pointerId
    this.pointerType = pointerType
    this.isPrimary = isPrimary
    this.isMultitouch = !isPrimary
    this.buttons = buttons
  }
  readonly pointerId: number
  readonly pointerType: string
  readonly isPrimary: boolean
  readonly buttons: Buttons

  isMultitouch: boolean = false
  isCancelled: boolean = false
  isDown: boolean = false
  isPrevented: boolean = false

  position = new PointerLocation({})

  init(instance: Instance) {
    const target = this.getTarget(instance)
    const [, enter] = getTreeDiff(null, target)
    const init = this.getEventInit()

    assertPointerEvents(instance, target)

    instance.dispatchUIEvent(target, 'pointerover', init)
    for (let i = 0; i < enter.length; i++) {
      instance.dispatchUIEvent(enter[i], 'pointerenter', init)
    }

    return this
  }

  move(
    instance: Instance,
    position: PointerLocation,
  ): PointerMovePlan | undefined {
    const prevPosition = this.position
    if (prevPosition === position) {
      return
    }
    const prevRaw = prevPosition.target
    const nextRaw = position.target

    this.position = position

    if (!isDifferentPointerPosition(prevPosition, position, prevRaw, nextRaw)) {
      return
    }

    const body = instance.config.document.body
    const prevTarget = prevRaw ?? body
    const nextTarget = nextRaw ?? body
    const init = this.getEventInit(-1)
    let leave: readonly Element[] = EMPTY_ELEMENTS
    let enter: readonly Element[] = EMPTY_ELEMENTS
    if (prevTarget !== nextTarget) {
      ;[leave, enter] = getTreeDiff(prevTarget, nextTarget)
    }

    return {prevTarget, nextTarget, leave, enter, init}
  }

  dispatchLeave(instance: Instance, plan: PointerMovePlan) {
    if (hasPointerEvents(instance, plan.prevTarget)) {
      if (plan.prevTarget !== plan.nextTarget) {
        instance.dispatchUIEvent(plan.prevTarget, 'pointerout', plan.init)
        const leave = plan.leave
        for (let i = 0; i < leave.length; i++) {
          instance.dispatchUIEvent(leave[i], 'pointerleave', plan.init)
        }
      }
    }
  }

  dispatchEnter(instance: Instance, plan: PointerMovePlan) {
    assertPointerEvents(instance, plan.nextTarget)

    if (plan.prevTarget !== plan.nextTarget) {
      instance.dispatchUIEvent(plan.nextTarget, 'pointerover', plan.init)
      const enter = plan.enter
      for (let i = 0; i < enter.length; i++) {
        instance.dispatchUIEvent(enter[i], 'pointerenter', plan.init)
      }
    }
  }

  dispatchMove(instance: Instance, plan: PointerMovePlan) {
    instance.dispatchUIEvent(plan.nextTarget, 'pointermove', plan.init)
  }

  down(instance: Instance, button: MouseButton = 0) {
    if (this.isDown) {
      return
    }
    const target = this.getTarget(instance)

    assertPointerEvents(instance, target)

    this.isDown = true
    this.isPrevented = !instance.dispatchUIEvent(
      target,
      'pointerdown',
      this.getEventInit(button),
    )
  }

  up(instance: Instance, button: MouseButton = 0) {
    if (!this.isDown) {
      return
    }
    const target = this.getTarget(instance)

    assertPointerEvents(instance, target)

    this.isPrevented = false
    this.isDown = false
    instance.dispatchUIEvent(target, 'pointerup', this.getEventInit(button))
  }

  release(instance: Instance) {
    const target = this.getTarget(instance)
    const [leave] = getTreeDiff(target, null)
    const init = this.getEventInit()

    // Currently there is no PointerEventsCheckLevel that would
    // make this check not use the *asserted* cached value from `up`.
    /* istanbul ignore else */
    if (hasPointerEvents(instance, target)) {
      instance.dispatchUIEvent(target, 'pointerout', init)
      for (let i = 0; i < leave.length; i++) {
        instance.dispatchUIEvent(leave[i], 'pointerleave', init)
      }
    }

    this.isCancelled = true
  }

  private getTarget(instance: Instance) {
    return this.position.target ?? instance.config.document.body
  }

  private getEventInit(
    /**
     * The `button` that caused the event.
     *
     * This should be `-1` if the event is not caused by a button or touch/pen contact,
     * e.g. a moving pointer.
     */
    button?: MouseButton,
  ): PointerEventInit {
    const coords = this.position.coords
    if (coords === undefined) {
      return {
        pointerId: this.pointerId,
        pointerType: this.pointerType,
        isPrimary: this.isPrimary,
        button: getMouseEventButton(button),
        buttons: this.buttons.getButtons(),
      }
    }
    return {
      ...coords,
      pointerId: this.pointerId,
      pointerType: this.pointerType,
      isPrimary: this.isPrimary,
      button: getMouseEventButton(button),
      buttons: this.buttons.getButtons(),
    }
  }
}
