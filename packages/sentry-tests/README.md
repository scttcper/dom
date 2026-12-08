# @ctrl/sentry-tests

Reports Vitest and Jest runs to Sentry:

- **Failing tests** become issues grouped by file and test name, with the failing line, test
  breadcrumbs, and the rendered page attached (failed file loads are reported as issues too).
- **Flaky tests** (failed, then passed on retry) become `FlakyTest` issues carrying the failed
  attempt's error.
- **Test files** become traces with spans for describe blocks, tests, hooks, and test functions.

Works with any test environment (`jsdom`, `happy-dom`, `node`). With
[@ctrl/dom](https://github.com/scttcper/dom), traces also include Testing Library queries,
`waitFor`, user-event actions, and React renders, and failures attach an accessibility snapshot.
Zero dependencies (no Sentry SDK); envelopes are constructed directly and sent from the main
process while tests continue running.

## What it sends

Test file trace:

```
cart.test.tsx                                  test.file      412 ms
├─ collect cart.test.tsx                       test.collect   180 ms
└─ Cart                                        test.suite     230 ms
   ├─ Cart > adds an item                      test.case       31 ms
   │  ├─ beforeEach                            test.hook        2 ms
   │  ├─ adds an item                          test.fn         27 ms
   │  │  ├─ render(<Cart />)                   react.render     9 ms  ┐
   │  │  ├─ user.click(button "Add")           user-event.click 6 ms  │ with @ctrl/dom
   │  │  └─ findByText("1 item")               testing-library.query 8 ms ┘
   │  └─ afterEach                             test.hook        1 ms
   └─ Cart > checks out                        test.case       ✗
```

A failing test issue (e.g. `TestingLibraryElementError: Unable to find role="option" and name "Option Three"`) includes:

- **Failing line:** the test's own stack frame with source context.
- **Breadcrumbs:** ordered test actions (plus per-test console output in Vitest):
  ```
  beforeEach (2.1 ms)
  render(<CompactSelect />) (20 ms)
  getByRole("button", { name: "Option One" }) (0.8 ms, 1 match)
  user.click(button "Option One") (24 ms)
  findByRole("option", { name: "Option Three" }) (11 ms, 40 checks, 1994 ms skipped)
  ```
- **Page snapshot:** captured before `afterEach` hooks and Testing Library `cleanup()` run —
  `page.html` on any DOM, plus `accessibility-snapshot.txt` with `@ctrl/dom`:
  ```
  - button "Option One" [expanded]:
  - listbox "Option One":
    - option "Option One" [active] [selected]
    - option "Option Two"
  ```
- **Tags:** `test.file`, `test.name`, `runner`, `flaky`, `retries`, and `test.project` (in
  multi-project setups).
- **Trace link** pointing to the test's span.

## Setup

### 1. Create a Sentry project

Create a dedicated Sentry project for test runs (platform doesn't matter; Node.js is closest) and
copy its DSN from **Settings → Projects → Client Keys (DSN)**.

### 2. Vitest

```sh
npm install --save-dev @ctrl/sentry-tests
```

```ts
// vitest.config.ts
import { defineConfig } from "vitest/config";
import { sentryTests } from "@ctrl/sentry-tests/vitest";

export default defineConfig({
  plugins: [sentryTests()],
  // Flaky-test issues require retries.
  test: { retry: process.env.CI ? 1 : 0 },
});
```

The plugin registers the reporter and wraps Vitest's test runner to record spans. Without a DSN,
it is a no-op.

- **With `@ctrl/dom`:** `plugins: [ctrlDom(), sentryTests()]`.
- **Multi-project (`test.projects`):** add the plugin to each project or set `extends: true`.
- **Custom runner (`test.runner`):** wrap your runner with `withSentry` and add the reporter
  manually (the plugin won't overwrite a custom runner):
  ```ts
  // my-runner.ts
  import { withSentry } from "@ctrl/sentry-tests/vitest-runner";
  export default withSentry(MyRunner);
  ```
  ```ts
  // vitest.config.ts
  test: { runner: "./my-runner.ts", reporters: ["default", "@ctrl/sentry-tests/vitest"] }
  ```

### 2. Jest

```js
// jest.config.js
module.exports = {
  reporters: ["default", "@ctrl/sentry-tests/jest"],
  // Wraps jest-circus to record describe/test/hook spans in any environment.
  testRunner: "@ctrl/sentry-tests/jest-runner",
};
```

Without `testRunner`, the reporter still sends failure/flaky issues without traces. Without the
reporter, `testRunner` does nothing. For flaky-test detection, enable retries with
`jest.retryTimes(1)` in a setup file. Pass options via the reporter tuple:
`["@ctrl/sentry-tests/jest", { tracesSampleRate: 0.1 }]`.

### 3. Configure the DSN

In CI:

```yaml
# .github/workflows/test.yml
- run: npm test
  env:
    SENTRY_DSN: ${{ secrets.SENTRY_TESTS_DSN }}
```

`release` defaults to `GITHUB_SHA`. At the end of a run, the reporter prints a summary line:

```
@ctrl/sentry-tests: 12 traces, 1 failed test, 2 flaky tests → o123.ingest.sentry.io
```

## Options

Pass to `sentryTests({ ... })` in Vitest or as the Jest reporter options object. Each falls back to
its environment variable.

| Option | Default | Description |
| --- | --- | --- |
| `dsn` | `SENTRY_DSN` | Target Sentry DSN |
| `environment` | `SENTRY_ENVIRONMENT`, else `ci` in CI, else `local` | Sentry environment |
| `release` | `SENTRY_RELEASE`, else `GITHUB_SHA`, else git HEAD | Release for regression tracking |
| `traces` | `true` | Send one trace per test file |
| `tracesSampleRate` | `SENTRY_TRACES_SAMPLE_RATE`, else `1` | Fraction of file traces sent; failures and flakes are always sent |
| `failures` | `true` | Send an issue per failing test |
| `flaky` | `true` | Send an issue per flaky test |
| `attachments` | `true` | Attach page snapshots and custom failure attachments |
| `tags` | | Extra tags added to every event |

## Spans

| `op` | Description | `data` |
| --- | --- | --- |
| `test.file` (transaction) | File path relative to root | `environment_setup` measurement (Vitest) |
| `test.collect` | Importing the test file and setup files | |
| `test.suite` | Describe block full name | `code.lineno` (Vitest) |
| `test.case` | Test full name (Jest: one per attempt) | `test.retries`, `test.flaky`, `code.lineno` (Vitest) |
| `test.hook` | `beforeEach`, `afterEach`, `beforeAll`, `afterAll` (Vitest also `beforeEach cleanup`) | `hooks`, `test.retry` |
| `test.fn` | Test function body | `test.retry` |

All hooks of the same phase for a test (setup files, describe blocks, and test-level) are grouped
into one `test.hook` span. With `@ctrl/dom`, nested spans include:

| `op` | Description | `data` |
| --- | --- | --- |
| `react.render`, `react.rerender` | `render(<Signup />)` | |
| `testing-library.query` | `getByRole("button", { name: "Save" })`, `findByText("Saved")` | `matches`, plus `checks` for `findBy*` |
| `testing-library.wait_for` | `waitFor(() => expect(screen.getByText("Saved")).toBeVisible())` | `checks` |
| `testing-library.fire_event` | `fireEvent.click(button "Save")` | |
| `user-event.<action>` | `user.type(textbox "Email", "ada@example.com")` | |

Spans where `@ctrl/dom`'s virtual clock skipped idle time record `clock.skipped_ms`. Each test
keeps up to 300 spans (overflow counted in `spans.dropped`). Transactions cap at 1,000 spans;
larger files split on whole-test boundaries into `<file> (part 2 of N)` transactions in the same
trace.

## Custom spans and attachments

Uses `node:diagnostics_channel` so instrumentation code does not need to import this package.

Emit a child span on `sentry-tests:span`:

```ts
import { tracingChannel } from "node:diagnostics_channel";

const spans = tracingChannel("sentry-tests:span");
export const seed = (rows: Row[]) =>
  spans.tracePromise(() => db.insert(rows), {
    op: "db.seed",
    description: `seed ${rows.length} rows`,
    data: { rows: rows.length },
    async: true,
  });
```

Attach files or contexts on failure via `sentry-tests:failure` (published before `afterEach` hooks
run):

```ts
// setup file
import { channel } from "node:diagnostics_channel";
import { store } from "../src/store";

channel("sentry-tests:failure").subscribe((failure) => {
  failure.attachments.push({
    filename: "store.json",
    contentType: "application/json",
    data: JSON.stringify(store.getState()),
  });
  failure.contexts.feature_flags = { ...flags };
  // failure.waitUntil(promise) waits up to 5 s for async work (e.g. a screenshot).
});
```

Message shape is exported as `FailureMessage` from `@ctrl/sentry-tests`. Subscribers must not throw.

## Overhead and limits

- **Overhead:** nothing is collected without a DSN. With reporting enabled, workers
  append spans into plain arrays while the main process sends envelopes asynchronously; on Sentry's
  component suite (15 files, 589 tests, Jest), wall time stays within run-to-run noise. Use
  `tracesSampleRate` to limit Sentry span quota.
- **Concurrent tests (`test.concurrent`):** Jest tests running concurrently in the same file share
  the span stack, so spans can nest under the wrong test. Vitest isolates them properly.
- **Vitest browser mode:** sends failure issues without traces or page captures.
- **Sensitive DOM content:** `page.html` contains whatever the test rendered; set
  `attachments: false` to disable page uploads.
- **Jest console logs:** Jest reports console output per file rather than per test, so Jest
  failures omit console breadcrumbs.

## Compared with @sentry/jest-environment

Unlike [@sentry/jest-environment](https://github.com/getsentry/jest-sentry-environment), which
wraps a Jest environment and records transactions via the Sentry SDK, `@ctrl/sentry-tests` hooks
the test runner directly (working with both Vitest and Jest under any environment), reports
failures and flakes as issues with page attachments, and accepts custom spans/attachments over
`diagnostics_channel` with zero runtime dependencies.

## How it works

In each worker, the runner (wrapped Vitest `TestRunner.trace` or `jest-circus` events) tracks the
active span in `AsyncLocalStorage` using `perf_hooks` timestamps (unaffected by fake timers). On
failure, it captures the page and publishes `sentry-tests:failure` before `afterEach` hooks run.
Vitest passes file spans to the main process via task metadata; Jest writes them to a temporary
directory owned by the reporter. The reporter constructs Sentry envelopes and flushes them as files
finish.

## Development

`node packages/sentry-tests/scripts/relay-check.ts` validates generated envelopes against Sentry
Relay (`getsentry/relay` via Docker) and fails if Relay rejects or drops any field. Pass
`--run "<command>"` to execute a test suite against Relay.

MIT licensed. Part of [@ctrl/dom](https://github.com/scttcper/dom).
