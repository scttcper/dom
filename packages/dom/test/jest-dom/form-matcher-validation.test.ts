/**
 * Jest DOM matcher contracts for value checks and fieldset form controls.
 * https://github.com/testing-library/jest-dom/blob/v7.0.1/README.md#tohavevalue
 * https://github.com/testing-library/jest-dom/blob/v7.0.1/README.md#tohaveformvalues
 */
import type { Document } from '@ctrl/dom';
import { describe, expect, test } from 'vitest';

declare const document: Document;

describe('toHaveValue — https://github.com/testing-library/jest-dom/blob/v7.0.1/README.md#tohavevalue', () => {
  test.each(['checkbox', 'radio'])('throws the unsupported-input error for a checked %s', (type) => {
    const input = document.createElement('input');
    input.setAttribute('type', type);
    input.setAttribute('value', 'val');
    input.setAttribute('checked', '');

    expect(() => expect(input).toHaveValue('')).toThrow(
      'input with type=checkbox or type=radio cannot be used with .toHaveValue().',
    );
  });
});

describe('toHaveFormValues — https://github.com/testing-library/jest-dom/blob/v7.0.1/README.md#tohaveformvalues', () => {
  test('matches named control values when given a fieldset', () => {
    const fieldset = document.createElement('fieldset');
    fieldset.innerHTML = '<input name="title" value="one"><input name="description" value="two">';

    expect(fieldset).toHaveFormValues({ title: 'one', description: 'two' });
  });
});
