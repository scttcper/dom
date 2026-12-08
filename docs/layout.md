# Layout-lite

By default `@ctrl/dom` has no layout engine (like jsdom and happy-dom), so geometry APIs return
zeros. Opt-in `layout: "lite"` replaces those zeros with a simple, deterministic box model for
components whose behavior depends on geometry without mocking prototypes by hand:

- **Virtualizers** (TanStack Virtual, react-window, react-virtuoso, React Aria `Virtualizer`):
  `offsetHeight`/`clientHeight`, `scrollTop`, `scrollHeight`, and `ResizeObserver`.
- **Positioning** (Floating UI, Radix popper, Base UI positioners): `getBoundingClientRect()`,
  `offsetParent`, `offsetWidth`/`offsetHeight`, `clientWidth`/`clientHeight`, and ancestor scroll
  offsets.
- **Scroll containers & `scrollIntoView()`:** comparing `scrollHeight` against `clientHeight` and
  clamping scroll offsets.

Layout-lite is a predictable approximation, not a browser layout engine. Tests depending on real
typography, wrapping, or pixel-exact layout belong in a browser.

## Enabling

Off (`"none"`) by default in every compat profile (`jsdom-26`, `jsdom-30`, `modern`):

| Where | Option |
| --- | --- |
| `createWindow` | `createWindow({ layout: "lite" })` |
| Vitest plugin | `plugins: [ctrlDom({ layout: "lite" })]` |
| Vitest config | `environmentOptions: { "ctrl-dom": { layout: "lite" } }` |
| Vitest, single file | `// @vitest-environment-options {"layout":"lite"}` (replaces config options for that file) |
| Jest (`@ctrl/dom-jest-environment`) | `testEnvironmentOptions: { layout: "lite" }` |

Iframes inherit their parent window's layout mode. `ResizeObserver` delivery requires the
`ResizeObserver` global (`compat: "modern"`); under jsdom compat profiles (where `ResizeObserver`
is absent), libraries like TanStack Virtual fall back to synchronous `offsetWidth`/`offsetHeight`
reads, which layout-lite answers directly.

## Example

```tsx
function List() {
  const parentRef = useRef<HTMLDivElement>(null);
  const v = useVirtualizer({
    count: 1000,
    getScrollElement: () => parentRef.current,
    estimateSize: () => 35,
  });
  return (
    <div ref={parentRef} data-testid="scroller" style={{ height: 400, overflow: "auto" }}>
      <div style={{ height: v.getTotalSize(), position: "relative" }}>
        {v.getVirtualItems().map((item) => (
          <div
            key={item.key}
            role="row"
            style={{ position: "absolute", top: 0, height: 35, transform: `translateY(${item.start}px)` }}
          >
            Row {item.index}
          </div>
        ))}
      </div>
    </div>
  );
}

test("renders the visible window and follows scrolling", () => {
  render(<List />);
  expect(screen.getAllByRole("row")).toHaveLength(12 + 1); // 400 / 35 + overscan
  act(() => {
    screen.getByTestId("scroller").scrollTop = 3500; // clamps and fires `scroll`
  });
  expect(screen.getAllByRole("row")[0]).toHaveTextContent("Row 99");
});
```

## Model

Layout runs lazily on the first geometry read after a change to `Document[$version]` (any DOM or
inline-style mutation), `Document[$styleVersion]` (stylesheets or media queries), or viewport size,
and caches boxes in `WeakMap`s until the next invalidation. Mutations never trigger layout, and
scrolling applies offsets at read time without relayout. When disabled, geometry getters return
zeros with no layout overhead.

### Inputs

