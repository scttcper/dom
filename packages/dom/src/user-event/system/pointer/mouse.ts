// Ported from @testing-library/user-event v14.6.14 (MIT)
// https://github.com/testing-library/user-event/blob/v14.6.14/src/system/pointer/mouse.ts

import type {Element, MouseEventInit, Range} from '../../dom-types.ts'
import {
  type EventType,
  focusElement,
  modifySelectionPerMouseMove,
  type SelectionRange,
  setSelectionPerMouseDown,
} from '../../event/index.ts'
import {retireRange} from '../../ctrl-dom.ts'
import {type Instance} from '../../setup/index.ts'
import {getTreeDiff, isDisabled} from '../../utils/index.ts'
import {Buttons, getMouseEventButton, MouseButton} from './buttons.ts'
import {type PointerMovePlan} from './pointer.ts'
import {
  isDifferentPointerPosition,
  type pointerKey,
  PointerLocation,
} from './shared.ts'

export interface MouseMovePlan {
  prevTarget: Element
  nextTarget: Element
  leave: readonly Element[]
  enter: readonly Element[]
  init: MouseEventInit
  isPrevented: boolean
}

const EMPTY_ELEMENTS: readonly Element[] = Object.freeze([])

/**
 * This object is the single "virtual" mouse that might be controlled by multiple different pointer devices.
 */
// Ours: a module-level class (upstream defines it inline, a new class per instance).
class ClickCount {
  private button?: string
  private downDetail = 0
  private count?: number

  incOnClick(button: number) {
    const detail = this.getOnUp(button)
    if (detail === undefined) this.count = undefined
    else if (this.count !== undefined) this.count++
    return detail
  }

  getOnDown(button: number) {
    const key = String(button)
    if (key !== this.button || this.count === undefined) this.count = 0
    this.button = key
    this.downDetail = this.count + 1
    return this.downDetail
  }

  getOnUp(button: number) {
    return String(button) === this.button ? this.downDetail : undefined
  }

  reset() {
    // A button held across calls still gets its original mouseup detail.
    this.count = undefined
  }
}

export class Mouse {
  position = new PointerLocation({})
  private readonly buttons = new Buttons()
  private selecting?: WeakRef<Element>
  private selections?: WeakMap<Element, Range | SelectionRange>
  private buttonDownTarget: Record<number, WeakRef<Element>> = {}

  // According to spec the `detail` on click events should be the number
  // of *consecutive* clicks with a specific button.
  // On `mousedown` and `mouseup` it should be this number increased by one.
  // But the browsers don't implement it this way.
  // If another button is pressed,
  //   in Webkit: the `mouseup` on the previously pressed button has `detail: 0` and no `click`/`auxclick`.
  //   in Gecko: the `mouseup` and click events have the same detail as the `mousedown`.
  // If there is a delay while a button is pressed,
  // the `mouseup` and `click` are normal, but a following `mousedown` starts a new click count.
  // We'll follow the minimal implementation of Webkit.
  private readonly clickCount = new ClickCount()

  move(
    instance: Instance,
    position: PointerLocation,
    /** Whether `preventDefault()` has been called on the `pointerdown` event */
    isPrevented: boolean,
    sharedDiff?: PointerMovePlan,
  ): MouseMovePlan | undefined {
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
    const init = this.getEventInit('mousemove')

    let leave: readonly Element[] = EMPTY_ELEMENTS
    let enter: readonly Element[] = EMPTY_ELEMENTS
    if (prevTarget !== nextTarget) {
      if (
        sharedDiff !== undefined &&
        sharedDiff.prevTarget === prevTarget &&
        sharedDiff.nextTarget === nextTarget
      ) {
        leave = sharedDiff.leave
        enter = sharedDiff.enter
      } else {
        ;[leave, enter] = getTreeDiff(prevTarget, nextTarget)
      }
    }

    return {prevTarget, nextTarget, leave, enter, init, isPrevented}
  }

  dispatchLeave(instance: Instance, plan: MouseMovePlan) {
    if (plan.prevTarget !== plan.nextTarget) {
      instance.dispatchUIEvent(plan.prevTarget, 'mouseout', plan.init)
      const leave = plan.leave
      for (let i = 0; i < leave.length; i++) {
        instance.dispatchUIEvent(leave[i], 'mouseleave', plan.init)
      }
    }
  }

  dispatchEnter(instance: Instance, plan: MouseMovePlan) {
    if (plan.prevTarget !== plan.nextTarget) {
      instance.dispatchUIEvent(plan.nextTarget, 'mouseover', plan.init)
      const enter = plan.enter
      for (let i = 0; i < enter.length; i++) {
        instance.dispatchUIEvent(enter[i], 'mouseenter', plan.init)
      }
    }
  }

  dispatchMove(instance: Instance, plan: MouseMovePlan) {
    if (plan.isPrevented) {
      return
    }
    instance.dispatchUIEvent(plan.nextTarget, 'mousemove', plan.init)
    this.modifySelecting(instance)
  }

