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

/** Writes small uncompressed TIFF files for the picture import tests. */

export interface TiffFixture {
  width: number
  height: number
  bitDepth: 8 | 16
  /** 0 white is zero, 1 black is zero, 2 RGB. */
  photometric: 0 | 1 | 2
  /** Raw channel values of one pixel, row 0 at the top. */
  pixel: (x: number, y: number) => number[]
  /** TIFF ExtraSamples: 1 premultiplied opacity, 2 plain opacity, 0 something else. */
  extra?: 0 | 1 | 2
  bigEndian?: boolean
  planar?: boolean
}

export function tiffFile({ width, height, bitDepth, photometric, pixel, extra, bigEndian = false, planar = false }: TiffFixture): Uint8Array<ArrayBuffer> {
  const samples = pixel(0, 0).length
  const little = !bigEndian
  const tags: [tag: number, type: 3 | 4, value: number][] = [
    [256, 4, width], [257, 4, height], [259, 3, 1], [262, 3, photometric],
    [273, 4, 0], [277, 3, samples], [278, 4, height], [279, 4, (width * height * samples * bitDepth) / 8], [284, 3, planar ? 2 : 1],
  ]
  const directory = tags.length + 1 + (extra === undefined ? 0 : 1)
  const depths = 8 + 2 + directory * 12 + 4
  const start = depths + samples * 2
  const out = new Uint8Array(start + (width * height * samples * bitDepth) / 8)
  const view = new DataView(out.buffer)
  out.fill(bigEndian ? 0x4d : 0x49, 0, 2)
  view.setUint16(2, 42, little)
  view.setUint32(4, 8, little)
  view.setUint16(8, directory, little)
  const entries: [number, 3 | 4, number, number][] = tags.map(([tag, type, value]) => [tag, type, 1, tag === 273 ? start : value])
  entries.push([258, 3, samples, samples > 2 ? depths : bitDepth])
  if (extra !== undefined) entries.push([338, 3, 1, extra])
  entries.sort((a, b) => a[0] - b[0]).forEach(([tag, type, count, value], i) => {
    const at = 10 + i * 12
    view.setUint16(at, tag, little)
    view.setUint16(at + 2, type, little)
    view.setUint32(at + 4, count, little)
    if (type === 3 && count <= 2) for (let k = 0; k < count; k += 1) view.setUint16(at + 8 + k * 2, value, little)
    else view.setUint32(at + 8, value, little)
  })
  for (let k = 0; k < samples; k += 1) view.setUint16(depths + k * 2, bitDepth, little)
  let at = start
  for (let y = 0; y < height; y += 1) {
    for (let x = 0; x < width; x += 1) {
      for (const value of pixel(x, y)) {
        if (bitDepth === 16) view.setUint16(at, value, little)
        else out[at] = value
        at += bitDepth / 8
      }
    }
  }
  return out
}
