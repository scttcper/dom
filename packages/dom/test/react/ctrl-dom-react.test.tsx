/**
 * @ctrl/dom/react-specific behavior that the upstream suites do not pin.
 */
import { describe, expect, onTestFinished, test, vi } from "vitest";
import * as React from "react";
import * as pure from "@ctrl/dom/react/pure";
import * as main from "@ctrl/dom/react";

vi.mock("react", async (importOriginal) => {
  const react = await importOriginal<typeof React>();
  return { ...react, act: vi.fn(react.act) };
});

declare const document: any;

describe("entry points", () => {
  test("the main entry re-exports everything from /pure plus DOM Testing Library", () => {
    for (const key of Object.keys(pure)) expect(main).toHaveProperty(key);
    for (const key of [
      "render",
      "renderHook",
      "cleanup",
      "act",
      "fireEvent",
      "screen",
      "within",
      "waitFor",
      "configure",
      "getConfig",
      "prettyDOM",
      "queries",
    ]) {
      expect(typeof (main as any)[key]).not.toBe("undefined");
    }
  });

  test("fireEvent keeps every DOM Testing Library alias", async () => {
    const dtl = await import("@ctrl/dom/testing-library");
    for (const key of Object.keys(dtl.fireEvent)) expect(typeof (main.fireEvent as any)[key]).toBe("function");
  });
});

describe("render result", () => {
  test("hydrating a container previously mounted with createRoot throws the upstream error", () => {
    const container = document.createElement("div");
    main.render(<p>client</p>, { container });
    expect(() => main.render(<p>server</p>, { container, hydrate: true })).toThrow(
      "Attempted to hydrate a non-hydrateable root. This is a bug in `@testing-library/react`.",
    );
  });

  test("query functions are own enumerable properties bound to baseElement, shared across renders", () => {
    const a = main.render(<p>one</p>);
    const b = main.render(<p>two</p>);
    expect(Object.keys(a)).toEqual(
      expect.arrayContaining([
        "container",
        "baseElement",
        "debug",
        "rerender",
        "unmount",
        "asFragment",
        "getByText",
        "findAllByRole",
      ]),
    );
    expect(a).not.toBe(b);
    expect(a.getByText).toBe(b.getByText);
    expect(a.getByText("two")).toBe(b.container.firstChild);
  });

  test("keeps upstream's key order (render fields, then the queries), and each render its own fields", () => {
    const a = main.render(<p>one</p>);
    const b = main.render(<p>two</p>);
    expect(Object.keys(a).slice(0, 6)).toEqual([
      "container",
      "baseElement",
      "debug",
      "unmount",
      "rerender",
      "asFragment",
    ]);
    expect(Object.keys(a)).toEqual(Object.keys(b));
    expect(Object.keys(a)).toHaveLength(6 + Object.keys(main.queries).length);
    expect(a.container).not.toBe(b.container);
    expect(a.unmount).not.toBe(b.unmount);
    const copy = { ...a };
    expect(copy.getByText("one")).toBe(a.container.firstChild);
  });

  test("custom queries are bound per render and replace the defaults", () => {
    const queryAllByFoo = (container: any) => Array.from(container.querySelectorAll("[data-foo]"));
    const queries = { getByFoo: (container: any) => queryAllByFoo(container)[0] };
    const result: any = main.render(<span data-foo="x">foo</span>, { queries: queries as any });
    expect(Object.keys(result)).not.toContain("getByText");
    expect(result.getByFoo()).toBe(result.container.firstChild);
  });

  test("custom queries are read from the object at each render: a query replaced or added on the same object is the one bound next", () => {
    const first = vi.fn(() => "first");
    const second = vi.fn(() => "second");
    const queries: Record<string, (container: any) => unknown> = { getByFoo: first };
    const a: any = main.render(<i />, { queries: queries as any });
    expect(a.getByFoo()).toBe("first");
    // The same number of keys, another function (what vi.spyOn does to a query object).
    queries.getByFoo = second;
    const b: any = main.render(<i />, { queries: queries as any });
    expect(b.getByFoo()).toBe("second");
    queries.getByBar = first;
    const c: any = main.render(<i />, { queries: queries as any });
    expect([c.getByFoo(), c.getByBar()]).toEqual(["second", "first"]);
    expect(Object.keys(c).slice(0, 6)).toEqual([
      "container",
      "baseElement",
      "debug",
      "unmount",
      "rerender",
      "asFragment",
    ]);
  });

  test("a different baseElement gets its own bound queries", () => {
    const host = document.body.appendChild(document.createElement("section"));
    const a = main.render(<b>in host</b>, { baseElement: host });
    const b = main.render(<b>in body</b>);
    expect(a.getByText).not.toBe(b.getByText);
    expect(a.queryByText("in body")).toBeNull();
    host.remove();
  });

  test("removing a focused input during cleanup leaves focus on the body without firing blur", () => {
    const onBlur = vi.fn();
    const nativeBlur = vi.fn();
    const view = main.render(<input onBlur={onBlur} />);
    const field = view.getByRole("textbox");
    field.addEventListener("blur", nativeBlur);
    field.focus();
    expect(document.activeElement).toBe(field);
    main.cleanup();
    expect(document.activeElement).toBe(document.body);
    expect(onBlur).not.toHaveBeenCalled();
    expect(nativeBlur).not.toHaveBeenCalled();
  });
});

