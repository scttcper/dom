// Ported from @testing-library/user-event v14.6.14 (MIT)
// https://github.com/testing-library/user-event/blob/v14.6.14/src/event/wrapEvent.ts

import {getConfig} from '../setup/dtl.ts'
import type {Element} from '../dom-types.ts'

export function wrapEvent<R>(cb: () => R, _element: Element): R {
  return getConfig().eventWrapper(cb) as unknown as R
}
