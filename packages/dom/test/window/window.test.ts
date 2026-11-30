/**
 * Window members that are not location/history/storage/timers/matchMedia, and the
 * window-dependent Document members.
 *
 * Spec:
 *   HTML Standard §7.2 "The Window object" — https://html.spec.whatwg.org/#the-window-object
 *   HTML Standard §8.9.1 "The Navigator object" — https://html.spec.whatwg.org/#the-navigator-object
 *   Clipboard API — https://w3c.github.io/clipboard-apis/#async-clipboard-api
 *   CSSOM View — https://drafts.csswg.org/cssom-view/#extensions-to-the-window-interface,
 *     https://drafts.csswg.org/cssom-view/#the-screen-interface
 *   HTML Standard §3.1.3 "Resource metadata management" — https://html.spec.whatwg.org/#dom-document-cookie,
 *     https://html.spec.whatwg.org/#dom-document-readystate, #dom-document-visibilitystate
 *   File API — https://w3c.github.io/FileAPI/#APIASynch, https://w3c.github.io/FileAPI/#filelist-section
 *   Resize Observer — https://drafts.csswg.org/resize-observer/#resize-observer-interface
 *   Intersection Observer — https://w3c.github.io/IntersectionObserver/#intersection-observer-interface
 *   Geometry Interfaces — https://drafts.fxtf.org/geometry/
 *   DOM Parsing — https://w3c.github.io/DOM-Parsing/#the-xmlserializer-interface
 */
import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import {
  createWindow,
  installGlobals,
  Document,
  DOMParser,
  XMLSerializer,
  DOMMatrix,
  DOMPoint,
  DOMRect,
  DOMRectReadOnly,
  FileList,
  FileReader,
  IntersectionObserver,
  IntersectionObserverEntry,
  ResizeObserver,
  type Window,
  type WindowOptions,
} from "@ctrl/dom";
import { createFileList } from "@ctrl/dom/internal";

let window: Window;
const windows: Window[] = [];

function createTestWindow(options?: WindowOptions): Window {
  const win = createWindow(options);
  windows.push(win);
  return win;
}

beforeEach(() => {
  window = createTestWindow({ url: "http://localhost:3000/app/page" });
});

afterEach(() => {
  for (const win of windows) win.close();
  windows.length = 0;
  vi.useRealTimers();
});