describe("container reuse", () => {
  // React's createRoot adds its 142 root listeners only to a container it has not listened on
  // (listenToAllSupportedEvents): https://react.dev/reference/react-dom/client/createRoot
  test("a container render() created is given to the next render() after cleanup(), and its events still reach React", () => {
    const first = main.render(<p>one</p>);
    main.cleanup();
    expect(first.container.parentNode).toBeNull();
    const onClick = vi.fn();
    const second = main.render(<button onClick={onClick}>two</button>);
    expect(second.container).toBe(first.container);
    expect(second.container.parentNode).toBe(document.body);
    expect(second.container.innerHTML).toBe("<button>two</button>");
    main.fireEvent.click(second.getByRole("button"));
    expect(onClick).toHaveBeenCalledTimes(1);
    main.cleanup();
  });

  test("two renders alive at once get different containers", () => {
    const a = main.render(<p>a</p>);
    const b = main.render(<p>b</p>);
    expect(a.container).not.toBe(b.container);
    main.cleanup();
  });

  test.each([
    ["an attribute", (c: any) => c.setAttribute("data-mine", "")],
    ["a listener", (c: any) => c.addEventListener("click", () => {})],
    ["a handler property", (c: any) => (c.ontoggle = () => {})],
    ["an own property", (c: any) => (c.mine = 1)],
    [
      "a mutation observer",
      (c: any) => {
        const observer = new MutationObserver(() => {});
        onTestFinished(() => observer.disconnect());
        observer.observe(c, { childList: true });
      },
    ],
    ["a shadow root", (c: any) => c.attachShadow({ mode: "closed" })],
    ["a child", (c: any) => c.append("left behind")],
  ])("a container the test gave %s is not reused", (_what, touch) => {
    main.cleanup();
    const first = main.render(<p>one</p>);
    touch(first.container);
    main.cleanup();
    const second = main.render(<p>two</p>);
    expect(second.container).not.toBe(first.container);
    main.cleanup();
  });

  test("a container the caller passed is never reused", () => {
    main.cleanup();
    const mine = document.body.appendChild(document.createElement("div"));
    main.render(<p>one</p>, { container: mine });
    main.cleanup();
    expect(main.render(<p>two</p>).container).not.toBe(mine);
    main.cleanup();
  });
});

