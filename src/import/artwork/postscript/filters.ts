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

/** The packed data inside PostScript files. A filter takes its bytes from the file below when it is first read. */

import { unzlibSync } from 'fflate'
import { PsDict, PsFile } from './objects'
import { ByteSink, readAscii85, readHex } from './scanner'

function runLength(source: PsFile): Uint8Array {
  const out = new ByteSink()
  for (let n = source.read(); n !== -1 && n !== 128; n = source.read()) {
    if (n < 128) for (const byte of source.take(n + 1)) out.push(byte)
    else {
      const value = source.read()
      for (let i = 0; i < 257 - n; i += 1) out.push(value)
    }
  }
  return out.bytes
}

const CLEAR = 256
const FINISH = 257

function lzw(source: PsFile, early: number): Uint8Array {
  const out = new ByteSink()
  // Each entry is an earlier entry and one more byte, so its text is a stretch of what is already written.
  const start = new Uint32Array(4096)
  const length = new Uint32Array(4096)
  let entries = FINISH + 1
  let bits = 0
  let held = 0
  let size = 9
  let previous = { start: 0, length: 0 }
  for (;;) {
    while (held < size) {
      const byte = source.read()
      if (byte === -1) return out.bytes
      bits = ((bits << 8) | byte) & 0xffffff // theme-exempt: a bit mask
      held += 8
    }
    const code = (bits >> (held - size)) & ((1 << size) - 1)
    held -= size
    if (code === FINISH) return out.bytes
    if (code === CLEAR) {
      entries = FINISH + 1
      size = 9
      previous = { start: 0, length: 0 }
      continue
    }
    const at = out.length
    if (previous.length > 0 && entries < 4096) {
      // The entry before this code: the last text and the first byte of this one, which follows it in the output.
      start[entries] = previous.start
      length[entries] = previous.length + 1
      entries += 1
    }
    if (code < CLEAR) out.push(code)
    else if (code < entries) for (let i = 0; i < length[code]; i += 1) out.push(out.bytes[start[code] + i])
    else return out.bytes
    previous = { start: at, length: out.length - at }
    const next = entries + early
    size = next >= 2048 ? 12 : next >= 1024 ? 11 : next >= 512 ? 10 : 9
  }
}

function indexOf(bytes: Uint8Array, text: string, from: number): number {
  outer: for (let i = from; i <= bytes.length - text.length; i += 1) {
    for (let k = 0; k < text.length; k += 1) if (bytes[i + k] !== text.charCodeAt(k)) continue outer
    return i
  }
  return -1
}

/** Data with its own end mark inside: takes everything up to the next structure comment. */
function takeBinary(source: PsFile): Uint8Array {
  if (source.filtered) return source.take(Infinity)
  const ends = ['\n%%End', '\r%%End'].map((mark) => indexOf(source.bytes, mark, source.pos)).filter((at) => at >= 0)
  return source.take(ends.length > 0 ? Math.min(...ends) - source.pos : Infinity)
}

export type DecodeJpeg = (file: Uint8Array) => Uint8Array

function jpeg(source: PsFile, decode: DecodeJpeg | undefined): Uint8Array {
  const end = source.filtered ? -1 : indexOf(source.bytes, '\xff\xd9', source.pos)
  const file = source.take(end < 0 ? Infinity : end + 2 - source.pos)
  try {
    return decode?.(file) ?? new Uint8Array()
  } catch {
    return new Uint8Array()
  }
}

function subFile(source: PsFile, count: number, mark: string): Uint8Array {
  if (mark === '') return source.take(count > 0 ? count : Infinity)
  const start = source.pos
  let at = start
  for (let n = Math.max(1, count); n > 0; n -= 1) {
    const found = indexOf(source.bytes, mark, at)
    if (found < 0) return source.take(Infinity)
    at = found + (count === 0 && n === 1 ? 0 : mark.length)
  }
  const data = source.take(at - start)
  // The mark itself is passed over, though it is not part of the data.
  if (count === 0) source.take(mark.length)
  return data
}

/** Null for a filter that is not known; its data is then left alone. */
export function openFilter(name: string, source: PsFile, params: PsDict | null, marks: { count: number; text: string }, decodeJpeg?: DecodeJpeg): PsFile | null {
  const packed = (load: () => Uint8Array): PsFile => new PsFile(load, source)
  switch (name) {
    case 'ASCII85Decode': return packed(() => readAscii85(source))
    case 'ASCIIHexDecode': return packed(() => readHex(source))
    case 'RunLengthDecode': return packed(() => runLength(source))
    case 'LZWDecode': return packed(() => lzw(source, params?.get('EarlyChange') === 0 ? 0 : 1))
    case 'FlateDecode': return packed(() => {
      try {
        return unzlibSync(takeBinary(source))
      } catch {
        return new Uint8Array()
      }
    })
    case 'DCTDecode': return packed(() => jpeg(source, decodeJpeg))
    case 'CCITTFaxDecode': return packed(() => {
      takeBinary(source)
      return new Uint8Array()
    })
    case 'SubFileDecode': return packed(() => subFile(source, marks.count, marks.text))
    case 'ReusableStreamDecode': return new PsFile(source.take(Infinity))
    case 'NullDecode': return packed(() => source.take(Infinity))
    default: return null
  }
}