describe("Window attributes — https://html.spec.whatwg.org/#the-window-object", () => {
  test("self references and frame tree on a top-level window", () => {
    expect(window.window).toBe(window);
    expect(window.self).toBe(window);
    expect(window.frames).toBe(window);
    expect(window.parent).toBe(window);
    expect(window.top).toBe(window);
    expect(window.length).toBe(0);
    expect(window.frameElement).toBeNull();
    expect(window.opener).toBeNull();
    expect(window.closed).toBe(false);
  });

  test("origin and isSecureContext (https://w3c.github.io/webappsec-secure-contexts/#is-origin-trustworthy)", () => {
    expect(window.origin).toBe("http://localhost:3000");
    expect(window.isSecureContext).toBe(true);
    expect(createTestWindow({ url: "http://example.com/" }).isSecureContext).toBe(false);
    expect(createTestWindow({ url: "https://example.com/" }).isSecureContext).toBe(true);
    expect(window.crossOriginIsolated).toBe(false);
  });

  test("viewport defaults to 1024x768 and is configurable", () => {
    expect([window.innerWidth, window.innerHeight, window.outerWidth, window.outerHeight]).toEqual([
      1024, 768, 1024, 768,
    ]);
    const w = createTestWindow({ width: 375, height: 812, devicePixelRatio: 3 });
    expect([w.innerWidth, w.innerHeight, w.devicePixelRatio]).toEqual([375, 812, 3]);
    expect(w.screen.width).toBe(375);
  });

  test("scroll/scrollTo/scrollBy record the scroll position (https://drafts.csswg.org/cssom-view/#dom-window-scroll)", () => {
    window.scrollTo(10, 20);
    expect([window.scrollX, window.scrollY, window.pageXOffset, window.pageYOffset]).toEqual([10, 20, 10, 20]);
    window.scrollBy({ top: 5 });
    expect(window.scrollY).toBe(25);
    window.scroll({ left: -5, behavior: "smooth" });
    expect(window.scrollX).toBe(0);
    window.scrollBy(1, 1);
    expect([window.scrollX, window.scrollY]).toEqual([1, 26]);
  });

  test("user prompts are inert (https://html.spec.whatwg.org/#user-prompts)", () => {
    expect(window.alert("x")).toBeUndefined();
    expect(window.confirm("x")).toBe(false);
    expect(window.prompt("x")).toBeNull();
    expect(window.open("/x")).toBeNull();
  });

  test("close() marks the window closed", () => {
    window.close();
    expect(window.closed).toBe(true);
  });

  test("screen and BarProp; no screen.orientation (jsdom/happy-dom parity, docs/deviations.md)", () => {
    expect(window.screen.colorDepth).toBe(24);
    expect("orientation" in window.screen).toBe(false);
    expect((window as unknown as { toolbar: { visible: boolean } }).toolbar.visible).toBe(true);
  });

  test("visualViewport is absent by default (jsdom parity) and opt-in (https://drafts.csswg.org/cssom-view/#the-visualviewport-interface)", () => {
    expect("visualViewport" in window).toBe(false);
    expect(window.visualViewport).toBeUndefined();
    const w = createTestWindow({ visualViewport: true });
    expect(w.visualViewport!.width).toBe(1024);
    expect(w.visualViewport!.scale).toBe(1);
    expect(w.visualViewport).toBe(w.visualViewport);
    const target: Record<string, unknown> = {};
    const uninstall = installGlobals(w, target);
    try {
      expect(target.visualViewport).toBe(w.visualViewport);
    } finally {
      uninstall();
    }
    const plain: Record<string, unknown> = {};
    const uninstallDefault = installGlobals(window, plain);
    try {
      expect("visualViewport" in plain).toBe(false);
    } finally {
      uninstallDefault();
    }
  });

  test("cssComputedColors selects the computed color serialization (docs/deviations.md)", () => {
    const read = (w: Window) => {
      const el = w.document.body!.appendChild(w.document.createElement("p"));
      el.setAttribute("style", "color: red");
      return w.getComputedStyle(el).color;
    };
    expect(read(createTestWindow({ cssComputedColors: "rgb" }))).toBe("rgb(255, 0, 0)");
    expect(read(createTestWindow())).toBe("red");
  });

  test("getComputedStyle validates its argument", () => {
    expect(() => window.getComputedStyle({} as never)).toThrow(TypeError);
    const el = window.document.createElement("div");
    expect(window.getComputedStyle(el)).toBeTruthy();
  });

  test("Object.prototype.toString", () => {
    expect(Object.prototype.toString.call(window)).toBe("[object Window]");
    expect(Object.prototype.toString.call(window.location)).toBe("[object Location]");
    expect(Object.prototype.toString.call(window.navigator)).toBe("[object Navigator]");
  });

  // https://fetch.spec.whatwg.org/#fetch-method is exposed on Window in browsers, but jsdom has no
  // fetch/Request/Response (it does have Headers), and fetch mocks pick their implementation by
  // feature detection (docs/deviations.md). installGlobals leaves a host global's own fetch alone.
  test("fetch, Request and Response are absent like on jsdom; Headers and FormData exist", () => {
    const w = window as unknown as Record<string, unknown>;
    expect([typeof w.fetch, typeof w.Request, typeof w.Response]).toEqual(["undefined", "undefined", "undefined"]);
    expect(w.Headers).toBe(Headers);
    expect(typeof w.FormData).toBe("function");
  });
});

