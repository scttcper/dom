# Debugging tests with coding agents

`@ctrl/dom` provides an opt-in output mode that replaces Testing Library's HTML dumps with compact
Playwright-style accessibility snapshots, closest-match hints, and automatic failure snapshots.
When disabled, all output stays byte-identical to `@testing-library/dom` (and custom
`configure({ getElementError })` overrides always take precedence).

## Usage

Enable via environment variable or the Vitest plugin (`CTRL_DOM_DEBUG` in the shell overrides the
plugin option):

```sh
CTRL_DOM_DEBUG=aria pnpm vitest run src/Checkout.test.tsx
CTRL_DOM_DEBUG=aria npx jest src/Checkout.test.tsx
```

```ts
// vitest.config.ts
plugins: [ctrlDom({ debug: "aria" })],
```

Debug mode is never auto-enabled from agent env vars like `CLAUDECODE` so suites asserting exact
upstream error messages stay unaffected.

| Variable | Values | Effect |
| --- | --- | --- |
| `CTRL_DOM_DEBUG` | `aria`, `compact` (`html` alias) | Default format for `prettyDOM`, `debug()`, query errors, and failure snapshots (`compact` strips `class`, `style`, SVG internals, and ANSI colors) |
| `CTRL_DOM_DEBUG_LINES` | positive integer | Line budget for snapshots (default `200`; `100` inside errors) |

Optional snippet for `CLAUDE.md` / `AGENTS.md`:

```md
## Component tests

- When a component test fails, rerun that file with `CTRL_DOM_DEBUG=aria`. Read "Closest matches"
  and the accessibility snapshot instead of adding `screen.debug()`.
- Derive queries from the snapshot (`- button "Pay now"` → `getByRole("button", { name: "Pay now" })`)
  and assert structure with `expect(container).toMatchAriaSnapshot(...)`.
```

## Snapshot format

