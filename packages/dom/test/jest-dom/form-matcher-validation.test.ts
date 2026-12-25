/**
 * Jest DOM matcher contracts for value checks and fieldset form controls.
 * https://github.com/testing-library/jest-dom/blob/v7.0.1/README.md#tohavevalue
 * https://github.com/testing-library/jest-dom/blob/v7.0.1/README.md#tohaveformvalues
 */
import type { Document } from "@ctrl/dom";
import { describe, expect, test } from "vitest";

declare const document: Document;

describe("toHaveValue — https://github.com/testing-library/jest-dom/blob/v7.0.1/README.md#tohavevalue", () => {
  test.each(["checkbox", "radio"])("throws the unsupported-input error for a checked %s", (type) => {
    const input = document.createElement("input");
    input.setAttribute("type", type);
    input.setAttribute("value", "val");
    input.setAttribute("checked", "");

    expect(() => expect(input).toHaveValue("")).toThrow(
      "input with type=checkbox or type=radio cannot be used with .toHaveValue().",
    );
  });
});

describe("toHaveFormValues — https://github.com/testing-library/jest-dom/blob/v7.0.1/README.md#tohaveformvalues", () => {
  test("matches named control values when given a fieldset", () => {
    const fieldset = document.createElement("fieldset");
    fieldset.innerHTML = '<input name="title" value="one"><input name="description" value="two">';

    expect(fieldset).toHaveFormValues({ title: "one", description: "two" });
  });

  test.each([
    { order: "a, a[], a", names: ["a", "a[]", "a"], values: ["0", "2"] },
    { order: "a[], a, a[]", names: ["a[]", "a", "a[]"], values: ["0", "2"] },
    { order: "a, a, a[]", names: ["a", "a", "a[]"], values: "2" },
    { order: "a[], a[], a", names: ["a[]", "a[]", "a"], values: "2" },
  ])("the last control decides between a and a[]: $order", ({ names, values }) => {
    const form = document.createElement("form");
    form.innerHTML = names.map((name, i) => `<input name="${name}" value="${i}">`).join("");

    expect(form).toHaveFormValues({ a: values });
  });

  test("a failure lists the received groups under their names", () => {
    const form = document.createElement("form");
    form.innerHTML =
      '<input type="checkbox" name="b[]" value="1" checked><input type="radio" name="a" value="x" checked>' +
      '<input type="checkbox" name="b[]" value="2" checked><input type="radio" name="a" value="y"><input value="no name">';

    expect(() => expect(form).toHaveFormValues({ a: "y", b: ["1"], c: "missing" })).toThrowErrorMatchingInlineSnapshot(`
      [Error: expect(element).toHaveFormValues()

      Expected the element to have form values

      - Expected
      + Received

        {
      -   "a": "y",
      +   "a": "x",
          "b": [
            "1",
      +     "2",
          ],
      -   "c": "missing",
        }]
    `);
  });
});
