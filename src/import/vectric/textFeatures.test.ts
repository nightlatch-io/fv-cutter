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

/** Run with: npx tsx src/import/vectric/textFeatures.test.ts */
import assert from 'node:assert/strict'
import test from 'node:test'
import { polygonProfile, type SketchProfile } from '../../types/project'
import type { VectricContourSpan, VectricTextBlock, VectricTextLetter } from './crv3d'
import { editableVectricText } from './textFeatures'

const box = (x0: number, y0: number, x1: number, y1: number): VectricContourSpan[] => {
  const corners = [[x0, y0], [x1, y0], [x1, y1], [x0, y1]]
  return corners.map(([x, y], index) => {
    const [nextX, nextY] = corners[(index + 1) % 4]
    return { type: 'line', x0: x, y0: y, x1: nextX, y1: nextY }
  })
}
/** Letters as plain bars, each drawn about its own middle as Vectric stores them. */
const WIDTHS: Record<string, number> = { A: 0.8, I: 0.2, B: 0.6, ' ': 0 }
const PITCH = 1.5

function block(lines: string[], kern: (index: number) => number = () => 0): { text: VectricTextBlock; drawn: SketchProfile[] } {
  const drawn: SketchProfile[] = []
  const text: VectricTextBlock = {
    fontName: 'Bars', align: 'left',
    // Twice the size and turned a quarter to the left.
    toSheet: [0, -2, 5, 2, 0, 3, 0, 0, 1],
    lines: lines.map((line, row) => {
      let pen = 0
      return {
        baseline: -row * PITCH,
        letters: [...line].map((char, index): VectricTextLetter => {
          const width = WIDTHS[char]
          const originX = 0.1 + width / 2
          const contours = width > 0 ? [{ closed: true, spans: box(-width / 2, 0, width / 2, 1) }] : []
          const letter = { char, advance: width + 0.3, kerning: kern(index), pen, originX, contours }
          if (width > 0) {
            const at = (x: number, y: number) => ({ x: 5 - 2 * (y - row * PITCH), y: 3 + 2 * (pen + originX + x) })
            drawn.push(polygonProfile([at(-width / 2, 0), at(width / 2, 0), at(width / 2, 1), at(-width / 2, 1)]))
          }
          pen += letter.advance + letter.kerning
          return letter
        }),
      }
    }),
  }
  return { text, drawn }
}
const same = (x: number, y: number) => ({ x, y })

test('straight text comes in as text with its own letters', () => {
  const { text, drawn } = block(['AI BA'])
  const result = editableVectricText(text, same, drawn)
  assert.equal(result?.text.text, 'AI BA')
  assert.equal(result.text.font?.name, 'Bars')
  assert.deepEqual(Object.keys(result.text.font!.glyphs).sort(), [' ', 'A', 'B', 'I'])
  assert.ok(Math.abs(result.text.size - 2) < 1e-6)
})

test('lines keep their distance and alignment', () => {
  const { text, drawn } = block(['AB', 'BI', 'A'])
  const result = editableVectricText(text, same, drawn)
  assert.equal(result?.text.text, 'AB\nBI\nA')
  assert.equal(result.text.lines?.align, 'left')
  assert.ok(Math.abs(result.text.lines!.spacing - (PITCH / 1.6) * 100) < 1e-6)
})

test('what cannot be rebuilt exactly keeps its outlines', () => {
  // The same pair spaced two ways by hand.
  const moved = block(['ABAB'], (index) => (index === 0 ? 0.4 : 0))
  assert.equal(editableVectricText(moved.text, same, moved.drawn), null)
  // Letters that are not where the file says.
  const { text, drawn } = block(['ABI'])
  assert.equal(editableVectricText(text, (x, y) => ({ x: x + 1, y }), drawn), null)
  assert.equal(editableVectricText(text, same, []), null)
})