describe("Navigator — https://html.spec.whatwg.org/#the-navigator-object", () => {
  test("identity, language and capability attributes", () => {
    const n = window.navigator;
    expect(n.userAgent).toMatch(/^Mozilla\/5\.0 /);
    expect(n.appName).toBe("Netscape");
    expect(n.language).toBe("en-US");
    expect(n.languages).toEqual(["en-US", "en"]);
    expect(n.onLine).toBe(true);
    expect(n.cookieEnabled).toBe(true);
    expect(n.hardwareConcurrency).toBeGreaterThan(0);
    expect(n.maxTouchPoints).toBe(0);
    expect(n.webdriver).toBe(false);
    expect(window.navigator).toBe(n);
  });

  test("userAgent and languages are configurable", () => {
    const w = createTestWindow({ userAgent: "UA/1", languages: ["de-DE"] });
    expect(w.navigator.userAgent).toBe("UA/1");
    expect(w.navigator.language).toBe("de-DE");
  });

  // https://html.spec.whatwg.org/#dom-navigator-platform is implementation-defined; jsdom always
  // returns "" (lib/jsdom/living/navigator/NavigatorID-impl.js). Host-independent defaults keep
  // React Aria's isMac() (/^Mac/i.test(navigator.platform)) false on every machine.
  test('platform defaults to "" and userAgent to a fixed string, whatever the host OS (jsdom parity)', () => {
    expect(window.navigator.platform).toBe("");
    expect(window.navigator.userAgent).toBe(
      "Mozilla/5.0 (linux) AppleWebKit/537.36 (KHTML, like Gecko) ctrl-dom/0.0.0",
    );
    expect(window.navigator.appVersion).toBe("5.0 (linux) AppleWebKit/537.36 (KHTML, like Gecko) ctrl-dom/0.0.0");
  });

  test("createWindow({ platform }) overrides navigator.platform", () => {
    const w = createTestWindow({ platform: "MacIntel" });
    expect(w.navigator.platform).toBe("MacIntel");
  });

  // Deliberate deviation (docs/deviations.md): the attribute is readonly
  // (https://w3c.github.io/clipboard-apis/#navigator-interface), but jsdom has no
  // navigator.clipboard, so `Object.assign(navigator, { clipboard })` defines a property there.
  describe("navigator.clipboard is [Replaceable]-style — https://webidl.spec.whatwg.org/#Replaceable", () => {
    test("assignment in strict mode shadows it with an own data property", () => {
      "use strict";
      const stub = { writeText: vi.fn() };
      Object.assign(window.navigator, { clipboard: stub });
      expect(window.navigator.clipboard).toBe(stub);
      expect(Object.getOwnPropertyDescriptor(window.navigator, "clipboard")).toEqual({
        value: stub,
        writable: true,
        enumerable: true,
        configurable: true,
      });
      const second = { writeText: vi.fn() };
      (window.navigator as unknown as { clipboard: unknown }).clipboard = second;
      expect(window.navigator.clipboard).toBe(second);
    });

    test("deleting the own property brings back the real clipboard", async () => {
      const real = window.navigator.clipboard;
      Object.assign(window.navigator, { clipboard: {} });
      delete (window.navigator as unknown as { clipboard?: unknown }).clipboard;
      expect(window.navigator.clipboard).toBe(real);
      await real.writeText("x");
      expect(await window.navigator.clipboard.readText()).toBe("x");
    });

    test("user-event's defineProperty stub and vi.spyOn on the clipboard keep working", async () => {
      const stub = { readText: async () => "stub" };
      Object.defineProperty(window.navigator, "clipboard", { get: () => stub, configurable: true });
      expect(window.navigator.clipboard).toBe(stub);
      delete (window.navigator as unknown as { clipboard?: unknown }).clipboard;
      const spy = vi.spyOn(window.navigator.clipboard, "writeText");
      await window.navigator.clipboard.writeText("y");
      expect(spy).toHaveBeenCalledWith("y");
      spy.mockRestore();
      const getter = vi.spyOn(window.navigator, "clipboard", "get").mockReturnValue(stub as never);
      expect(window.navigator.clipboard).toBe(stub);
      getter.mockRestore();
    });
  });

  test("clipboard is an in-memory async clipboard (https://w3c.github.io/clipboard-apis/#clipboard-interface)", async () => {
    const clipboard = window.navigator.clipboard;
    expect(await clipboard.readText()).toBe("");
    await clipboard.writeText("hello");
    expect(await clipboard.readText()).toBe("hello");
    const items = await clipboard.read();
    expect(items[0].types).toEqual(["text/plain"]);
    expect(await (await items[0].getType("text/plain")).text()).toBe("hello");
    const ClipboardItem = (window as unknown as { ClipboardItem: new (i: Record<string, string>) => never })
      .ClipboardItem;
    await clipboard.write([new ClipboardItem({ "text/html": "<b>x</b>" })]);
    expect(await clipboard.readText()).toBe("");
  });
});

