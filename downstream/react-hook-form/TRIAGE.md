# React Hook Form triage

What still differs from jsdom at the pinned commit (`manifest.json`), and why. Current counts are in
[README.md](README.md).

## Host `File` in deep equality

`useForm/getValues.test.tsx` "return defaultValues deep merge with form values", intermittent in both
modes.

The test builds `new File([''], 'filename')` during render and again in the expectation, then compares
them with `toEqual`. `lastModified` defaults to the
[creation time](https://w3c.github.io/FileAPI/#dom-file-lastmodified), so the two differ whenever a
millisecond passes between them. jsdom hides a File's state behind a non-enumerable symbol, so `toEqual`
sees nothing to compare. @ctrl/dom exposes Node's `File`, whose state is in enumerable symbol properties.

We keep Node's File and Blob because they work with Node's fetch, FormData and streams.
