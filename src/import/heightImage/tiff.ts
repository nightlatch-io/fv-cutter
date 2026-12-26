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

/** Reads the largest page of a TIFF: scans, drawings, and 16-bit grey depth maps with every level kept. */

import { HeightImageError } from './errors'

type Utif = Pick<typeof import('utif2'), 'decode' | 'decodeImage' | 'toRGBA8'>

export function isTiff(bytes: Uint8Array): boolean {
  const order = String.fromCharCode(...bytes.subarray(0, 4))
  return order === 'II*\0' || order === 'MM\0*'
}

export interface TiffPicture {
  width: number
  height: number
  bitDepth: number
  /** Channel values 0 to 1 of the pixel at x, y; color without the opacity. */
  pixel: (x: number, y: number) => [r: number, g: number, b: number, a: number]
}

/** `assertSize` sees the size before anything is unpacked. */
export async function decodeTiff(buffer: ArrayBuffer, assertSize: (width: number, height: number) => void): Promise<TiffPicture> {
  const module: Utif & { default?: Utif } = await import('utif2')
  // CommonJS: some loaders put everything on the default export only.
  const { decode, decodeImage, toRGBA8 } = module.default ?? module
  try {
    const pages = decode(buffer)
    const number = (page: (typeof pages)[number], tag: string, fallback: number): number => {
      const value = page[tag]
      return Array.isArray(value) && typeof value[0] === 'number' ? value[0] : fallback
    }
    const area = (page: (typeof pages)[number]): number => number(page, 't256', 0) * number(page, 't257', 0)
    const page = pages.reduce((best, next) => (area(next) > area(best) ? next : best))
    assertSize(number(page, 't256', 0), number(page, 't257', 0))
    const samples = number(page, 't277', 1)
    if (number(page, 't284', 1) === 2 && samples > 1) throw new Error('separate color planes are not supported')
    // Missing data would only show as black.
    const list = (tag: string): number[] => (Array.isArray(page[tag]) ? page[tag].map(Number) : [])
    const offsets = [...list('t273'), ...list('t324')]
    const counts = [...list('t279'), ...list('t325')]
    if (offsets.length === 0 || offsets.some((offset, i) => offset + (counts[i] ?? 1) > buffer.byteLength)) throw new Error('the file is cut short')
    decodeImage(buffer, page)
    const { width, height, data } = page
    const photometric = number(page, 't262', 1)
    const bitDepth = number(page, 't258', 1)
    if (!data) throw new Error('the picture data cannot be unpacked')

    if (bitDepth === 16 && photometric <= 1) {
      return {
        width, height, bitDepth,
        pixel: (x, y) => {
          const at = (y * width + x) * samples * 2
          const level = (data[at] | (data[at + 1] << 8)) / 65535
          const gray = photometric === 0 ? 1 - level : level
          return [gray, gray, gray, 1]
        },
      }
    }
    const rgba = toRGBA8(page)
    const extra = photometric === 2 && samples > 3 ? number(page, 't338', 0) : 0
    return {
      width, height, bitDepth: 8,
      pixel: (x, y) => {
        const at = (y * width + x) * 4
        const alpha = extra === 0 ? 1 : rgba[at + 3] / 255
        const channel = (c: number): number => {
          const value = rgba[at + c] / 255
          return extra === 1 && alpha > 0 ? Math.min(1, value / alpha) : value
        }
        return [channel(0), channel(1), channel(2), alpha]
      },
    }
  } catch (error: unknown) {
    if (error instanceof HeightImageError) throw error
    throw new HeightImageError({ code: 'unreadable', detail: error instanceof Error ? error.message : String(error) })
  }
}
