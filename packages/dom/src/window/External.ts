// https://html.spec.whatwg.org/#external (obsolete features)

const kConstruct = Symbol("External");

/** https://html.spec.whatwg.org/#external */
export class External {
  /** @internal */
  constructor(token?: symbol) {
    if (token !== kConstruct) throw new TypeError("Illegal constructor");
  }

  /** https://html.spec.whatwg.org/#dom-external-addsearchprovider: must do nothing. */
  AddSearchProvider(): void {}

  /** https://html.spec.whatwg.org/#dom-external-issearchproviderinstalled: must do nothing. */
  IsSearchProviderInstalled(): void {}
}

/** The one External every window returns from `window.external` (it has no state). */
export const external: External = new External(kConstruct);