| Input | Behavior |
| --- | --- |
| Computed `display` | `none`: no box for element or subtree. `contents`: children lay out in parent. `flex`/`inline-flex`: single-line flex. `table-row`: cells split width evenly. `inline-block`/`inline-flex`/`inline-grid`/`inline-table` and replaced elements: atomic inline boxes. `inline`: inline boxes (treated as block if containing a block child). Everything else (`block`, `grid`, `table`, `list-item`, `flow-root`, etc.): block. |
| `width`, `height`, `min-*`, `max-*` | `px`, `em`, `rem`, `ex`/`ch` (`0.5em`), `%`, `vw`/`vh`/`vmin`/`vmax`, absolute units, and `calc()`/`min()`/`max()`/`clamp()`. `auto` width fills the containing block; `auto` height fits content. Percentage heights require a definite containing block height. |
| `box-sizing` | `border-box` subtracts padding and border from `width`/`height`. |
| `margin-*`, `padding-*`, `border-*-width` | Resolved per side (percentages against containing block width). No margin collapsing; `margin: 0 auto` centers definite widths; border width is `0` when style is `none`. |
| `font-size`, `line-height` | Each text run forms a single line box of height `line-height` (`normal` = `1.2 × font-size`). |
| `position`, `top`/`right`/`bottom`/`left` | `relative` offsets the box and subtree. `absolute` positions against the nearest positioned/transformed ancestor's padding box (or viewport); `left`+`right` / `top`+`bottom` size `auto` dimensions; otherwise `auto` width shrinks to fit. `fixed` positions against the viewport and ignores window scroll. `sticky` behaves as `static`. |
| Flex (`flex-direction`, `flex-grow`/`-shrink`/`-basis`, `gap`, `justify-content`, `align-items`/`align-self`) | Single flex line (no wrapping; `*-reverse` reverses order). Base size uses `flex-basis`, then `width`/`height`, then content. Free space distributes via `flex-grow`; overflow shrinks by `flex-shrink × base` (no `min-content` floor). Cross size uses definite container size or tallest item (`stretch` default). |
| `overflow-x`/`-y` | Anything other than `visible`/`clip` creates a scroll container. |
| `transform` | `translate()`, `translateX()`/`Y()`, `translate3d()`, and `matrix()` translations shift `getBoundingClientRect()` (and subtree), not `offsetTop`/`offsetLeft`. Other transforms are ignored. |
| Text | `0.5 × font-size` per character after whitespace collapse (leading/trailing whitespace trimmed per text node). Inline siblings share one line (no wrapping); `<br>` breaks the line. |
| Replaced elements | `img`: `width`/`height` attributes (`0` if absent), scaled by CSS size. `canvas`, `video`, `iframe`, `embed`, `object`, `svg`: attributes or `300×150`. `audio`: `300×54`. `input`: checkbox/radio `13×13`, buttons fit value text, others `size` (20) × `0.5em`. `textarea`: `cols × 0.5em` by `rows` lines. `select`: longest option + `20px`, 1 line (or `size` lines). |
| Viewport | `innerWidth`/`innerHeight` (default `1024×768`) is the initial containing block and root client box. No UA `body` margin and no scrollbars. |
| Shadow trees | Shadow hosts lay out shadow root children; `<slot>` lays out assigned nodes (or fallback content). |

### API behavior

Elements without a box (`display: none` and descendants, disconnected nodes, `<select>` options,
SVG internals) return zeros / empty rects.

| API | Behavior |
| --- | --- |
| `getBoundingClientRect()` | Border box with transforms applied, minus ancestor scroll offsets and `window.scrollX`/`Y` (except `position: fixed`). |
| `getClientRects()` | Single rect equal to `getBoundingClientRect()`. |
| `offsetWidth`, `offsetHeight` | Rounded border box dimensions. |
| `offsetTop`, `offsetLeft` | Rounded border edge relative to `offsetParent`'s padding edge (or document origin), ignoring transforms and scroll. |
| `clientTop`, `clientLeft` | Top/left border widths. |
| `clientWidth`, `clientHeight` | Padding box (viewport on root element; `0` on inline boxes). |
| `scrollWidth`, `scrollHeight` | Content extent (descendant margin boxes, excluding nested scroll containers and fixed boxes) plus end padding, at least `clientWidth`/`clientHeight`. |
| `scrollTop`, `scrollLeft` (get) | Clamped to `[0, scrollHeight - clientHeight]` (re-clamped if content shrinks). |
| `scrollTop`, `scrollLeft` (set), `scroll()`, `scrollTo()`, `scrollBy()` | Clamp and synchronously dispatch `scroll` when changed. Root element scroll offsets do not change `window.scrollX`/`Y`. |
| `scrollIntoView(arg)` | Scrolls ancestor scroll containers (innermost first) to bring border box into view (`block`: `start` default / `end` / `center` / `nearest`; `inline`: `nearest`). Does not scroll `window`. |
| `ResizeObserver` | Delivers once on `observe()`, then on box size changes (`content-box`, `border-box`, `device-pixel-content-box`) in a microtask after `observe()` and after layout recomputations (capped at 32 consecutive rounds). |
| `getComputedStyle()` | Unchanged (keeps specified values such as `width: auto`; see [deviations.md](deviations.md)). |

Unchanged under `layout: "lite"`: `IntersectionObserver` (no-op), `window.scroll*` (no clamping),
`visualViewport` (profile-gated), SVG geometry (`getBBox`, etc.), and `Range.getBoundingClientRect()`.

### Known limits

No margin collapsing, floats, line wrapping, multi-line flex, grid tracks (treated as block),
intrinsic table column sizing, writing modes/RTL, `position: sticky`, `min-width: auto` on flex
items, scale/rotate transforms, scrollbars, real font metrics, or `:hover`/`:focus` relayout
without a DOM mutation. Absolutely positioned descendants whose containing block lies outside a
flex item keep their pre-flex static position and contribute to `scrollHeight` only on their
containing block and its ancestors.