describe("document.cookie — https://html.spec.whatwg.org/#dom-document-cookie", () => {
  test("sets and reads cookies; reassigning a name updates it", () => {
    const doc = window.document as unknown as { cookie: string };
    expect(doc.cookie).toBe("");
    doc.cookie = "a=1";
    doc.cookie = "b=2; SameSite=Lax";
    doc.cookie = "a=3";
    expect(doc.cookie).toBe("a=3; b=2");
  });

  test("max-age=0 and past expires delete; HttpOnly cookies are rejected", () => {
    const doc = window.document as unknown as { cookie: string };
    doc.cookie = "a=1";
    doc.cookie = "b=2";
    doc.cookie = "a=; max-age=0";
    doc.cookie = "b=; expires=Thu, 01 Jan 1970 00:00:00 GMT";
    doc.cookie = "c=3; HttpOnly";
    expect(doc.cookie).toBe("");
  });

  test("expired cookies disappear (fake Date)", () => {
    vi.useFakeTimers();
    const doc = window.document as unknown as { cookie: string };
    doc.cookie = "s=1; max-age=10";
    expect(doc.cookie).toBe("s=1");
    vi.advanceTimersByTime(11_000);
    expect(doc.cookie).toBe("");
  });

  test("path attribute limits visibility (https://httpwg.org/specs/rfc6265.html#cookie-path)", () => {
    const doc = window.document as unknown as { cookie: string };
    doc.cookie = "root=1; path=/";
    doc.cookie = "other=1; path=/other";
    doc.cookie = "app=1"; // default-path of /app/page is /app
    expect(doc.cookie).toBe("app=1; root=1");
  });

  test("documents without a browsing context are cookie-averse", () => {
    const doc = window.document.implementation.createHTMLDocument("") as unknown as { cookie: string };
    doc.cookie = "a=1";
    expect(doc.cookie).toBe("");
  });
});

describe("Document state — https://html.spec.whatwg.org/#the-document-object", () => {
  test("readyState, visibilityState, hidden, referrer", () => {
    const doc = window.document as unknown as Record<string, unknown>;
    expect(doc.readyState).toBe("complete");
    expect(doc.visibilityState).toBe("visible");
    expect(doc.hidden).toBe(false);
    expect(doc.referrer).toBe("");
    expect(
      (createTestWindow({ referrer: "http://ref/" }).document as unknown as Record<string, unknown>).referrer,
    ).toBe("http://ref/");
  });
});

describe("FileReader — https://w3c.github.io/FileAPI/#APIASynch", () => {
  function read(
    kind: "readAsText" | "readAsDataURL" | "readAsArrayBuffer" | "readAsBinaryString",
    blob: Blob,
    encoding?: string,
  ): Promise<{ reader: FileReader; events: string[] }> {
    return new Promise((resolve) => {
      const reader = new FileReader();
      const events: string[] = [];
      for (const type of ["loadstart", "progress", "load", "loadend"])
        reader.addEventListener(type, () => events.push(type));
      reader.addEventListener("loadend", () => resolve({ reader, events }));
      reader[kind](blob, encoding);
      expect(reader.readyState).toBe(FileReader.LOADING);
    });
  }

  test("readAsText fires loadstart/progress/load/loadend and sets result", async () => {
    const { reader, events } = await read("readAsText", new Blob(["héllo"]));
    expect(events).toEqual(["loadstart", "progress", "load", "loadend"]);
    expect(reader.result).toBe("héllo");
    expect(reader.readyState).toBe(FileReader.DONE);
  });

  test("readAsDataURL uses the blob type", async () => {
    const { reader } = await read("readAsDataURL", new Blob(["hi"], { type: "text/plain" }));
    expect(reader.result).toBe("data:text/plain;base64,aGk=");
  });

  test("readAsText uses the requested encoding and falls back to UTF-8 for unknown labels", async () => {
    expect((await read("readAsText", new Blob([Uint8Array.of(0x80)]), "windows-1252")).reader.result).toBe("€");
    expect((await read("readAsText", new Blob(["é"]), "unknown-encoding")).reader.result).toBe("é");
  });

  test("readAsArrayBuffer and readAsBinaryString", async () => {
    const buf = (await read("readAsArrayBuffer", new Blob([new Uint8Array([1, 2, 255])]))).reader.result as ArrayBuffer;
    expect([...new Uint8Array(buf)]).toEqual([1, 2, 255]);
    const allBytes = Uint8Array.from({ length: 256 }, (_, i) => i);
    const bin = (await read("readAsBinaryString", new Blob([allBytes]))).reader.result;
    expect(bin).toBe(String.fromCharCode(...allBytes));
  });

  test("onload fires once for a completed read and does not fire for an aborted read", async () => {
    const reader = new FileReader();
    const onload = vi.fn();
    (reader as unknown as { onload: unknown }).onload = onload;
    const done = new Promise<void>((resolve) => reader.addEventListener("loadend", () => resolve(), { once: true }));
    reader.readAsText(new Blob(["completed"]));
    await done;
    expect(onload).toHaveBeenCalledTimes(1);
    expect(reader.result).toBe("completed");

    const aborted = vi.fn();
    reader.addEventListener("abort", aborted);
    const blob = new Blob(["aborted"]);
    const bytes = blob.arrayBuffer();
    using readBytes = vi.spyOn(blob, "arrayBuffer").mockReturnValue(bytes);
    reader.readAsText(blob);
    reader.abort();
    await bytes;
    expect(readBytes).toHaveBeenCalledTimes(1);
    expect(aborted).toHaveBeenCalledTimes(1);
    expect(onload).toHaveBeenCalledTimes(1);
    expect(reader.result).toBeNull();
  });

  test("reading while busy throws InvalidStateError; non-Blob throws TypeError", () => {
    const reader = new FileReader();
    expect(() => reader.readAsText("nope" as never)).toThrow(TypeError);
    reader.readAsText(new Blob(["x"]));
    expect(() => reader.readAsText(new Blob(["y"]))).toThrow(expect.objectContaining({ name: "InvalidStateError" }));
  });

  test("a new read from an abort handler survives the old progress callback", async () => {
    const reader = new FileReader();
    const loads: unknown[] = [];
    reader.addEventListener("progress", () => reader.abort(), { once: true });
    reader.addEventListener("abort", () => reader.readAsText(new Blob(["replacement"])));
    reader.addEventListener("load", () => loads.push(reader.result));
    const done = new Promise<void>((resolve) => reader.addEventListener("loadend", () => resolve(), { once: true }));
    reader.readAsText(new Blob(["original"]));
    await done;
    expect(loads).toEqual(["replacement"]);
    expect(reader.result).toBe("replacement");
  });
});

