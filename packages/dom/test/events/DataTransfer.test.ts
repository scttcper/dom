/**
 * DataTransfer, DataTransferItemList, DataTransferItem.
 *
 * Spec: HTML §6.11.3 "The DataTransfer interface" and following
 *   https://html.spec.whatwg.org/#the-datatransfer-interface
 *   https://html.spec.whatwg.org/#the-datatransferitemlist-interface
 *   https://html.spec.whatwg.org/#the-datatransferitem-interface
 *
 * Written from the spec (WPT html/editing/dnd needs real drag operations), plus the usage
 * patterns of @testing-library/user-event (setData/getData, items.add(file), files, types).
 */
import { describe, expect, test, vi } from "vitest";
import { createWindow, DataTransfer, DataTransferItem, DataTransferItemList } from "@ctrl/dom";

describe("DataTransfer — https://html.spec.whatwg.org/#the-datatransfer-interface", () => {
  test("constructor: empty store, dropEffect none, effectAllowed uninitialized", () => {
    const dt = new DataTransfer();
    expect(dt.dropEffect).toBe("none");
    expect(dt.effectAllowed).toBe("uninitialized");
    expect(dt.types).toEqual([]);
    expect(dt.items.length).toBe(0);
    expect(dt.files.length).toBe(0);
  });

  test("dropEffect / effectAllowed only accept their keyword values", () => {
    const dt = new DataTransfer();
    dt.dropEffect = "copy";
    expect(dt.dropEffect).toBe("copy");
    dt.dropEffect = "bogus";
    expect(dt.dropEffect).toBe("copy");
    dt.effectAllowed = "copyMove";
    expect(dt.effectAllowed).toBe("copyMove");
    dt.effectAllowed = "nope";
    expect(dt.effectAllowed).toBe("copyMove");
  });

  test("setData/getData: format is lowercased; text → text/plain; url → first URL of text/uri-list", () => {
    const dt = new DataTransfer();
    dt.setData("Text", "hello");
    expect(dt.getData("text/plain")).toBe("hello");
    expect(dt.getData("TEXT")).toBe("hello");
    dt.setData("text/uri-list", "# comment\nhttp://a.example/\nhttp://b.example/");
    expect(dt.getData("URL")).toBe("http://a.example/");
    expect(dt.getData("text/uri-list")).toContain("# comment");
    expect(dt.getData("application/x-missing")).toBe("");
  });

  test("setData replaces an existing item of the same type (moved to the end)", () => {
    const dt = new DataTransfer();
    dt.setData("text/plain", "a");
    dt.setData("text/html", "<b>");
    dt.setData("text/plain", "b");
    expect(dt.types).toEqual(["text/html", "text/plain"]);
    expect(dt.getData("text/plain")).toBe("b");
  });

  test("clearData(format) removes that string item; clearData() removes all string items", () => {
    const dt = new DataTransfer();
    dt.setData("text/plain", "a");
    dt.setData("text/html", "b");
    const file = new File(["x"], "x.txt", { type: "text/plain" });
    dt.items.add(file);
    dt.clearData("text/plain");
    expect(dt.types).toEqual(["text/html", "Files"]);
    dt.clearData();
    expect(dt.types).toEqual(["Files"]);
    expect(dt.files[0]).toBe(file);
  });

  test("types is a frozen array with string types first and 'Files' last", () => {
    const dt = new DataTransfer();
    dt.items.add(new File(["x"], "a.png", { type: "image/png" }));
    dt.setData("text/plain", "t");
    expect(dt.types).toEqual(["text/plain", "Files"]);
    expect(Object.isFrozen(dt.types)).toBe(true);
    expect(dt.types).toBe(dt.types);
  });

  test("files lists file items; it can be overridden with defineProperty (user-event pattern)", () => {
    const dt = new DataTransfer();
    const a = new File(["a"], "a.txt");
    const b = new File(["b"], "b.txt");
    dt.items.add(a);
    dt.items.add(b);
    expect(dt.files.length).toBe(2);
    expect([...dt.files]).toEqual([a, b]);
    expect(dt.files.item(1)).toBe(b);
    Object.defineProperty(dt, "files", { get: () => ["override"] });
    expect(dt.files).toEqual(["override"]);
  });

  test("setDragImage(Element, long, long) converts its arguments and renders nothing (https://html.spec.whatwg.org/#dom-datatransfer-setdragimage)", () => {
    const dt = new DataTransfer();
    const image = createWindow().document.createElement("img");
    expect(dt.setDragImage(image, 0, 0)).toBeUndefined();
    expect(() => dt.setDragImage({} as never, 0, 0)).toThrow(
      new TypeError("Failed to execute 'setDragImage' on 'DataTransfer': parameter 1 is not of type 'Element'."),
    );
    expect(() => dt.setDragImage(null as never, 0, 0)).toThrow(TypeError);
    expect(() => (dt.setDragImage as (image: unknown) => void)(image)).toThrow(
      new TypeError("Failed to execute 'setDragImage' on 'DataTransfer': 3 arguments required, but only 1 present."),
    );
  });
});

