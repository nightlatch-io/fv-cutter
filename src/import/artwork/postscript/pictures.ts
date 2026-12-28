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


/** Pictures inside PostScript files: their samples as pixels, and where they go on the page. */

import { multiplyMatrix, type AffineMatrix2D } from '../../normalize'
import type { Interpreter } from './interpreter'
import { componentsOf, fromValues, invert, spaceName } from './graphics'
import { PsArray, PsDict, PsFile, PsString, type PsValue } from './objects'

interface Picture {
  width: number
  height: number
  bits: number
  /** Null for a mask: ink where the samples say so, in the color set before. */
  space: PsValue | null
  inks: number
  /** Two numbers for each ink, or none for the usual range. */
  decode: number[]
  matrix: AffineMatrix2D
  /** One source with all the inks in turn, or one for each. */
  sources: PsValue[]
}

/** The picture's data; the program goes on behind it, whether the picture is used or not. */
function readData(ps: Interpreter, source: PsValue, bytes: number): Uint8Array {
  if (source instanceof PsFile) {
    const data = source.take(bytes)
    if (source.filtered) source.skip()
    return data
  }
  if (source instanceof PsString) return source.bytes
  if (!(source instanceof PsArray)) return new Uint8Array()
  const data: number[] = []
  while (data.length < bytes) {
    ps.guarded(source)
    const chunk = ps.string().bytes
    if (chunk.length === 0) break
    for (const byte of chunk) data.push(byte)
  }
  return Uint8Array.from(data)
}

/** One line of samples as whole numbers. */
function unpack(data: Uint8Array, start: number, count: number, bits: number, out: Uint16Array): void {
  if (bits === 8) {
    for (let i = 0; i < count; i += 1) out[i] = data[start + i] ?? 0
    return
  }
  for (let i = 0, bit = start * 8; i < count; i += 1) {
    let value = 0
    for (let k = 0; k < bits; k += 1, bit += 1) value = (value << 1) | (((data[bit >> 3] ?? 0) >> (7 - (bit & 7))) & 1)
    out[i] = value
  }
}

/** Colors from 0 to 1, by the name of their space or how many parts they have. */
function toRgb(space: PsValue, parts: readonly number[]): [number, number, number] {
  const name = spaceName(space)
  if (name === 'Indexed' && space instanceof PsArray) {
    const [base, last, table] = [space.get(1), Number(space.get(2)), space.get(3)]
    const at = Math.min(last, Math.max(0, Math.round(parts[0])))
    if (!(table instanceof PsString)) return [at / last, at / last, at / last]
    const count = componentsOf(base)
    return toRgb(base, Array.from({ length: count }, (_, i) => (table.bytes[at * count + i] ?? 0) / 255))
  }
  if (name === 'Separation' || name === 'DeviceN') {
    const paper = parts.reduce((left, ink) => left * (1 - ink), 1)
    return [paper, paper, paper]
  }
  if (parts.length === 4) return [0, 1, 2].map((i) => (1 - parts[i]) * (1 - parts[3])) as [number, number, number]
  return parts.length === 3 ? [parts[0], parts[1], parts[2]] : [parts[0], parts[0], parts[0]]
}

function paintPicture(ps: Interpreter, picture: Picture): void {
  const { width, height, bits, space, inks, decode, sources } = picture
  const separate = sources.length > 1
  const line = Math.ceil((width * bits * (separate ? 1 : inks)) / 8)
  const data = sources.map((source) => readData(ps, source, line * height))
  if (!ps.graphics.drawing) return
  const { recorder } = ps.options
  if (!(width > 0 && height > 0 && width * height <= 64_000_000) || data.some((bytes) => bytes.length === 0)) {
    recorder.note('pictures')
    return
  }
  const rgba = new Uint8ClampedArray(width * height * 4)
  const most = 2 ** bits - 1
  const indexed = space !== null && spaceName(space) === 'Indexed'
  const range = (ink: number): [number, number] => [decode[ink * 2] ?? 0, decode[ink * 2 + 1] ?? (indexed ? most : 1)]
  const ranges = Array.from({ length: inks }, (_, ink) => range(ink))
  const samples = data.map(() => new Uint16Array(width * (separate ? 1 : inks)))
  const parts = new Array<number>(inks)
  const ink = ps.graphics.state.white ? 255 : 0
  for (let y = 0; y < height; y += 1) {
    data.forEach((bytes, i) => unpack(bytes, y * line, samples[i].length, bits, samples[i]))
    for (let x = 0; x < width; x += 1) {
      const to = (y * width + x) * 4
      for (let i = 0; i < inks; i += 1) {
        const [low, high] = ranges[i]
        parts[i] = low + ((separate ? samples[i][x] : samples[0][x * inks + i]) / most) * (high - low)
      }
      if (space === null) {
        rgba.fill(ink, to, to + 3)
        rgba[to + 3] = parts[0] < 0.5 ? 255 : 0
        continue
      }
      const [r, g, b] = toRgb(space, parts)
      rgba[to] = r * 255
      rgba[to + 1] = g * 255
      rgba[to + 2] = b * 255
      rgba[to + 3] = 255
    }
  }
  // The program's matrix goes from its own coordinates to pixels.
  const pixels: AffineMatrix2D = { a: width, b: 0, c: 0, d: height, e: 0, f: 0 }
  const placed = multiplyMatrix(invert(picture.matrix), pixels)
  recorder.picture({
    width, height, rgba, matrix: multiplyMatrix(ps.graphics.state.matrix, placed),
    clip: ps.graphics.state.clip, layer: ps.graphics.layer,
  })
}

const numbersOf = (value: PsValue | undefined): number[] =>
  (value instanceof PsArray ? value.list().filter((item): item is number => typeof item === 'number') : [])

/** `image` and `imagemask`, with a dictionary or with five values. */
export function picture(ps: Interpreter, mask: boolean): void {
  const top = ps.pop()
  const { colorSpace } = ps.graphics.state
  if (top instanceof PsDict) {
    const inner = top.get('DataDict')
    const dict = inner instanceof PsDict ? inner : top
    const [width, height, bits] = ['Width', 'Height', 'BitsPerComponent'].map((key) => Number(dict.get(key) ?? 1))
    const source = dict.get('DataSource') ?? null
    const matrix = dict.get('ImageMatrix')
    paintPicture(ps, {
      width, height, bits: mask ? 1 : bits, space: mask ? null : colorSpace, inks: mask ? 1 : componentsOf(colorSpace),
      decode: numbersOf(dict.get('Decode')), matrix: fromValues(matrix instanceof PsArray ? matrix.list() : []),
      sources: dict.get('MultipleDataSources') === true && source instanceof PsArray ? source.list() : [source],
    })
    return
  }
  const matrix = ps.pop()
  const bits = ps.pop()
  const [width, height] = ps.numbers(2)
  paintPicture(ps, {
    width, height, bits: mask ? 1 : Number(bits), space: mask ? null : new PsArray([]), inks: 1, decode: mask && bits === true ? [1, 0] : [],
    matrix: fromValues(matrix instanceof PsArray ? matrix.list() : []), sources: [top],
  })
}

export function colorPicture(ps: Interpreter): void {
  const inks = ps.number()
  const several = ps.boolean()
  const sources = several ? Array.from({ length: inks }, () => ps.pop()).reverse() : [ps.pop()]
  const matrix = ps.pop()
  const [width, height, bits] = ps.numbers(3)
  paintPicture(ps, {
    width, height, bits, space: new PsArray([]), inks, decode: [], sources,
    matrix: fromValues(matrix instanceof PsArray ? matrix.list() : []),
  })
}
