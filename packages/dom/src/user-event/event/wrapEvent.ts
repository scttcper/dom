// Ported from @testing-library/user-event v14.6.14 (MIT)
// https://github.com/testing-library/user-event/blob/v14.6.14/src/event/wrapEvent.ts

import {getConfig} from '../setup/dtl.ts'

export function wrapEvent<R>(cb: () => R): R {
  return getConfig().eventWrapper(cb) as unknown as R
}
