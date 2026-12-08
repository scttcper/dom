// Ported from @testing-library/user-event v14.6.14 (MIT)
// https://github.com/testing-library/user-event/tree/v14.6.14/src

export type DOM_KEY_LOCATION = 0 | 1 | 2 | 3;

export interface keyboardKey {
  code?: string;
  key?: string;
  location?: DOM_KEY_LOCATION;
  altGr?: boolean;
  shift?: boolean;
}

export type MouseButton = "primary" | "secondary" | "auxiliary" | "back" | "X1" | "forward" | "X2" | number;

export interface pointerKey {
  name: string;
  pointerType: "mouse" | "pen" | "touch";
  button?: MouseButton;
}

export interface PointerCoords {
  x?: number;
  y?: number;
  clientX?: number;
  clientY?: number;
  offsetX?: number;
  offsetY?: number;
  pageX?: number;
  pageY?: number;
  screenX?: number;
  screenY?: number;
}

export interface PointerActionPosition {
  target?: Element;
  coords?: PointerCoords;
  node?: Node;
  offset?: number;
}

export interface PointerPressAction extends PointerActionPosition {
  keyDef: pointerKey;
  releasePrevious: boolean;
  releaseSelf: boolean;
}

export interface PointerMoveAction extends PointerActionPosition {
  pointerName?: string;
}

export type PointerAction = PointerPressAction | PointerMoveAction;
export type PointerActionInput = string | ({ keys: string } & PointerActionPosition) | PointerAction;
export type PointerInput = PointerActionInput | PointerActionInput[];

export declare const PointerEventsCheckLevel: {
  readonly EachTrigger: 4;
  readonly EachApiCall: 2;
  readonly EachTarget: 1;
  readonly Never: 0;
  readonly 4: "EachTrigger";
  readonly 2: "EachApiCall";
  readonly 1: "EachTarget";
  readonly 0: "Never";
};
export type PointerEventsCheckLevel = 0 | 1 | 2 | 4;

export interface Options {
  applyAccept?: boolean;
  autoModify?: boolean;
  delay?: number | null;
  document?: Document;
  keyboardMap?: keyboardKey[];
  pointerMap?: pointerKey[];
  pointerEventsCheck?: PointerEventsCheckLevel | number;
  skipAutoClose?: boolean;
  skipClick?: boolean;
  skipHover?: boolean;
  writeToClipboard?: boolean;
  advanceTimers?: ((delay: number) => Promise<void>) | ((delay: number) => void);
}

export interface TypeOptions {
  skipClick?: Options["skipClick"];
  skipAutoClose?: Options["skipAutoClose"];
  initialSelectionStart?: number;
  initialSelectionEnd?: number;
}

export interface TabOptions {
  shift?: boolean;
}

export interface DirectOptions extends Options {
  keyboardState?: unknown;
  pointerState?: unknown;
}

export interface UserEvent {
  readonly setup: (options?: Options) => UserEvent;
  readonly clear: (element: Element) => Promise<void>;
  readonly click: (element: Element) => Promise<void>;
  readonly dblClick: (element: Element) => Promise<void>;
  readonly tripleClick: (element: Element) => Promise<void>;
  readonly hover: (element: Element) => Promise<void>;
  readonly unhover: (element: Element) => Promise<void>;
  readonly tab: (options?: TabOptions) => Promise<void>;
  readonly keyboard: (text: string) => Promise<void>;
  readonly copy: () => Promise<DataTransfer | undefined>;
  readonly cut: () => Promise<DataTransfer | undefined>;
  readonly paste: (clipboardData?: DataTransfer | string) => Promise<void>;
  readonly pointer: (input: PointerInput) => Promise<void>;
  readonly selectOptions: (
    select: Element,
    values: HTMLElement | HTMLElement[] | string[] | string,
  ) => Promise<void>;
  readonly deselectOptions: (
    select: Element,
    values: HTMLElement | HTMLElement[] | string[] | string,
  ) => Promise<void>;
  readonly type: (element: Element, text: string, options?: TypeOptions) => Promise<void>;
  readonly upload: (element: HTMLElement, fileOrFiles: File | File[]) => Promise<void>;
}

export declare const userEvent: {
  readonly setup: (options?: Options) => UserEvent;
  readonly clear: (element: Element) => Promise<void>;
  readonly click: (element: Element, options?: DirectOptions) => Promise<void>;
  readonly dblClick: (element: Element, options?: DirectOptions) => Promise<void>;
  readonly tripleClick: (element: Element, options?: DirectOptions) => Promise<void>;
  readonly hover: (element: Element, options?: DirectOptions) => Promise<void>;
  readonly unhover: (element: Element, options?: DirectOptions) => Promise<void>;
  readonly tab: (options?: DirectOptions & TabOptions) => Promise<void>;
  readonly keyboard: (text: string, options?: DirectOptions) => Promise<unknown>;
  readonly copy: (options?: DirectOptions) => Promise<DataTransfer | undefined>;
  readonly cut: (options?: DirectOptions) => Promise<DataTransfer | undefined>;
  readonly paste: (clipboardData?: DataTransfer | string, options?: DirectOptions) => Promise<void>;
  readonly pointer: (input: PointerInput, options?: DirectOptions) => Promise<unknown>;
  readonly selectOptions: (
    select: Element,
    values: HTMLElement | HTMLElement[] | string[] | string,
    options?: DirectOptions,
  ) => Promise<void>;
  readonly deselectOptions: (
    select: Element,
    values: HTMLElement | HTMLElement[] | string[] | string,
    options?: DirectOptions,
  ) => Promise<void>;
  readonly type: (element: Element, text: string, options?: DirectOptions & TypeOptions) => Promise<void>;
  readonly upload: (element: HTMLElement, fileOrFiles: File | File[], options?: DirectOptions) => Promise<void>;
};

export default userEvent;
