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


/** Fills shapes with rows of waving lines, to be engraved as a texture. */

import { getProfileBounds, type Point, type Segment, type SketchProfile } from '../types/project'
import { cutLine } from './outlineArea'

export interface LineTexture {
  /** Distance between rows. */
  spacing: number
  /** Length of one wave, and how far it swings to either side. No swing gives straight lines. */
  waveLength: number
  swing: number
  /** Direction of the rows in degrees, counterclockwise from the X axis. */
  angle: number
  /** How irregular the rows are, in percent. */
  variation: number
}

export const MAX_TEXTURE_LINES = 400
const MAX_PIECES = 60000

/** Repeatable "random" numbers from 0 to 1: the same settings always draw the same texture. */
function randomFrom(seed: number): () => number {
  let state = seed
  return () => {
    state = (state + 0x6d2b79f5) | 0
    let t = Math.imul(state ^ (state >>> 15), 1 | state)
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
}

/** Whether the settings would draw more than can be handled. */
export function textureTooFine(outlines: readonly SketchProfile[], { spacing, waveLength, swing }: LineTexture): boolean {
  return outlines.some((outline) => {
    const { minX, maxX, minY, maxY } = getProfileBounds(outline)
    const size = Math.hypot(maxX - minX, maxY - minY)
    const rows = size / spacing
    return !(rows <= MAX_TEXTURE_LINES) || (swing > 0 && !(rows * (size / waveLength) * 2 <= MAX_PIECES))
  })
}

/** Lines that fill the closed outlines; openings among them stay empty. */
export function textureLines(outlines: readonly SketchProfile[], texture: LineTexture, scale = 1): SketchProfile[] {
  const closed = outlines.filter((outline) => outline.closed)
  if (closed.length === 0 || !(texture.spacing > 0) || !(texture.waveLength > 0) || textureTooFine(closed, texture)) return []
  const boxes = closed.map(getProfileBounds)
  const [minX, maxX] = [Math.min(...boxes.map((box) => box.minX)), Math.max(...boxes.map((box) => box.maxX))]
  const [minY, maxY] = [Math.min(...boxes.map((box) => box.minY)), Math.max(...boxes.map((box) => box.maxY))]
  const center = { x: (minX + maxX) / 2, y: (minY + maxY) / 2 }
  const turn = (-texture.angle * Math.PI) / 180
  const place = (x: number, y: number): Point => ({
    x: center.x + x * Math.cos(turn) - y * Math.sin(turn),
    y: center.y + x * Math.sin(turn) + y * Math.cos(turn),
  })
  const reach = Math.hypot(maxX - minX, maxY - minY) / 2 + texture.swing
  const random = randomFrom(1)
  const loose = Math.min(100, Math.max(0, texture.variation)) / 100
  const vary = (value: number): number => value * (1 + (random() - 0.5) * loose)
  const rows = Math.ceil(reach / texture.spacing)
  const mask = { outlines: closed, evenOdd: true }
  const lines: SketchProfile[] = []
  for (let row = -rows; row <= rows; row += 1) {
    const y = row * texture.spacing + (random() - 0.5) * loose * texture.spacing
    let x = -reach - random() * loose * texture.waveLength
    const start = place(x, y)
    const segments: Segment[] = []
    if (texture.swing <= 0) segments.push({ type: 'line', to: place(reach, y) })
    for (let up = true; texture.swing > 0 && x < reach; up = !up) {
      // Half a sine wave: these handles give it the same height and slope.
      const half = vary(texture.waveLength / 2)
      const top = vary(texture.swing) * (up ? -1 : 1) * (4 / 3)
      segments.push({
        type: 'bezier',
        control1: place(x + half * 0.4244, y + top),
        control2: place(x + half * 0.5756, y + top),
        to: place(x + half, y),
      })
      x += half
    }
    lines.push(...cutLine({ start, segments, closed: false }, mask, scale))
  }
  return lines
}