describe("act environment", () => {
  test("act restores IS_REACT_ACT_ENVIRONMENT after an async callback resolves", async () => {
    const g = globalThis as any;
    g.IS_REACT_ACT_ENVIRONMENT = "sentinel";
    const pending = main.act(async () => {
      expect(g.IS_REACT_ACT_ENVIRONMENT).toBe(true);
      await Promise.resolve();
    });
    expect(g.IS_REACT_ACT_ENVIRONMENT).toBe(true);
    await pending;
    expect(g.IS_REACT_ACT_ENVIRONMENT).toBe("sentinel");
    g.IS_REACT_ACT_ENVIRONMENT = true;
  });

  test("waitFor runs with IS_REACT_ACT_ENVIRONMENT=false and restores it", async () => {
    const g = globalThis as any;
    let during: unknown;
    await main.waitFor(() => {
      during = g.IS_REACT_ACT_ENVIRONMENT;
    });
    expect(during).toBe(false);
    expect(g.IS_REACT_ACT_ENVIRONMENT).toBe(true);
  });

  test("asyncWrapper restores the act environment when the callback throws or rejects", async () => {
    const { getConfig } = await import("@ctrl/dom/testing-library");
    const error = new Error("Action failed");
    const fail = () => {
      throw error;
    };
    for (const callback of [fail, () => Promise.reject(error)]) {
      await expect(getConfig().asyncWrapper(callback)).rejects.toBe(error);
      expect((globalThis as any).IS_REACT_ACT_ENVIRONMENT).toBe(true);
    }
  });

  test("asyncWrapper's drain: work that microtasks queued behind it schedule (React's scheduler, through setImmediate) runs before it resolves, as with the 0 ms timer", async () => {
    // Downstream: React Hook Form's useFieldArray "not corrupt parent state when remove is called
    // with values prop" read its update log before React's effects ran when the drain decided
    // from a microtask that it could take one turn.
    const { getConfig } = await import("@ctrl/dom/testing-library");
    for (let i = 0; i < 3; i++) await new Promise<void>((resolve) => setImmediate(resolve));
    const order: string[] = [];
    await getConfig().asyncWrapper(async () => {
      queueMicrotask(() => queueMicrotask(() => setImmediate(() => order.push("scheduled work"))));
    });
    order.push("drained");
    expect(order).toEqual(["scheduled work", "drained"]);
  });

  test("asyncWrapper's drain: an immediate queued behind it still runs first when over 1 ms passes before the next event-loop turn", async () => {
    // A 0 ms timer armed while the immediate is pending comes due in the timers phase of the
    // next turn, ahead of the check phase, once 1 ms has passed: the drain takes the turn first.
    const { getConfig } = await import("@ctrl/dom/testing-library");
    for (let i = 0; i < 3; i++) await new Promise<void>((resolve) => setImmediate(resolve));
    const order: string[] = [];
    const stall = (): void => {
      const end = performance.now() + 3;
      while (performance.now() < end);
    };
    await getConfig().asyncWrapper(async () => {
      queueMicrotask(() =>
        queueMicrotask(() => {
          setImmediate(() => order.push("scheduled work"));
          // After the drain's own tick has looked at the loop.
          queueMicrotask(() => process.nextTick(() => process.nextTick(stall)));
        }),
      );
    });
    order.push("drained");
    expect(order).toEqual(["scheduled work", "drained"]);
  });

  test("nested eventWrapper calls run inside a single act", () => {
    const spy = vi.fn();
    function Clicker() {
      const [n, setN] = React.useState(0);
      return (
        <button
          onClick={() => {
            setN(n + 1);
            main.fireEvent.focus(document.activeElement ?? document.body);
            spy(n);
          }}
        >
          {n}
        </button>
      );
    }
    main.render(<Clicker />);
    const reactAct = vi.mocked(React.act).mockClear();
    main.fireEvent.click(main.screen.getByRole("button"));
    expect(reactAct).toHaveBeenCalledTimes(1);
    expect(main.screen.getByRole("button")).toHaveTextContent("1");
    expect(spy).toHaveBeenCalledWith(0);
  });

  // render and fireEvent open React's own act scope: a scope opened by assigning React's act queue
  // directly leaves React's scope depth at zero, and an act nested in it then closes the queue on
  // its way out, so what the callback does afterwards runs outside act.
  describe("an act nested in a render or event callback leaves the rest of the callback inside the outer act", () => {
    function Counter({ nested }: { nested: (update: () => void) => void }) {
      const [before, setBefore] = React.useState(0);
      const [inside, setInside] = React.useState(0);
      const [after, setAfter] = React.useState(0);
      return (
        <button
          onClick={() => {
            setBefore(1);
            nested(() => setInside(1));
            setAfter(1);
          }}
        >
          {before}-{inside}-{after}
        </button>
      );
    }

    test.each([
      ["React.act", (update: () => void) => void React.act(update)],
      ["the exported act", (update: () => void) => void main.act(update)],
      [
        "render",
        (update: () => void) => {
          main.render(<i>nested</i>);
          update();
        },
      ],
    ])("%s in an event handler: updates after it are flushed by fireEvent, with no act warning", (_name, nested) => {
      const error = vi.spyOn(console, "error").mockImplementation(() => {});
      try {
        main.render(<Counter nested={nested} />);
        main.fireEvent.click(main.screen.getByRole("button"));
        expect(main.screen.getByRole("button")).toHaveTextContent("1-1-1");
        expect(error).not.toHaveBeenCalled();
      } finally {
        error.mockRestore();
      }
    });

    test("fireEvent in a layout effect of the render: its update and the effect's own are flushed by render", () => {
      const error = vi.spyOn(console, "error").mockImplementation(() => {});
      function ClicksItself() {
        const [clicks, setClicks] = React.useState(0);
        const [effects, setEffects] = React.useState(0);
        const ref = React.useRef<any>(null);
        React.useLayoutEffect(() => {
          if (clicks !== 0) return;
          main.fireEvent.click(ref.current);
          setEffects(1);
        }, [clicks]);
        return (
          <button ref={ref} onClick={() => setClicks((n) => n + 1)}>
            {clicks}-{effects}
          </button>
        );
      }
      try {
        main.render(<ClicksItself />);
        expect(main.screen.getByRole("button")).toHaveTextContent("1-1");
        expect(error).not.toHaveBeenCalled();
      } finally {
        error.mockRestore();
      }
    });

    test("the event wrapper returns what the callback returned (dispatchEvent's result)", () => {
      main.render(<button onClick={(event) => event.preventDefault()}>prevents</button>);
      const button = main.screen.getByRole("button");
      expect(
        main
          .getConfig()
          .eventWrapper(() => button.dispatchEvent(new MouseEvent("click", { bubbles: true, cancelable: true }))),
      ).toBe(false);
      expect(main.getConfig().eventWrapper(() => "value")).toBe("value");
    });
  });
});

