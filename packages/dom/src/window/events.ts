// https://drafts.csswg.org/cssom-view/#the-mediaquerylistevent-interface
//
// The one Event subclass the window area owns; the others (HashChangeEvent, PopStateEvent,
// StorageEvent, MessageEvent, ErrorEvent, ProgressEvent, ...) come from the events area.

import { Event } from "../events/Event.ts";
import { requireArgs } from "../events/UIEvents.ts";
import { toDOMString } from "../webidl-convert.ts";
import { setToStringTag } from "../webidl-runtime.ts";
import type { EventInit } from "../webidl.ts";

export interface MediaQueryListEventInit extends EventInit {
  media?: string;
  matches?: boolean;
}

export class MediaQueryListEvent extends Event {
  #media: string;
  #matches: boolean;

  constructor(type: string, init?: MediaQueryListEventInit | null) {
    requireArgs(arguments.length, 1, new.target);
    super(type, init);
    this.#media = init?.media === undefined ? "" : toDOMString(init.media);
    this.#matches = !!init?.matches;
  }

  get media(): string {
    return this.#media;
  }

  get matches(): boolean {
    return this.#matches;
  }
}
setToStringTag(MediaQueryListEvent, 1);
