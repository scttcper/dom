// Port of @testing-library/dom src/config.ts (MIT).
// https://github.com/testing-library/dom-testing-library/blob/main/src/config.ts

import { prettyDOM } from "./pretty-dom.ts";
import { agentErrorContext, envDebugFormat } from "./agent-debug.ts";

export interface Config {
  testIdAttribute: string;
  unstable_advanceTimersWrapper(cb: (...args: unknown[]) => unknown): unknown;
  asyncWrapper(cb: (...args: any[]) => any): Promise<any>;
  eventWrapper(cb: (...args: any[]) => any): void;
  asyncUtilTimeout: number;
  computedStyleSupportsPseudoElements: boolean;
  defaultHidden: boolean;
  defaultIgnore: string;
  showOriginalStackTrace: boolean;
  throwSuggestions: boolean;
  getElementError: (message: string | null, container: any) => Error;
}

export type ConfigFn = (existingConfig: Config) => Partial<Config>;

interface InternalConfig extends Config {
  _disableExpensiveErrorDiagnostics: boolean;
}

// It would be cleaner for this to live inside './queries', but other parts of the code
// assume that all exports from './queries' are query functions.
let config: InternalConfig = {
  testIdAttribute: "data-testid",
  asyncUtilTimeout: 1000,
  // asyncWrapper and advanceTimersWrapper exist to support React's async `act` function.
  asyncWrapper: (cb) => cb(),
  unstable_advanceTimersWrapper: (cb) => cb(),
  eventWrapper: (cb) => cb(),
  // default value for the `hidden` option in `ByRole` queries
  defaultHidden: false,
  // default value for the `ignore` option in `ByText` queries
  defaultIgnore: "script, style",
  // showOriginalStackTrace flag to show the full error stack traces for async errors
  showOriginalStackTrace: false,
  // throw errors w/ suggestions for better queries. Opt in so off by default.
  throwSuggestions: false,
  // called when getBy* queries fail. (message, container) => Error
  getElementError(message, container) {
    // Ours: CTRL_DOM_DEBUG=aria|compact prints the accessibility snapshot / compact HTML instead.
    const agentFormat = envDebugFormat();
    if (agentFormat !== null) {
      const error = new Error(
        [message, agentErrorContext(container, agentFormat, prettyDOM)].filter(Boolean).join("\n\n"),
      );
      error.name = "TestingLibraryElementError";
      return error;
    }
    if (lazyElementErrors) return lazyElementError(message, container, config.defaultIgnore);
    const prettifiedDOM = prettyDOM(container);
    const error = new Error(
      [message, `Ignored nodes: comments, ${config.defaultIgnore}\n${prettifiedDOM}`].filter(Boolean).join("\n\n"),
    );
    error.name = "TestingLibraryElementError";
    return error;
  },
  _disableExpensiveErrorDiagnostics: false,
  computedStyleSupportsPseudoElements: false,
};

/**
 * Ours: while set, the default getElementError defers its prettyDOM until the message is read.
 * waitFor's real-timers loop sets it around its callback: a findBy* polling on every commit threw
 * one error per failed check, each printing the whole container (~90% of a failed check's time,
 * ~0.4 ms on a 100-field form), and keeps only the last one, which is read at the timeout. That
 * loop re-checks on every mutation of the container (its MutationObserver) before the timeout
 * task can run, so the container is unchanged from the last check to the read and the message is
 * the one upstream builds. Not under fake timers: one advance there can run a timer that mutates
 * the DOM and then the timeout, with no check in between.
 */
let lazyElementErrors = false;

const $lazyMessage = Symbol("lazyMessage");
const $lazyContainer = Symbol("lazyContainer");
const $lazyIgnore = Symbol("lazyIgnore");

interface LazyError extends Error {
  [$lazyMessage]: string | null;
  [$lazyContainer]: any;
  [$lazyIgnore]: string;
}

function getLazyMessage(this: LazyError): string {
  const container = this[$lazyContainer];
  const value = [this[$lazyMessage], `Ignored nodes: comments, ${this[$lazyIgnore]}\n${prettyDOM(container)}`]
    .filter(Boolean)
    .join("\n\n");
  this[$lazyMessage] = null;
  this[$lazyContainer] = null;
  Object.defineProperty(this, "message", { value, writable: true, enumerable: false, configurable: true });
  return value;
}

function setLazyMessage(this: LazyError, value: string): void {
  this[$lazyMessage] = null;
  this[$lazyContainer] = null;
  Object.defineProperty(this, "message", { value, writable: true, enumerable: false, configurable: true });
}

const LAZY_MESSAGE_DESCRIPTOR: PropertyDescriptor = {
  get: getLazyMessage,
  set: setLazyMessage,
  enumerable: false,
  configurable: true,
};

/** A TestingLibraryElementError whose message (and so its stack header) is built on first read. */
function lazyElementError(message: string | null, container: any, ignore: string): Error {
  const error = new Error() as LazyError;
  error.name = "TestingLibraryElementError";
  error[$lazyMessage] = message;
  error[$lazyContainer] = container;
  error[$lazyIgnore] = ignore;
  Object.defineProperty(error, "message", LAZY_MESSAGE_DESCRIPTOR);
  return error;
}

export function runWithExpensiveErrorDiagnosticsDisabled<T>(callback: () => T, lazyErrorMessages = false): T {
  const lazyBefore = lazyElementErrors;
  try {
    config._disableExpensiveErrorDiagnostics = true;
    lazyElementErrors = lazyErrorMessages;
    return callback();
  } finally {
    config._disableExpensiveErrorDiagnostics = false;
    lazyElementErrors = lazyBefore;
  }
}

export function configure(newConfig: ConfigFn | Partial<Config>): void {
  if (typeof newConfig === "function") {
    // Pass the existing config out to the provided function and accept a delta in return
    newConfig = newConfig(config);
  }
  // Merge the incoming config delta
  config = { ...config, ...newConfig };
}

export function getConfig(): InternalConfig {
  return config;
}
