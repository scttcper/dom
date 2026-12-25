// Ported from @testing-library/user-event v14.6.14 (MIT)
// https://github.com/testing-library/user-event/blob/v14.6.14/src/event/input.ts

import type {
  Element,
  HTMLInputElement,
  InputEventInit,
  Range,
  Text,
} from '../dom-types.ts'
import {retireRange} from '../ctrl-dom.ts'
import {
  clearInitialValue,
  commitValueAfterInput,
  getUIValue,
  setUIValue,
  type UISelectionRange,
} from '../document/index.ts'
import {type Instance} from '../setup/index.ts'
import {
  buildTimeValue,
  type EditableInputOrTextarea,
  getMaxLength,
  getNextCursorPosition,
  isElementType,
  isValidDateOrTimeValue,
  supportsMaxLength,
} from '../utils/index.ts'
import {getInputRange, setSelection} from './selection/index.ts'

type DateOrTimeInput = HTMLInputElement & {type: 'date' | 'time'}

function isDateOrTimeType(inputType: string): boolean {
  return inputType === 'date' || inputType === 'time'
}

export function input(
  instance: Instance,
  element: Element,
  data: string,
  inputType: string = 'insertText',
) {
  const inputRange = getInputRange(element)

  /* istanbul ignore if */
  if (!inputRange) {
    return
  }

  const isInput = isElementType(element, 'input')

  // There is no `beforeinput` event on `date` and `time` input
  if (!(isInput && isDateOrTimeType((element as HTMLInputElement).type))) {
    const unprevented = instance.dispatchUIEvent(element, 'beforeinput', {
      inputType,
      data,
    })

    if (!unprevented) {
      return
    }
  }

  // Read after `beforeinput`: a listener may have changed the type, and upstream asks the element
  // again at each of the checks below.
  const elInputType = isInput ? (element as HTMLInputElement).type : ''
  const dateOrTime = isInput && isDateOrTimeType(elInputType)

  if ('startContainer' in inputRange) {
    editContenteditable(instance, element, inputRange, data, inputType)
  } else {
    editInputElement(
      instance,
      element as EditableInputOrTextarea,
      inputRange,
      data,
      inputType,
      elInputType,
      dateOrTime,
    )
  }
}

function editContenteditable(
  instance: Instance,
  element: Element,
  inputRange: Range,
  data: string,
  inputType: string,
) {
  let del: boolean = false

  if (!inputRange.collapsed) {
    del = true
    inputRange.deleteContents()
  } else if (
    inputType === 'deleteContentBackward' ||
    inputType === 'deleteContentForward'
  ) {
    const nextPosition = getNextCursorPosition(
      inputRange.startContainer,
      inputRange.startOffset,
      inputType === 'deleteContentBackward' ? -1 : 1,
      inputType,
    )
    if (nextPosition) {
      del = true
      const delRange = inputRange.cloneRange()
      if (delRange.comparePoint(nextPosition.node, nextPosition.offset) < 0) {
        delRange.setStart(nextPosition.node, nextPosition.offset)
      } else {
        delRange.setEnd(nextPosition.node, nextPosition.offset)
      }
      delRange.deleteContents()
      // Only this function has the clone: unregister it now instead of leaving it to the garbage
      // collector, which would have every later text edit update it.
      retireRange(delRange)
    }
  }

  if (data) {
    if (inputRange.endContainer.nodeType === 3) {
      const offset = inputRange.endOffset
      ;(inputRange.endContainer as Text).insertData(offset, data)
      inputRange.setStart(inputRange.endContainer, offset + data.length)
      inputRange.setEnd(inputRange.endContainer, offset + data.length)
    } else {
      const text = element.ownerDocument.createTextNode(data)
      inputRange.insertNode(text)
      inputRange.setStart(text, data.length)
      inputRange.setEnd(text, data.length)
    }
  }

  if (del || data) {
    instance.dispatchUIEvent(element, 'input', {inputType})
  }
}

function editInputElement(
  instance: Instance,
  element: EditableInputOrTextarea,
  inputRange: UISelectionRange,
  data: string,
  inputType: string,
  elInputType: string,
  dateOrTime: boolean,
) {
  let dataToInsert = data
  if (supportsMaxLength(element)) {
    const maxLength = getMaxLength(element)
    if (maxLength !== undefined && data.length > 0) {
      const selectionLength = inputRange.endOffset - inputRange.startOffset
      const spaceUntilMaxLength =
        maxLength - element.value.length + selectionLength
      if (spaceUntilMaxLength > 0) {
        dataToInsert = data.substring(0, spaceUntilMaxLength)
      } else {
        return
      }
    }
  }

  const {newValue, newOffset, oldValue} = calculateNewValue(
    dataToInsert,
    element,
    inputRange,
    inputType,
    elInputType,
  )

  if (
    newValue === oldValue &&
    newOffset === inputRange.startOffset &&
    newOffset === inputRange.endOffset
  ) {
    return
  }

  if (elInputType === 'number' && !isValidNumberInput(newValue)) {
    return
  }

  setUIValue(element, newValue, oldValue, dataToInsert)
  setSelection({
    focusNode: element,
    anchorOffset: newOffset,
    focusOffset: newOffset,
  })

  if (dateOrTime) {
    if (isValidDateOrTimeValue(element as DateOrTimeInput, newValue)) {
      commitInput(instance, element, newOffset, {})
      instance.dispatchUIEvent(element, 'change')
      clearInitialValue(element)
    }
  } else {
    commitInput(instance, element, newOffset, {
      data,
      inputType,
    })
  }
}

function calculateNewValue(
  inputData: string,
  node: EditableInputOrTextarea,
  {
    startOffset,
    endOffset,
  }: {
    startOffset: number
    endOffset: number
  },
  inputType: string | undefined,
  elInputType: string,
) {
  const value = getUIValue(node)

  const prologEnd = Math.max(
    0,
    startOffset === endOffset && inputType === 'deleteContentBackward'
      ? startOffset - 1
      : startOffset,
  )
  const prolog = value.substring(0, prologEnd)
  const epilogStart = Math.min(
    value.length,
    startOffset === endOffset && inputType === 'deleteContentForward'
      ? startOffset + 1
      : endOffset,
  )
  const epilog = value.substring(epilogStart, value.length)

  let newValue = `${prolog}${inputData}${epilog}`
  let newOffset = prologEnd + inputData.length

  if (elInputType === 'time') {
    const builtValue = buildTimeValue(newValue)
    if (
      builtValue !== '' &&
      isValidDateOrTimeValue(node as DateOrTimeInput, builtValue)
    ) {
      newValue = builtValue
      newOffset = builtValue.length
    }
  }

  return {
    oldValue: value,
    newValue,
    newOffset,
  }
}

function commitInput(
  instance: Instance,
  element: EditableInputOrTextarea,
  newOffset: number,
  inputInit: InputEventInit,
) {
  instance.dispatchUIEvent(element, 'input', inputInit)

  commitValueAfterInput(element, newOffset)
}

function isValidNumberInput(value: string) {
  // the browser allows some invalid input but not others
  // it allows up to two '-' at any place before any 'e' or one directly following 'e'
  // it allows one '.' at any place before e
  const valueParts = value.split('e', 2)
  return !(
    /[^\d.\-e]/.test(value) ||
    Number(value.match(/-/g)?.length) > 2 ||
    Number(value.match(/\./g)?.length) > 1 ||
    (valueParts[1] && !/^-?\d*$/.test(valueParts[1]))
  )
}
