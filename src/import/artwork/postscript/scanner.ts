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

/** Reads PostScript source into values. */

import { PsArray, PsError, PsName, PsString, type PsFile, type PsValue } from './objects'

const WHITE = new Set([0, 9, 10, 12, 13, 32])
const DELIMITERS = new Set([...'()<>[]{}/%'].map((c) => c.charCodeAt(0)))
const NUMBER = /^[+-]?(?:\d+\.?\d*|\.\d+)(?:[eE][+-]?\d+)?$/
const RADIX = /^(\d{1,2})#([0-9a-zA-Z]+)$/
const MAX_NESTING = 200

export const END = Symbol('end of file')

/** Bytes added one at a time, without the limits of a list. */
export class ByteSink {
  private data = new Uint8Array(1024)
  length = 0

  push(byte: number): void {
    if (this.length === this.data.length) {
      const larger = new Uint8Array(this.data.length * 2)
      larger.set(this.data)
      this.data = larger
    }
    this.data[this.length] = byte
    this.length += 1
  }

  get bytes(): Uint8Array {
    return this.data.subarray(0, this.length)
  }
}

function hexDigit(byte: number): number {
  if (byte >= 48 && byte <= 57) return byte - 48
  if (byte >= 65 && byte <= 70) return byte - 55
  if (byte >= 97 && byte <= 102) return byte - 87
  return -1
}

/** Reads hex digits up to `>`, passing over everything else. */
export function readHex(file: PsFile): Uint8Array {
  const out = new ByteSink()
  let high = -1
  for (let byte = file.read(); byte !== -1 && byte !== 62; byte = file.read()) {
    const digit = hexDigit(byte)
    if (digit < 0) continue
    if (high < 0) high = digit
    else {
      out.push(high * 16 + digit)
      high = -1
    }
  }
  if (high >= 0) out.push(high * 16)
  return out.bytes
}

/** Reads base-85 digits up to `~>`. */
export function readAscii85(file: PsFile): Uint8Array {
  const out = new ByteSink()
  let group: number[] = []
  const flush = (count: number): void => {
    let value = 0
    for (let i = 0; i < 5; i += 1) value = value * 85 + (group[i] ?? 84)
    for (let i = 0; i < count; i += 1) out.push(Math.floor(value / 256 ** (3 - i)) % 256)
    group = []
  }
  for (let byte = file.read(); byte !== -1; byte = file.read()) {
    if (byte === 126) {
      while (byte !== -1 && byte !== 62) byte = file.read()
      break
    }
    if (byte === 122 && group.length === 0) for (let i = 0; i < 4; i += 1) out.push(0)
    else if (byte >= 33 && byte <= 117) {
      group.push(byte - 33)
      if (group.length === 5) flush(4)
    }
  }
  if (group.length > 1) flush(group.length - 1)
  return out.bytes
}

function readText(file: PsFile): PsString {
  const out: number[] = []
  let depth = 1
  for (let byte = file.read(); byte !== -1; byte = file.read()) {
    if (byte === 40) depth += 1
    else if (byte === 41) {
      depth -= 1
      if (depth === 0) break
    } else if (byte === 13) {
      if (file.bytes[file.pos] === 10) file.pos += 1
      byte = 10
    } else if (byte === 92) {
      byte = file.read()
      const plain = 'nrtbf'.indexOf(String.fromCharCode(byte))
      if (plain >= 0) byte = [10, 13, 9, 8, 12][plain]
      else if (byte >= 48 && byte <= 55) {
        let value = byte - 48
        for (let i = 0; i < 2; i += 1) {
          const next = file.bytes[file.pos]
          if (!(next >= 48 && next <= 55)) break
          value = value * 8 + next - 48
          file.pos += 1
        }
        byte = value & 255
      } else if (byte === 13 || byte === 10) {
        if (byte === 13 && file.bytes[file.pos] === 10) file.pos += 1
        continue
      }
    }
    out.push(byte)
  }
  return new PsString(Uint8Array.from(out))
}

function readWord(file: PsFile): string {
  let word = ''
  const { bytes } = file
  while (file.pos < bytes.length && !WHITE.has(bytes[file.pos]) && !DELIMITERS.has(bytes[file.pos])) {
    word += String.fromCharCode(bytes[file.pos])
    file.pos += 1
  }
  // One space after a word belongs to it, so that data can follow a command.
  if (WHITE.has(bytes[file.pos])) file.pos += bytes[file.pos] === 13 && bytes[file.pos + 1] === 10 ? 2 : 1
  return word
}

export function scan(file: PsFile, immediate: (name: string) => PsValue, depth = 0): PsValue | typeof END {
  for (;;) {
    const byte = file.read()
    if (byte === -1) return END
    if (WHITE.has(byte)) continue
    const next = file.bytes[file.pos]
    switch (byte) {
      case 37: // %
        while (file.pos < file.bytes.length && file.bytes[file.pos] !== 10 && file.bytes[file.pos] !== 13) file.pos += 1
        continue
      case 40: return readText(file)
      case 47: { // /
        if (next !== 47) return new PsName(readWord(file))
        file.pos += 1
        return immediate(readWord(file))
      }
      case 60: // <
        if (next === 60) {
          file.pos += 1
          return new PsName('<<', true)
        }
        if (next === 126) {
          file.pos += 1
          return new PsString(readAscii85(file))
        }
        return new PsString(readHex(file))
      case 62: // >
        if (next === 62) file.pos += 1
        return new PsName('>>', true)
      case 91: return new PsName('[', true)
      case 93: return new PsName(']', true)
      case 123: { // {
        if (depth > MAX_NESTING) throw new PsError('limitcheck')
        const items: PsValue[] = []
        for (;;) {
          const item = scan(file, immediate, depth + 1)
          if (item === END) throw new PsError('syntaxerror', 'unfinished procedure')
          if (item instanceof PsName && item.exec && item.name === '}') return new PsArray(items, true)
          items.push(item)
        }
      }
      case 125: return new PsName('}', true)
      case 41: continue
      default: {
        file.pos -= 1
        const word = readWord(file)
        if (NUMBER.test(word)) return Number(word)
        const radix = RADIX.exec(word)
        if (radix) {
          const value = parseInt(radix[2], Number(radix[1]))
          if (Number.isFinite(value)) return value | 0
        }
        return new PsName(word, true)
      }
    }
  }
}
