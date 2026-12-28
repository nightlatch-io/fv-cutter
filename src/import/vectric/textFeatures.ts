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

/**
 * Turns a straight Vectric text block into text that can still be typed over.
 * The file keeps every letter's outline and spacing but not the font file, so
 * the letters it holds become the font, as they do for text saved in a project.
 * The result is compared with the outlines Vectric drew; where the two differ
 * the caller keeps the outlines.
 */

import { polygonProfile, type Point, type SketchFeature, type SketchProfile, type TextFeatureData, type TextFontGlyph } from '../../types/project'
import { flattenProfile } from '../../engine/toolpaths/geometry'
import { resolveTextFeatureShapes } from '../../text'
import { contourArea, flattenGlyphPath, uniteContours, buildTextFontData } from '../../text/fontGlyphs'
import { LINE_PITCH } from '../../text/textBlock'
import { DEFAULT_TEXT_LINES, LINE_SPACING_RANGE } from '../../text/textSettings'
import type { VectricContourSpan, VectricTextBlock } from './crv3d'

/** How far the rebuilt letters may be from the drawn ones, as a share of the letter height and of their area. */
const POSITION_TOLERANCE = 0.01
const AREA_TOLERANCE = 0.01
const ARC_STEP = Math.PI / 36

const number = (value: number): string => String(Number(value.toFixed(7)))

/** Points of a bulged span after its start: `bulge` is the tangent of a quarter of the turn. */
function arcPoints(span: VectricContourSpan & { type: 'arc' }): Point[] {
  const sweep = 4 * Math.atan(span.bulge)
  const steps = Math.max(1, Math.ceil(Math.abs(sweep) / ARC_STEP))
  const dx = span.x1 - span.x0
  const dy = span.y1 - span.y0
  // Centre from the chord's middle, along its normal.
  const offset = (1 - span.bulge * span.bulge) / (4 * span.bulge)
  const centre = { x: (span.x0 + span.x1) / 2 - dy * offset, y: (span.y0 + span.y1) / 2 + dx * offset }
  const spoke = { x: span.x0 - centre.x, y: span.y0 - centre.y }
  return Array.from({ length: steps }, (_, index) => {
    if (index === steps - 1) return { x: span.x1, y: span.y1 }
    const angle = (sweep * (index + 1)) / steps
    return {
      x: centre.x + spoke.x * Math.cos(angle) - spoke.y * Math.sin(angle),
      y: centre.y + spoke.x * Math.sin(angle) + spoke.y * Math.cos(angle),
    }
  })
}

function contourPath(spans: readonly VectricContourSpan[], dx: number): string {
  const at = (x: number, y: number): string => `${number(x + dx)} ${number(y)}`
  const parts = [`M${at(spans[0].x0, spans[0].y0)}`]
  for (const span of spans) {
    if (span.type === 'bezier') parts.push(`C${at(span.c1x, span.c1y)} ${at(span.c2x, span.c2y)} ${at(span.x1, span.y1)}`)
    else if (span.type === 'arc' && Math.abs(span.bulge) > 1e-9) parts.push(...arcPoints(span).map(({ x, y }) => `L${at(x, y)}`))
    else parts.push(`L${at(span.x1, span.y1)}`)
  }
  return `${parts.join('')}Z`
}

interface Box { minX: number; maxX: number; minY: number; maxY: number }

function boxOf(points: readonly Point[]): Box | null {
  if (points.length === 0) return null
  return points.reduce<Box>((box, { x, y }) => ({
    minX: Math.min(box.minX, x), maxX: Math.max(box.maxX, x), minY: Math.min(box.minY, y), maxY: Math.max(box.maxY, y),
  }), { minX: Infinity, maxX: -Infinity, minY: Infinity, maxY: -Infinity })
}

function inkArea(contours: Point[][], size: number): number {
  return uniteContours(contours, size).reduce((sum, { points, hole }) => sum + Math.abs(contourArea(points)) * (hole ? -1 : 1), 0)
}

export interface VectricTextFeature {
  text: TextFeatureData
  profile: SketchProfile
}

