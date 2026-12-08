// Ported from @testing-library/user-event v14.6.14 (MIT)
// https://github.com/testing-library/user-event/blob/v14.6.14/src/utils/focus/selector.ts

export const FOCUSABLE_SELECTOR = [
  'input:not([type=hidden]):not([disabled])',
  'button:not([disabled])',
  'select:not([disabled])',
  'textarea:not([disabled])',
  '[contenteditable=""]',
  '[contenteditable="true"]',
  'a[href]',
  '[tabindex]:not([disabled])',
  'details > summary',
].join(', ')
