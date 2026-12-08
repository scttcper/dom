// The state of an <input> or <textarea>, in an object of its own.
//
// React makes every input and textarea it mounts a controlled-value tracker: `trackValueOnNode`
// (react-dom's inputValueTracking) defines an own `value` (or `checked`) accessor on the element,
// with closures of its own per element. V8 keeps one hidden class per accessor pair, so the second
// element to get one is normalized to dictionary mode, and a dictionary costs ~24 B per own
// property rounded up to a power of two, with every later read a hash lookup. With this state as
// 17 own fields of the wrapper, a tracked input was 2,238 B against 390 B untracked and reads
// through it were 6x slower. Here it is one own property of the wrapper, and these fields stay in
// a fast object with one hidden class for both elements.
//
// Under the environments the wrapper stays fast as well: `Object.defineProperty` gives every
// element the same accessor pair and React's closures are kept in `tracker`
// (window/shared-accessors.ts). The above is what a caller that bypasses it still gets.

import type { FileList } from '../../window/FileList.ts';

export class ControlState {
  /** A dirty input's value in value mode, or a dirty textarea's newline-normalized API value. */
  declare value: string;
  /** https://html.spec.whatwg.org/#concept-input-value-dirty-flag, https://html.spec.whatwg.org/#concept-textarea-dirty */
  declare dirtyValue: boolean;
  /** Checkedness, authoritative only when `checkedSet` (otherwise derived from the checked attribute). */
  declare checked: boolean;
  declare checkedSet: boolean;
  /** https://html.spec.whatwg.org/#concept-input-checked-dirty-flag */
  declare dirtyChecked: boolean;
  declare indeterminate: boolean;
  declare files: FileList | null;
  declare selStart: number;
  declare selEnd: number;
  declare selDir: 'forward' | 'backward' | 'none';
  /** The value was last changed by a user edit (tooLong/tooShort only apply then). */
  declare userEdited: boolean;
  /** The user typed something the type cannot represent (e.g. "1e" in a number field). */
  declare badInput: boolean;
  /** User-event's UI value (raw typed text) — null when it equals the value. See ui.ts. */
  declare uiValue: string | null;
  /** The accessor React's value tracker defined on the element (window/shared-accessors.ts). */
  declare tracker: PropertyDescriptor | null;
  /** Cached <input type> state id (-1 until first read; updated on `type` attribute changes). */
  declare type: number;
  /** The last string a textarea normalized the newlines of, and the result (HTMLTextAreaElement.ts normalized). */
  declare rawText: string | null;
  declare apiText: string;

  constructor() {
    this.value = '';
    this.dirtyValue = false;
    this.checked = false;
    this.checkedSet = false;
    this.dirtyChecked = false;
    this.indeterminate = false;
    this.files = null;
    this.selStart = 0;
    this.selEnd = 0;
    this.selDir = 'none';
    this.userEdited = false;
    this.badInput = false;
    this.uiValue = null;
    this.tracker = null;
    this.type = -1;
    this.rawText = null;
    this.apiText = '';
  }
}
