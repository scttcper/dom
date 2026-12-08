// Ported from @testing-library/user-event v14.6.14 (MIT)
// https://github.com/testing-library/user-event/blob/v14.6.14/src/keyboard/parseKeyDef.ts

import {type keyboardKey} from '../system/keyboard.ts'
import {readNextDescriptor} from '../utils/index.ts'
import {defaultKeyMap} from './keyMap.ts'

// O(1) lookup tables for the default keyboard map (used by 99.9% of calls); custom maps still
// use linear search so mutations to a caller-supplied array are always observed.
interface KeyIndex {
  byKey: Map<string, keyboardKey>
  byKeyLower: Map<string, keyboardKey>
  byCodeLower: Map<string, keyboardKey>
}
let defaultKeyIndex: KeyIndex | undefined

function getDefaultKeyIndex(): KeyIndex {
  if (defaultKeyIndex === undefined) {
    const byKey = new Map<string, keyboardKey>()
    const byKeyLower = new Map<string, keyboardKey>()
    const byCodeLower = new Map<string, keyboardKey>()
    for (let i = 0; i < defaultKeyMap.length; i++) {
      const def = defaultKeyMap[i]
      if (def.key !== undefined) {
        if (!byKey.has(def.key)) byKey.set(def.key, def)
        const kl = def.key.toLowerCase()
        if (!byKeyLower.has(kl)) byKeyLower.set(kl, def)
      }
      if (def.code !== undefined) {
        const cl = def.code.toLowerCase()
        if (!byCodeLower.has(cl)) byCodeLower.set(cl, def)
      }
    }
    defaultKeyIndex = {byKey, byKeyLower, byCodeLower}
  }
  return defaultKeyIndex
}

/**
 * Parse key definitions per `keyboardMap`
 *
 * Keys can be referenced by `{key}` or `{special}` as well as physical locations per `[code]`.
 * Everything else will be interpreted as a typed character - e.g. `a`.
 * Brackets `{` and `[` can be escaped by doubling - e.g. `foo[[bar` translates to `foo[bar`.
 * Keeping the key pressed can be written as `{key>}`.
 * When keeping the key pressed you can choose how long (how many keydown and keypress) the key is pressed `{key>3}`.
 * You can then release the key per `{key>3/}` or keep it pressed and continue with the next key.
 */
export function parseKeyDef(keyboardMap: keyboardKey[], text: string) {
  const defs: Array<{
    keyDef: keyboardKey
    releasePrevious: boolean
    releaseSelf: boolean
    repeat: number
  }> = []

  let offset = 0
  do {
    const {
      type,
      descriptor,
      consumedLength,
      releasePrevious,
      releaseSelf = true,
      repeat,
    } = readNextDescriptor(text, 'keyboard', offset)

    const keyDef = findKey(keyboardMap, type, descriptor) ?? {
      key: 'Unknown',
      code: 'Unknown',
      [type === '[' ? 'code' : 'key']: descriptor,
    }

    defs.push({keyDef, releasePrevious, releaseSelf, repeat})

    offset += consumedLength
  } while (offset < text.length)

  return defs
}

function findKey(
  keyboardMap: keyboardKey[],
  type: '' | '[' | '{',
  descriptor: string,
) {
  if (keyboardMap === defaultKeyMap) {
    const idx = getDefaultKeyIndex()
    if (type === '') return idx.byKey.get(descriptor)
    const lower = descriptor.toLowerCase()
    return type === '[' ? idx.byCodeLower.get(lower) : idx.byKeyLower.get(lower)
  }

  if (type === '') return keyboardMap.find(def => def.key === descriptor)

  const lower = descriptor.toLowerCase()
  return type === '['
    ? keyboardMap.find(def => def.code?.toLowerCase() === lower)
    : keyboardMap.find(def => def.key?.toLowerCase() === lower)
}