describe("FileList — https://w3c.github.io/FileAPI/#filelist-section", () => {
  test("indexed access, item(), length, iteration; not constructible", () => {
    const a = new File(["a"], "a.txt");
    const b = new File(["b"], "b.txt");
    const list = createFileList([a, b]);
    expect(list).toBeInstanceOf(FileList);
    expect(list.length).toBe(2);
    expect(list[0]).toBe(a);
    expect(list.item(1)).toBe(b);
    expect(list.item(2)).toBeNull();
    expect([...list]).toEqual([a, b]);
    expect(() => new (FileList as unknown as new () => unknown)()).toThrow(TypeError);
  });
});

describe("observers — https://drafts.csswg.org/resize-observer/, https://w3c.github.io/IntersectionObserver/", () => {
  test("ResizeObserver never delivers a callback for a connected element with layout disabled", async () => {
    vi.useFakeTimers();
    const cb = vi.fn();
    const ro = new ResizeObserver(cb);
    const el = window.document.body!.appendChild(window.document.createElement("div"));
    try {
      ro.observe(el);
      await vi.runAllTimersAsync();
      expect(cb).not.toHaveBeenCalled();
      ro.unobserve(el);
    } finally {
      ro.disconnect();
    }
    expect(() => new ResizeObserver(undefined as never)).toThrow(TypeError);
  });

  test("IntersectionObserver normalizes options and validates thresholds", () => {
    const io = new IntersectionObserver(() => {}, { rootMargin: "10px 5%", threshold: [1, 0, 0.5] });
    expect(io.root).toBeNull();
    expect(io.rootMargin).toBe("10px 5% 10px 5%");
    expect(io.thresholds).toEqual([0, 0.5, 1]);
    expect(io.takeRecords()).toEqual([]);
    expect(() => new IntersectionObserver(() => {}, { threshold: 2 })).toThrow(RangeError);
  });

  test("IntersectionObserverEntry is exposed with IntersectionObserver and built from its init dictionary (https://w3c.github.io/IntersectionObserver/#intersection-observer-entry)", () => {
    // react-lazy-load-image-component checks the prototype before trusting the observer.
    expect(
      "IntersectionObserver" in window &&
        "isIntersecting" in
          (window as unknown as { IntersectionObserverEntry: { prototype: object } }).IntersectionObserverEntry
            .prototype,
    ).toBe(true);
    const target = window.document.body!;
    const entry = new IntersectionObserverEntry({
      time: 5,
      rootBounds: null,
      boundingClientRect: { width: 10, height: 4 },
      intersectionRect: {},
      isIntersecting: true,
      intersectionRatio: 0.5,
      target,
    });
    expect([entry.time, entry.isIntersecting, entry.intersectionRatio, entry.target]).toEqual([5, true, 0.5, target]);
    expect(entry.rootBounds).toBeNull();
    expect(entry.boundingClientRect).toBeInstanceOf(DOMRectReadOnly);
    expect(entry.boundingClientRect.height).toBe(4);
    expect(Object.prototype.toString.call(entry)).toBe("[object IntersectionObserverEntry]");
    // Every member of IntersectionObserverEntryInit is required.
    expect(() => new IntersectionObserverEntry({ time: 1 } as never)).toThrow(TypeError);
    expect(() => new IntersectionObserverEntry({ ...entryInit(target), target: {} } as never)).toThrow(TypeError);
  });
});

