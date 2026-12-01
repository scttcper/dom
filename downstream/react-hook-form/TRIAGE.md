# React Hook Form downstream triage

What still differs between jsdom and the ctrl-dom modes, and why. Suite: `react-hook-form/react-hook-form`
@ `170a9e7` (`manifest.json`), Jest `Web` project, `--preset all`. Current counts and the tests marked
`flaky` are in `downstream/baseline.json` and the README's results table.

Both open items are intermittent and come from documented deviations (host classes, React's
scheduler on `setImmediate`). Neither fails on jsdom.

## Open

| # | test | modes | cause | owner | status |
| --: | --- | --- | --- | --- | --- |
| 1 | `useForm/getValues.test.tsx` › "getValues return defaultValues deep merge with form values" | both, intermittent | `File` is Node's: deep equality sees its `lastModified` | dom-core (host delegates, decision) | deviation |
| 2 | `useFieldArray.test.tsx` › "not corrupt parent state when remove is called with values prop" | both, intermittent | React's scheduler runs on `setImmediate` under @ctrl/dom, `setTimeout` under jest-environment-jsdom | jest-environment (decision) | deviation |

### 1. Host `File` in deep equality

- The test builds `new File([''], 'filename')` during render and again in the expectation and
  compares them with `toEqual`. A File's `lastModified` defaults to the creation time
  (https://w3c.github.io/FileAPI/#dom-file-lastmodified), so the two differ whenever a millisecond
  boundary falls between them.
- On jsdom the window's `File` is jsdom's wrapper, whose state lives behind a non-enumerable impl
  symbol, so `toEqual` sees no own properties and always passes (jest-fixed-jsdom keeps jsdom's
  File; it only swaps Blob, fetch and streams). @ctrl/dom exposes Node's `File` (`HOST_DELEGATES`,
  `packages/dom/src/window/Window.ts`), whose state, `lastModified` included, is in own enumerable
  symbol properties that Jest's equality compares.
- Kept as a deviation: Node's File and Blob work with Node's fetch, FormData and streams. The
  upstream test itself depends on timing.

### 2. React's scheduler on `setImmediate`

- The test guards an ordering race between a `values` prop update and `remove()`. The final state
  sometimes keeps a trailing empty row (`[{ name: 'Bob', … }, {}]`).
- jest-environment-jsdom has neither `setImmediate` nor `MessageChannel`, so React's scheduler
  falls back to `setTimeout(0)`. @ctrl/dom-jest-environment keeps Node's `setImmediate`
  (docs/deviations.md, "Window"), which runs React's work earlier relative to `waitFor`'s polling
  and the test's effects. Deleting `setImmediate` and `MessageChannel` from the ctrl-dom global
  made it pass; disabling time skipping (`CTRL_DOM_TIME_SKIP=0`) did not.
- Kept as a deviation: a browser's scheduler runs on `MessageChannel`, which orders like
  `setImmediate`, so this is a latent race in the code under test.

## Fixed

| what | where fixed | repro |
| --- | --- | --- |
| `'value' in el.attributes` was false: NamedNodeMap had no named properties, so a checked checkbox submitted `true` instead of its `value` (2 `register.test.tsx` tests) | `packages/dom/src/collections/NamedNodeMap.ts` | `repros/namednodemap-named-properties.test.ts` |

## Notes

- jest-fixed-jsdom puts Node's `fetch`/`Request`/`Response`/`Blob`/streams on the jsdom global;
  the ctrl-dom modes use @ctrl/dom-jest-environment's equivalent, `testEnvironmentOptions.nodeFetch: true`.
- The `Server` project (`*.server.test.tsx`, `testEnvironment: node`) is not run: it never touches a DOM.