/** Null when the block cannot be rebuilt closely enough from its own letters. */
export function editableVectricText(
  block: VectricTextBlock,
  toProject: (x: number, y: number) => Point,
  drawn: readonly SketchProfile[],
): VectricTextFeature | null {
  const glyphs: Record<string, TextFontGlyph> = {}
  const kerning: Record<string, number> = {}
  const boxes = new Map<string, Box | null>()
  for (const { letters } of block.lines) {
    for (const [index, letter] of letters.entries()) {
      if (!letter.char || letter.contours.some(({ closed, spans }) => !closed || spans.length === 0)) return null
      const path = letter.contours.map(({ spans }) => contourPath(spans, letter.originX)).join('')
      const known = glyphs[letter.char]
      if (!known) {
        glyphs[letter.char] = { advance: letter.advance, path }
        boxes.set(letter.char, boxOf(flattenGlyphPath(path, 1e-4).flatMap(({ points }) => points)))
      }
      const next = letters[index + 1]
      if (!next) continue
      // Spacing changed by hand for one letter cannot be a property of the font.
      const pair = letter.char + next.char
      const extra = letter.kerning + letter.advance - glyphs[letter.char].advance
      if (kerning[pair] !== undefined && Math.abs(kerning[pair] - extra) > 1e-6) return null
      if (Math.abs(extra) > 1e-9 || kerning[pair] !== undefined) kerning[pair] = extra
    }
  }
  const tops = [...boxes].flatMap(([char, box]) => (box ? [{ capital: /[\p{Lu}\d]/u.test(char), top: box.maxY }] : []))
  const capitals = tops.filter(({ capital }) => capital)
  const capHeight = Math.max(...(capitals.length > 0 ? capitals : tops).map(({ top }) => top))
  if (!Number.isFinite(capHeight) || !(capHeight > 0)) return null

  const pitches = block.lines.slice(1).map(({ baseline }, index) => block.lines[index].baseline - baseline)
  const spacing = pitches.length > 0 ? (pitches[0] / (LINE_PITCH * capHeight)) * 100 : DEFAULT_TEXT_LINES.spacing
  if (spacing < LINE_SPACING_RANGE.min || spacing > LINE_SPACING_RANGE.max
    || pitches.some((pitch) => Math.abs(pitch - pitches[0]) > capHeight * 1e-3)) return null

  const ink = boxOf(block.lines.flatMap(({ baseline, letters }) => letters.flatMap(({ char, pen }) => {
    const box = boxes.get(char)
    return box ? [{ x: pen + box.minX, y: baseline + box.minY }, { x: pen + box.maxX, y: baseline + box.maxY }] : []
  })))
  if (!ink) return null
  const place = (x: number, y: number): Point => {
    const m = block.toSheet
    return toProject(m[0] * x + m[1] * y + m[2], m[3] * x + m[4] * y + m[5])
  }
  const corners = [place(ink.minX, ink.maxY), place(ink.maxX, ink.maxY), place(ink.maxX, ink.minY), place(ink.minX, ink.minY)]
  const profile = polygonProfile(corners)
  const size = capHeight * Math.hypot(corners[3].x - corners[0].x, corners[3].y - corners[0].y) / (ink.maxY - ink.minY)
  const fontName = block.fontName || 'Aspire'
  const text: TextFeatureData = {
    text: block.lines.map(({ letters }) => letters.map(({ char }) => char).join('')).join('\n'),
    style: 'outline',
    fontId: 'helvetiker_bold',
    size,
    font: buildTextFontData({ id: `vectric:${fontName}`, name: fontName, capHeight, glyphs, kerning }),
    ...(block.lines.length > 1 ? { lines: { align: block.align, spacing } } : {}),
  }

  const rebuilt = resolveTextFeatureShapes({ kind: 'text', text, operation: 'add', sketch: { profile } } as SketchFeature)
  const outlines = (profiles: readonly SketchProfile[]): Point[][] => profiles.map((entry) => flattenProfile(entry).points)
  const mine = outlines(rebuilt.map(({ profile: outline }) => outline))
  const theirs = outlines(drawn)
  const [mineBox, theirBox] = [boxOf(mine.flat()), boxOf(theirs.flat())]
  if (!mineBox || !theirBox) return null
  const apart = (Object.keys(mineBox) as Array<keyof Box>).some((side) => Math.abs(mineBox[side] - theirBox[side]) > size * POSITION_TOLERANCE)
  if (apart) return null
  const area = inkArea(theirs, size)
  if (Math.abs(inkArea(mine, size) - area) > area * AREA_TOLERANCE) return null
  // A letter out of place inside the right frame makes the two together cover more.
  const winding = (contours: Point[][]) => Math.sign(contours.reduce((sum, points) => sum + contourArea(points), 0))
  const aligned = winding(mine) === winding(theirs) ? mine : mine.map((points) => [...points].reverse())
  return inkArea([...aligned, ...theirs], size) > area * (1 + 2 * AREA_TOLERANCE) ? null : { text, profile }
}
