/**
 * XMLHttpRequest response algorithms with in-process data URL responses.
 *
 * XMLHttpRequest Standard — Final encoding: https://xhr.spec.whatwg.org/#final-encoding
 * XMLHttpRequest Standard — The response getter: https://xhr.spec.whatwg.org/#the-response-getter
 * XMLHttpRequest Standard — The responseText getter: https://xhr.spec.whatwg.org/#the-responsetext-getter
 */
import { describe } from 'vitest';
import { differentialAsync, type AnyWindow } from '../../src/harness.ts';

async function read(w: AnyWindow, url: string, override?: string) {
  const xhr = new w.XMLHttpRequest();
  const done = new Promise((resolve) => xhr.addEventListener('loadend', resolve, { once: true }));
  xhr.open('GET', url);
  if (override !== undefined) xhr.overrideMimeType(override);
  xhr.send();
  await done;
  return xhr.responseText;
}

describe('Final encoding — https://xhr.spec.whatwg.org/#final-encoding', () => {
  differentialAsync(
    'responseText uses the response charset, falls back to UTF-8, and honors an override charset',
    async (w) => {
      const url = 'data:text/plain;charset=windows-1251,caf%E9';
      return {
        declared: await read(w, url),
        default: await read(w, 'data:text/plain,caf%E9'),
        overridden: await read(w, url, 'text/plain;charset=windows-1252'),
      };
    },
  );

  differentialAsync("steps 3–4: an override MIME type without a charset keeps the response's charset", (w) =>
    read(w, 'data:text/plain;charset=windows-1251,caf%E9', 'application/octet-stream'),
  );
});

function getter(read: () => unknown): unknown {
  try {
    return read();
  } catch (error) {
    return { threw: (error as Error).name };
  }
}

describe('The response and responseText getters — https://xhr.spec.whatwg.org/#the-response-getter', () => {
  differentialAsync(
    'response and responseText at each ready state for the default, text and JSON response types',
    async (w) => {
      const states = ['UNSENT', 'OPENED', 'HEADERS_RECEIVED', 'LOADING', 'DONE'];
      const seen = [];
      for (const type of ['', 'text', 'json']) {
        const xhr = new w.XMLHttpRequest();
        xhr.responseType = type;
        const observations: { state: string; response: unknown; responseText: unknown }[] = [];
        const record = () =>
          observations.push({
            state: states[xhr.readyState],
            response: getter(() => xhr.response),
            responseText: getter(() => xhr.responseText),
          });
        xhr.addEventListener('readystatechange', record);
        const done = new Promise((resolve) => xhr.addEventListener('loadend', resolve, { once: true }));
        record();
        xhr.open('GET', 'data:application/json,%7B%22greeting%22%3A%22hello%22%7D');
        xhr.send();
        await done;
        seen.push({ type, observations });
      }
      return seen;
    },
  );
});