`ariaSnapshot(container?, options?)` and `screen.ariaSnapshot(options?)` output the accessibility
tree in [Playwright's aria snapshot YAML](https://playwright.dev/docs/aria-snapshots) using
`@ctrl/dom/aria`'s exact role, name, and visibility rules:

```yaml
- banner:
  - navigation "Main":
    - link "Home" [current=page]
- main:
  - heading "Checkout" [level=1]
  - form "Payment":
    - textbox "Email" [active]: ada@example.com
    - checkbox "Remember me" [checked]
    - combobox "Country":
      - option "Canada" [selected]
    - slider "Volume": "30"
    - button "Menu" [expanded=false]
    - button "Pay" [disabled]
    - paragraph: Total due today
    - list:
      - listitem: Item 0
      - listitem: Item 1
      - listitem … (+46 more)
# … 120 more lines (raise maxLines or CTRL_DOM_DEBUG_LINES)
```

- **Roles & names:** `- role "name"`. Roleless containers (`<div>`, `<span>`, `role="none"` /
  `"presentation"`, SVG internals) are skipped and their children hoisted. `<input type="password">`
  has no role in `aria-query` and is omitted (use `getByLabelText`).
- **States:** `[checked]`, `[checked=mixed]`, `[disabled]`, `[expanded]`, `[expanded=false]`,
  `[pressed]`, `[pressed=false]`, `[pressed=mixed]`, `[selected]`, `[level=N]`, `[current]` /
  `[current=page]`, `[busy]`, `[active]` (`document.activeElement`), and `[hidden]`.
- **Values & text:** shown after the colon for inputs/sliders/comboboxes or text-only nodes
  (labels already reflected in the accessible name are not duplicated). Mixed text runs use
  `- text:`.
- **Hidden content:** excluded by default (matching `*ByRole`). Pass `{ hidden: true }` to include
  excluded elements tagged `[hidden]`. Snapshotting a hidden element directly prints a header
  comment explaining why it is excluded.

Options for `ariaSnapshot()`, `prettyDOM(el, max, { format: "aria" | "compact" | "pretty", ... })`,
`screen.debug()`, and `render().debug()`:

| Option | Default | Description |
| --- | --- | --- |
| `hidden` | `false` | Include accessibility-excluded elements marked `[hidden]` |
| `maxLines` | `200` (`CTRL_DOM_DEBUG_LINES`) | Max lines before `# … N more lines` |
| `maxTextLength` | `100` | Truncate names, values, and text with `…` |
| `collapseAfter` | `5` | Collapse runs of identical sibling roles (`Infinity` disables) |
| `urls` | `false` | Print link targets as `- /url: …` children |

## Closest matches

Under `CTRL_DOM_DEBUG`, failed queries list likely fixes before the snapshot:

```
Unable to find an accessible element with the role "button" and name "Submit"

Closest matches:
- text: "Submit"  # in <div>, which has no role: give it role="button" or use getByText
- button "Pay now"  # same role, other name

Accessibility snapshot of <body> (CTRL_DOM_DEBUG=aria):
- main:
  - heading "Checkout" [level=1]
  - form "Payment":
    - textbox "Email address"
    - button "Pay now"
    - text: Submit
```

| Query | Candidates shown |
| --- | --- |
| `*ByRole` | Hidden matches (with exclusion reason), right role/name with mismatched state filter, same name with another role, matching text inside a roleless element, and same-role elements with similar or other names |
| `*ByText` | Text split across child elements, similar text, or matches excluded by `selector` |
| `*ByLabelText` | Form controls with accessible names, placeholder-only controls, and unlabeled controls |

`"Found multiple elements"` errors print snapshot lines for each match. `findBy*` and `waitFor`
timeouts preserve candidates and print the snapshot once.

## Failure snapshots and diffs

Use `diffAriaSnapshots(before, after)` to inspect state changes between snapshots:

```ts
const before = screen.ariaSnapshot();
await user.click(screen.getByRole("button", { name: "Menu" }));
console.log(diffAriaSnapshots(before, screen.ariaSnapshot()));
```

```
  - navigation "Main":
-   - button "Menu" [expanded=false]
+   - button "Menu" [expanded]
+   - menu:
+     - menuitem "Settings"
```

Under `CTRL_DOM_DEBUG`, **every** failing test (assertion failures, thrown errors, not just
queries) appends a pre-cleanup snapshot of `document.body` to its error — plus a diff if the test
already took an earlier snapshot (or `the same as above` if a query error already printed it):

- **Jest (`@ctrl/dom-jest-environment` or `preset: "@ctrl/dom"`):** enabled automatically via
  `handleTestEvent` before `afterEach` hooks run (disabled completely when `CTRL_DOM_DEBUG` is
  unset).
- **Vitest (`ctrlDom()`):** enabled automatically via `@ctrl/dom/vitest-environment/failure-snapshot`
  (add that path to `setupFiles` manually if using the bare environment). With `globals: false`, an
  imported `afterEach(cleanup)` registered inside the test file runs before the snapshot hook.

## `toMatchAriaSnapshot`

`@ctrl/dom/jest-dom` (and `/vitest`, `/jest-globals`, `/matchers`) adds
`expect(element).toMatchAriaSnapshot(template)` with
[Playwright's](https://playwright.dev/docs/aria-snapshots) partial-matching rules (standalone
matcher: `matchAriaSnapshot(container, template)` from `@ctrl/dom/testing-library/agent`):

```ts
expect(screen.getByRole("form", { name: "Payment" })).toMatchAriaSnapshot(`
  - form "Payment":
    - textbox "Email": ada@example.com
    - checkbox "Remember me" [checked]
    - button /Pay \\d+ €/ [disabled]
`);
```

- **Partial matching:** listed children must appear in order; unlisted siblings, attributes, or
  omitted names are ignored. A single root node matches anywhere in the subtree; multiple top-level
  nodes must share a parent.
- **Names & text:** `"exact"` (whitespace-normalized) or `/regex/`. `- role: text` matches text
  content or input values; `- text: …` matches text runs.
- **States:** `[checked]`, `[checked=false]`, `[checked=mixed]`, `[disabled]`, `[expanded]`,
  `[expanded=false]`, `[pressed]`, `[selected]`, `[level=N]`, `[active]`, `[current]` /
  `[current=page]`, `[busy]`, `[hidden]`.
- **Strict matching & URLs:** `- /children: equal` (direct children) or `deep-equal` (full
  subtree); `- /url: …` matches link `href`.
- Passing `document.body`, a `Document`, or a `DocumentFragment` matches against its children;
  hidden elements are excluded. Invalid templates throw `AriaTemplateError` with line and caret.

Failures project the closest matching subtree onto the template shape so the diff isolates actual
mismatches, followed by the full received tree (uncollapsed, ready to copy):

```
expect(element).toMatchAriaSnapshot(template)

- Expected  - 2  (template)
+ Received  + 2  (closest part of the accessibility tree)

  - list:
    - listitem: One
-   - listitem: Three
+   - listitem: Two
- - checkbox "Agree" [checked]
+ - checkbox "Agree"

Received accessibility tree:
- list:
  - listitem: One
  - listitem: Two
- checkbox "Agree"
```