function entryInit(target: unknown) {
  return {
    time: 0,
    rootBounds: null,
    boundingClientRect: {},
    intersectionRect: {},
    isIntersecting: false,
    intersectionRatio: 0,
    target,
  };
}

describe("geometry — https://drafts.fxtf.org/geometry/", () => {
  test("DOMRect derived edges and toJSON", () => {
    const r = new DOMRect(10, 20, -5, 30);
    expect([r.left, r.right, r.top, r.bottom]).toEqual([5, 10, 20, 50]);
    r.width = 5;
    expect(r.right).toBe(15);
    expect(DOMRectReadOnly.fromRect({ width: 2 }).toJSON()).toMatchObject({ x: 0, width: 2, right: 2 });
  });

  test("DOMMatrix 2D operations", () => {
    const m = new DOMMatrix().translate(10, 20).scale(2);
    expect(m.toString()).toBe("matrix(2, 0, 0, 2, 10, 20)");
    const p = m.transformPoint(new DOMPoint(1, 1));
    expect([p.x, p.y]).toEqual([12, 22]);
    expect(m.inverse().multiply(m).isIdentity).toBe(true);
    expect(new DOMMatrix("matrix(1, 0, 0, 1, 5, 6)").e).toBe(5);
  });
});

describe("DOMParser / XMLSerializer — https://html.spec.whatwg.org/#dom-parsing-and-serialization", () => {
  test("text/html returns an HTML document without a browsing context", () => {
    const doc = new DOMParser().parseFromString("<p id=x>hi</p>", "text/html");
    expect(doc.getElementById("x")?.textContent).toBe("hi");
    expect(doc.contentType).toBe("text/html");
    expect(doc.defaultView).toBeNull();
  });

  test("XML types create a non-HTML document with that content type (https://html.spec.whatwg.org/#dom-domparser-parsefromstring step 2.2)", () => {
    const doc = new DOMParser().parseFromString('<root xmlns="urn:x"><Item a="1"/></root>', "application/xml");
    expect(doc.contentType).toBe("application/xml");
    expect(doc.documentElement?.localName).toBe("root");
    expect(doc.documentElement?.namespaceURI).toBe("urn:x");
    expect(doc.documentElement?.firstElementChild?.localName).toBe("Item");
    const svg = new DOMParser().parseFromString('<svg xmlns="http://www.w3.org/2000/svg"/>', "image/svg+xml");
    expect(svg.contentType).toBe("image/svg+xml");
  });

  test("unsupported types throw TypeError", () => {
    expect(() => new DOMParser().parseFromString("", "text/plain")).toThrow(TypeError);
  });

  test("XMLSerializer uses the XML serialization (https://w3c.github.io/DOM-Parsing/#dfn-xml-serialization)", () => {
    const el = window.document.createElement("br");
    expect(new XMLSerializer().serializeToString(el)).toBe('<br xmlns="http://www.w3.org/1999/xhtml" />');
  });

  test("Document.parseHTMLUnsafe parses a new document (https://html.spec.whatwg.org/#dom-parsehtmlunsafe)", () => {
    const parse = (Document as unknown as { parseHTMLUnsafe(html: string): Document }).parseHTMLUnsafe;
    const doc = parse("<title>t</title><p>x</p>");
    expect(doc.querySelector("title")?.textContent).toBe("t");
    expect(doc.body?.textContent).toBe("x");
  });

  test("DOMParser and XMLSerializer are window interfaces", () => {
    const w = window as unknown as Record<string, unknown>;
    expect(w.DOMParser).toBe(DOMParser);
    expect(w.XMLSerializer).toBe(XMLSerializer);
  });
});