  down(
    instance: Instance,
    keyDef: pointerKey,
    /** Whether `preventDefault()` has been called on the `pointerdown` event */
    isPrevented: boolean,
  ) {
    const button = this.buttons.down(keyDef)

    if (button === undefined) {
      return
    }

    const positionedTarget = this.position.target
    const target = positionedTarget ?? instance.config.document.body
    const downTarget = positionedTarget
      ? this.position.targetRef!
      : new WeakRef(target)
    this.buttonDownTarget[button] = downTarget
    const init = this.getEventInit('mousedown', keyDef.button)
    const disabled = isDisabled(target)
    if (
      !isPrevented &&
      (disabled || instance.dispatchUIEvent(target, 'mousedown', init))
    ) {
      this.startSelecting(instance, init.detail as number, target, downTarget)
      focusElement(target)
    }
    if (!disabled && getMouseEventButton(keyDef.button) === 2) {
      instance.dispatchUIEvent(
        target,
        'contextmenu',
        this.getEventInit('contextmenu', keyDef.button),
      )
    }
  }

  up(
    instance: Instance,
    keyDef: pointerKey,
    /** Whether `preventDefault()` has been called on the `pointerdown` event */
    isPrevented: boolean,
  ) {
    const button = this.buttons.up(keyDef)

    if (button === undefined) {
      return
    }
    const downTarget = this.buttonDownTarget[button].deref() ?? null
    delete this.buttonDownTarget[button]
    const target = this.getTarget(instance)
    const disabled = isDisabled(target)
    if (!disabled && !isPrevented) {
      const mouseUpInit = this.getEventInit('mouseup', keyDef.button)
      instance.dispatchUIEvent(target, 'mouseup', mouseUpInit)
    }
    this.endSelecting()

    if (!disabled) {
      const clickTarget =
        downTarget === target
          ? target
          : downTarget && getTreeDiff(downTarget, target)[2]
      if (clickTarget) {
        const init = this.getEventInit('click', keyDef.button)
        if (init.detail) {
          instance.dispatchUIEvent(
            clickTarget,
            init.button === 0 ? 'click' : 'auxclick',
            init,
          )
          if (init.button === 0 && init.detail === 2) {
            instance.dispatchUIEvent(clickTarget, 'dblclick', {
              ...this.getEventInit('dblclick', keyDef.button),
              detail: init.detail,
            })
          }
        }
      }
    }
  }

  resetClickCount() {
    this.clickCount.reset()
  }

  private getEventInit(type: EventType, button?: MouseButton) {
    const coords = this.position.coords
    const btn = getMouseEventButton(button)
    const buttons = this.buttons.getButtons()
    let detail: number | undefined
    if (type === 'mousedown') {
      detail = this.clickCount.getOnDown(btn)
    } else if (type === 'mouseup') {
      detail = this.clickCount.getOnUp(btn)
    } else if (type === 'click' || type === 'auxclick') {
      detail = this.clickCount.incOnClick(btn)
    }

    if (coords === undefined) {
      return detail === undefined
        ? {button: btn, buttons}
        : {button: btn, buttons, detail}
    }
    const init: MouseEventInit = {...coords, button: btn, buttons}
    if (detail !== undefined) init.detail = detail
    return init
  }

  private getTarget(instance: Instance) {
    return this.position.target ?? instance.config.document.body
  }

  private startSelecting(
    instance: Instance,
    clickCount: number,
    target: Element,
    targetRef: WeakRef<Element>,
  ) {
    // TODO: support extending range (shift)

    const selection = setSelectionPerMouseDown({
      document: instance.config.document,
      target,
      node: this.position.caret?.node,
      offset: this.position.caret?.offset,
      clickCount,
    })
    this.endSelecting()
    if (selection) {
      // Keep the live drag anchor as long as its target exists. An input selection itself
      // points back to the input, so a strong field would keep a removed subtree alive.
      this.selections ??= new WeakMap()
      this.selections.set(target, selection)
      this.selecting = targetRef
    }
  }

  private modifySelecting(instance: Instance) {
    const target = this.selecting?.deref()
    const selection = target && this.selections?.get(target)
    if (!selection) {
      return
    }
    modifySelectionPerMouseMove(selection, {
      document: instance.config.document,
      target: this.getTarget(instance),
      node: this.position.caret?.node,
      offset: this.position.caret?.offset,
    })
  }

  private endSelecting() {
    const target = this.selecting?.deref()
    if (target) {
      const selection = this.selections?.get(target)
      // The anchor of a press is a live range, so that it follows what the page does to the DOM
      // between mousedown and the moves after it. Nothing reads it once the press is over:
      // unregister it now instead of leaving it to the garbage collector, which would have every
      // mutation until then update it.
      if (selection !== undefined && 'startContainer' in selection) {
        retireRange(selection)
      }
      this.selections?.delete(target)
    }
    this.selecting = undefined
  }
}
