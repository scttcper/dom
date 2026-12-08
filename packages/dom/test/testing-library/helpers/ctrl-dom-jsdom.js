// The slice of jsdom's `JSDOM` API that upstream's __node_tests__ use, backed by @ctrl/dom
// windows that are NOT installed as globals ("works without a global dom").

import {createWindow} from '@ctrl/dom'
import {onTestFinished} from 'vitest'

export class JSDOM {
  constructor(html = '') {
    this.window = createWindow({url: 'http://localhost/', html})
    onTestFinished(() => this.window.close())
  }

  // https://github.com/jsdom/jsdom#fragment
  static fragment(html) {
    const {window} = new JSDOM()
    const {document} = window
    const template = document.createElement('template')
    template.innerHTML = html
    return template.content
  }
}