describe("DataTransferItemList — https://html.spec.whatwg.org/#the-datatransferitemlist-interface", () => {
  test("add(string, type) lowercases the type but does not map text/url; duplicates throw NotSupportedError", () => {
    const dt = new DataTransfer();
    const item = dt.items.add("hi", "Text")!;
    expect(item.kind).toBe("string");
    expect(item.type).toBe("text");
    expect(() => dt.items.add("again", "TEXT")).toThrow(expect.objectContaining({ name: "NotSupportedError" }));
  });

  test("add(file) creates a file item; indexed access, remove and clear", () => {
    const dt = new DataTransfer();
    const file = new File(["x"], "x.PNG", { type: "image/PNG" });
    const item = dt.items.add(file)!;
    dt.items.add("s", "text/plain");
    expect(item.kind).toBe("file");
    expect(item.type).toBe("image/png");
    expect(item.getAsFile()).toBe(file);
    expect(dt.items[0]).toBe(item);
    expect(dt.items.length).toBe(2);
    dt.items.remove(0);
    expect(dt.items.length).toBe(1);
    expect(dt.items[0].kind).toBe("string");
    expect(dt.items[1]).toBeUndefined();
    expect(item.kind).toBe("");
    dt.items.clear();
    expect(dt.items.length).toBe(0);
    expect(dt.items[0]).toBeUndefined();
  });

  test("add with a non-File single argument throws TypeError", () => {
    expect(() => new DataTransfer().items.add({} as never)).toThrow(TypeError);
  });

  test("indexed items follow replacements and removals among files", () => {
    const transfer = new DataTransfer();
    const { items } = transfer;
    const a = items.add(new File([], "a"))!;
    transfer.setData("text/plain", "first");
    const b = items.add(new File([], "b"))!;
    transfer.setData("text/html", "second");
    transfer.setData("text/plain", "replacement");
    expect([items[0], items[1], items[2].type, items[3].type]).toEqual([a, b, "text/html", "text/plain"]);
    transfer.clearData();
    expect([items.length, items[0], items[1], items[2], items[3]]).toEqual([2, a, b, undefined, undefined]);
  });

  test("items and lists have no public constructors", () => {
    expect(() => new (DataTransferItemList as unknown as new () => object)()).toThrow(TypeError);
    expect(() => new (DataTransferItem as unknown as new () => object)()).toThrow(TypeError);
  });
});

describe("DataTransferItem — https://html.spec.whatwg.org/#the-datatransferitem-interface", () => {
  test.each([
    ["replace", (transfer: DataTransfer) => transfer.setData("text/plain", "replacement")],
    ["clear", (transfer: DataTransfer) => transfer.clearData("text/plain")],
  ] as const)("%s disables a string item while its queued callback keeps the original data", async (_name, mutate) => {
    const transfer = new DataTransfer();
    const item = transfer.items.add("original", "text/plain")!;
    const pending = new Promise<string>((resolve) => item.getAsString(resolve));
    mutate(transfer);
    expect(item.kind).toBe("");
    expect(item.type).toBe("");
    expect(await pending).toBe("original");
  });

  test("getAsString calls back asynchronously with the data (string items only)", async () => {
    const dt = new DataTransfer();
    dt.setData("text/plain", "payload");
    const item = dt.items[0];
    let sync = true;
    const pending = new Promise<{ value: string; sync: boolean }>((resolve) => {
      item.getAsString((value) => resolve({ value, sync }));
    });
    sync = false;
    expect(await pending).toEqual({ value: "payload", sync: false });
    expect(item.getAsFile()).toBeNull();

    vi.useFakeTimers({ toFake: ["setImmediate", "setTimeout"] });
    try {
      const callback = vi.fn();
      const fileItem = dt.items.add(new File([""], "f"))!;
      fileItem.getAsString(callback);
      await vi.runAllTimersAsync();
      expect(callback).not.toHaveBeenCalled();
    } finally {
      vi.useRealTimers();
    }
  });
});