describe("renderHook", () => {
  test("legacyRoot throws before rendering", () => {
    expect(() => main.renderHook(() => 1, { legacyRoot: true })).toThrow(/`legacyRoot: true` is not supported/);
    expect(document.body.innerHTML).toBe("");
  });

  test("unmount runs effect cleanups", () => {
    const cleanup = vi.fn();
    const { unmount } = main.renderHook(() => React.useEffect(() => cleanup, []));
    unmount();
    expect(cleanup).toHaveBeenCalledTimes(1);
  });
});

// The environment gives React's per-object accessors one function pair (@ctrl/dom's
// window/shared-accessors.ts); React itself must not be able to tell.
describe("React's development build on shared accessors", () => {
  test("cloneElement preserves the key without warning, and reading props.key logs React's warning once", () => {
    const error = vi.spyOn(console, "error").mockImplementation(() => {});
    try {
      const Row = (props: { label: string }) => <li>{props.label}</li>;
      const first = <Row key="a" label="one" />;
      const second = <Row key="b" label="two" />;
      expect([first.key, second.key]).toEqual(["a", "b"]);
      expect(Object.keys(second.props)).toEqual(["label"]);
      // Passing the props as config lets React inspect the actual warning getter.
      expect(React.cloneElement(second, second.props).key).toBe("b");
      expect(error).not.toHaveBeenCalled();
      expect((second.props as { key?: unknown }).key).toBeUndefined();
      expect((first.props as { key?: unknown }).key).toBeUndefined();
      const keyWarnings = error.mock.calls.filter(([format]) => String(format).includes("`key` is not a prop"));
      expect(keyWarnings).toHaveLength(1);
      expect(keyWarnings[0][1]).toBe("Row");
    } finally {
      error.mockRestore();
    }
  });

  test("controlled inputs: React sees a user's change through its value tracker and restores the controlled value", () => {
    const changes: string[] = [];
    function Fields() {
      const [text, setText] = React.useState("a");
      return (
        <>
          {["first", "second"].map((name) => (
            <input
              key={name}
              aria-label={name}
              value={name === "first" ? text : "fixed"}
              onChange={(event) => {
                changes.push(`${name}:${event.target.value}`);
                if (name === "first") setText(event.target.value);
              }}
            />
          ))}
          <input type="checkbox" aria-label="box" checked={false} onChange={() => changes.push("box")} />
        </>
      );
    }
    main.render(<Fields />);
    const first = main.screen.getByLabelText<any>("first");
    const second = main.screen.getByLabelText<any>("second");
    const box = main.screen.getByLabelText<any>("box");
    main.fireEvent.change(first, { target: { value: "ab" } });
    main.fireEvent.change(second, { target: { value: "changed" } });
    main.fireEvent.click(box);
    expect(changes).toEqual(["first:ab", "second:changed", "box"]);
    // Controlled: state that did not change puts the DOM back.
    expect([first.value, second.value, box.checked]).toEqual(["ab", "fixed", false]);
    // Setting the value React already tracks is not a change.
    main.fireEvent.change(first, { target: { value: "ab" } });
    expect(changes).toHaveLength(3);
  });
});
