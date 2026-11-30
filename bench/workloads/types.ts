import type { ConfigName, DomEnv, Env } from "../lib/configs.ts";

export interface Instance {
  /** Untimed per-iteration reset. */
  beforeEach?(): unknown;
  /** The timed operation. Its return value goes to `verify`. */
  run(): unknown;
  /** Untimed; throws when the observable result is wrong, so a broken DOM cannot "win". */
  verify(result: unknown): unknown;
  /** Untimed per-iteration cleanup. */
  afterEach?(): unknown;
  /** Extra numbers to report (e.g. memory slope), read after the last iteration. */
  extra?(): Record<string, number> | Promise<Record<string, number>>;
  close?(): unknown;
}

interface TimedWorkload {
  id: string;
  title: string;
  iterations: number;
  warmup: number;
  configs?: ConfigName[];
}

/** DOM-only (runs DOM_CONFIGS): the process installs the DOM and loads no React or testing-library. */
export interface DomWorkload extends TimedWorkload {
  kind: "dom";
  setup(env: DomEnv): Instance | Promise<Instance>;
}

/** React + testing-library (runs DEFAULT_CONFIGS). */
export interface ReactWorkload extends TimedWorkload {
  kind: "react";
  setup(env: Env): Instance | Promise<Instance>;
}

export type Workload = DomWorkload | ReactWorkload;

export interface StartupWorkload {
  id: string;
  title: string;
  kind: "startup";
  configs?: ConfigName[];
}

export type AnyWorkload = Workload | StartupWorkload;

export function check(cond: unknown, message: string): asserts cond {
  if (!cond) throw new Error(`verify: ${message}`);
}

export function eq(actual: unknown, expected: unknown, what: string): void {
  if (!Object.is(actual, expected)) {
    throw new Error(`verify: ${what}: expected ${JSON.stringify(expected)}, got ${JSON.stringify(actual)}`);
  }
}
