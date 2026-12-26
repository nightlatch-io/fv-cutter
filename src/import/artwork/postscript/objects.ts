/**
 * Copyright 2026 Franja (Frank) Povazanj
 *
 * Licensed under the Apache License, Version 2.0 (the "License");
 * you may not use this file except in compliance with the License.
 * You may obtain a copy of the License at
 *
 * http://www.apache.org/licenses/LICENSE-2.0
 *
 * Unless required by applicable law or agreed to in writing, software
 * distributed under the License is distributed on an "AS IS" BASIS,
 * WITHOUT WARRANTIES OR CONDITIONS OF ANY KIND, either express or implied.
 * See the License for the specific language governing permissions and
 * limitations under the License.
 */

/** PostScript's values and its file reader. Numbers and booleans are the JavaScript ones. */

import type { Interpreter } from './interpreter'
import type { OutlineFont } from '../glyphs'

export class PsName {
  readonly name: string
  readonly exec: boolean

  constructor(name: string, exec = false) {
    this.name = name
    this.exec = exec
  }
}

/** Shares its bytes with the strings cut out of it, as PostScript does. */
export class PsString {
  readonly bytes: Uint8Array
  readonly exec: boolean

  constructor(bytes: Uint8Array, exec = false) {
    this.bytes = bytes
    this.exec = exec
  }

  static of(text: string): PsString {
    return new PsString(Uint8Array.from(text, (c) => c.charCodeAt(0) & 255))
  }

  get text(): string {
    let out = ''
    for (const byte of this.bytes) out += String.fromCharCode(byte)
    return out
  }
}

/** An array or, when executable, a procedure: a window on items that others may share. */
export class PsArray {
  readonly items: PsValue[]
  readonly offset: number
  readonly length: number
  readonly exec: boolean

  constructor(items: PsValue[], exec = false, offset = 0, length = items.length) {
    this.items = items
    this.exec = exec
    this.offset = offset
    this.length = length
  }

  get(i: number): PsValue {
    return this.items[this.offset + i]
  }

  set(i: number, value: PsValue): void {
    this.items[this.offset + i] = value
  }

  list(): PsValue[] {
    return this.items.slice(this.offset, this.offset + this.length)
  }

  part(from: number, length: number): PsArray {
    return new PsArray(this.items, this.exec, this.offset + from, length)
  }

  as(exec: boolean): PsArray {
    return new PsArray(this.items, exec, this.offset, this.length)
  }
}

export type PsKey = string | number | boolean | object

export class PsDict {
  readonly map = new Map<PsKey, PsValue>()
  readonly capacity: number

  constructor(entries: Iterable<[string, PsValue]> = [], capacity = 0) {
    for (const [key, value] of entries) this.map.set(key, value)
    this.capacity = capacity
  }

  get(name: string): PsValue | undefined {
    return this.map.get(name)
  }

  set(name: string, value: PsValue): void {
    this.map.set(name, value)
  }
}

export class PsOperator {
  readonly name: string
  readonly run: (ps: Interpreter) => void

  constructor(name: string, run: (ps: Interpreter) => void) {
    this.name = name
    this.run = run
  }
}

/** Bytes to read once: the program itself, or a filter that unpacks them when first read. */
export class PsFile {
  pos = 0
  private data: Uint8Array | null
  private readonly load: (() => Uint8Array) | null
  /** Set for a filter, whose packed bytes are taken from the file below when it loads. */
  readonly filtered: boolean
  closed = false

  private readonly below: PsFile | null

  constructor(source: Uint8Array | (() => Uint8Array), below: PsFile | null = null) {
    this.below = below
    this.data = source instanceof Uint8Array ? source : null
    this.load = source instanceof Uint8Array ? null : source
    this.filtered = this.load !== null
  }

  get bytes(): Uint8Array {
    this.data ??= this.load ? this.load() : new Uint8Array()
    return this.data
  }

  close(): void {
    this.closed = true
  }

  /** Steps over the rest. Filters on top of a filter need not be unpacked for that, only the lowest one has an end to find. */
  skip(): void {
    if (this.data === null && this.below?.filtered) {
      this.below.skip()
      this.data = new Uint8Array()
    }
    this.pos = this.bytes.length
  }

  read(): number {
    return this.pos < this.bytes.length ? this.bytes[this.pos++] : -1
  }

  take(count: number): Uint8Array {
    const part = this.bytes.subarray(this.pos, this.pos + count)
    this.pos += part.length
    return part
  }
}

/** A file to be run rather than read from. */
export class PsProgram {
  readonly file: PsFile

  constructor(file: PsFile) {
    this.file = file
  }
}

/** A shipped font, kept under a key of the font dictionary so that copies of it still draw. */
export class PsOutlineFont {
  readonly font: OutlineFont

  constructor(font: OutlineFont) {
    this.font = font
  }
}

export class PsMark {
  readonly kind = 'mark'
}

export class PsSave {
  readonly depth: number

  constructor(depth: number) {
    this.depth = depth
  }
}

export type PsValue =
  | number | boolean | null | PsName | PsString | PsArray | PsDict | PsOperator | PsFile | PsProgram | PsOutlineFont | PsMark | PsSave

export const MARK = new PsMark()

/** A PostScript error, which `stopped` can catch. */
export class PsError extends Error {
  constructor(name: string, detail = '') {
    super(detail ? `${name} (${detail})` : name)
    this.name = name
  }
}

export function keyOf(value: PsValue): PsKey {
  if (value instanceof PsName) return value.name
  if (value instanceof PsString) return value.text
  if (value instanceof PsArray) return value.items
  if (value === null) return MARK
  return value
}
