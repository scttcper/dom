/**
 * A control inside a disabled fieldset, however the fieldset came to be disabled.
 *
 * inDisabledFieldset (src/html/forms/form-associated.ts) skips its ancestor walk until the
 * document has seen a fieldset with a `disabled` attribute (Document[$disabledFieldsetSeen]). The
 * flag is set where attributes are written, where nodes change document and where they are cloned,
 * so every way of producing such a fieldset has to reach one of those places: a way that does not
 * leaves `:disabled` false for every control in the document. Each scenario runs on jsdom too.
 *
 * Specs:
 *   HTML §4.10.19.2 Enabling and disabling form controls — https://html.spec.whatwg.org/#concept-fe-disabled
 *   HTML §4.10.15 The fieldset element, disabled fieldset — https://html.spec.whatwg.org/#concept-fieldset-disabled
 *   HTML §4.16.3 :disabled — https://html.spec.whatwg.org/#selector-disabled
 */
import { describe } from 'vitest';
import { differential, type AnyWindow } from '../../../../../tests/compat/src/harness.ts';

const FIELDSET = '<fieldset disabled><input></fieldset>';

/** Each way returns the control that ends up inside a disabled fieldset. */
const WAYS: Record<string, (document: AnyWindow, window: AnyWindow) => AnyWindow> = {
  innerHTML: (document) => {
    document.body.innerHTML = FIELDSET;
    return document.querySelector('input');
  },
  insertAdjacentHTML: (document) => {
    document.body.insertAdjacentHTML('beforeend', FIELDSET);
    return document.querySelector('input');
  },
  outerHTML: (document) => {
    document.body.innerHTML = '<div></div>';
    document.body.firstChild.outerHTML = FIELDSET;
    return document.querySelector('input');
  },
  setAttribute: (document) => {
    document.body.innerHTML = '<fieldset><input></fieldset>';
    document.querySelector('fieldset').setAttribute('disabled', '');
    return document.querySelector('input');
  },
  toggleAttribute: (document) => {
    document.body.innerHTML = '<fieldset><input></fieldset>';
    document.querySelector('fieldset').toggleAttribute('disabled');
    return document.querySelector('input');
  },
  'the disabled IDL attribute': (document) => {
    document.body.innerHTML = '<fieldset><input></fieldset>';
    document.querySelector('fieldset').disabled = true;
    return document.querySelector('input');
  },
  setAttributeNode: (document) => {
    document.body.innerHTML = '<fieldset><input></fieldset>';
    document.querySelector('fieldset').setAttributeNode(document.createAttribute('disabled'));
    return document.querySelector('input');
  },
  'attributes.setNamedItem': (document) => {
    document.body.innerHTML = '<fieldset class=x><input></fieldset>';
    document.querySelector('fieldset').attributes.setNamedItem(document.createAttribute('disabled'));
    return document.querySelector('input');
  },
  'a fieldset built detached and never inserted': (document) => {
    const fieldset = document.createElement('fieldset');
    fieldset.setAttribute('disabled', '');
    return fieldset.appendChild(document.createElement('input'));
  },
  'a fieldset built detached, then inserted': (document) => {
    const fieldset = document.createElement('fieldset');
    fieldset.disabled = true;
    const input = fieldset.appendChild(document.createElement('input'));
    document.body.append(fieldset);
    return input;
  },
  'cloneNode(true) of a disabled fieldset': (document) => {
    document.body.innerHTML = FIELDSET;
    return document.body.firstChild.cloneNode(true).firstChild;
  },
  'a clone of template contents': (document) => {
    document.body.innerHTML = `<template>${FIELDSET}</template>`;
    document.body.append(document.body.firstChild.content.cloneNode(true));
    return document.querySelector('input');
  },
  'importNode from another document': (document) => {
    const other = document.implementation.createHTMLDocument('');
    other.body.innerHTML = FIELDSET;
    return document.body.appendChild(document.importNode(other.body.firstChild, true)).firstChild;
  },
  'adoption from another document': (document) => {
    const other = document.implementation.createHTMLDocument('');
    other.body.innerHTML = FIELDSET;
    return document.body.appendChild(other.body.firstChild).firstChild;
  },
  DOMParser: (_document, window) =>
    new window.DOMParser().parseFromString(FIELDSET, 'text/html').querySelector('input'),
  'an XML document': (document) => {
    const XHTML = 'http://www.w3.org/1999/xhtml';
    const xml = document.implementation.createDocument(XHTML, 'html', null);
    const fieldset = xml.documentElement.appendChild(xml.createElementNS(XHTML, 'fieldset'));
    fieldset.setAttribute('disabled', '');
    return fieldset.appendChild(xml.createElementNS(XHTML, 'input'));
  },
};

describe('disabled fieldset — https://html.spec.whatwg.org/#concept-fieldset-disabled', () => {
  for (const [way, build] of Object.entries(WAYS)) {
    differential(`a control is disabled by a fieldset disabled through ${way}`, (w) => {
      const input = build(w.document, w);
      return { matchesDisabled: input.matches(':disabled'), willValidate: input.willValidate };
    });
  }

  differential('removing the attribute enables the control again, and so does moving it into the first legend', (w) => {
    w.document.body.innerHTML = '<fieldset disabled><legend></legend><input></fieldset>';
    const input = w.document.querySelector('input');
    const disabled = input.matches(':disabled');
    w.document.querySelector('legend').append(input);
    const inLegend = input.matches(':disabled');
    w.document.querySelector('fieldset').append(input);
    w.document.querySelector('fieldset').removeAttribute('disabled');
    return { disabled, inLegend, afterRemoval: input.matches(':disabled') };
  });
});
