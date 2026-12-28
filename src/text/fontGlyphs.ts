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

/** Letters taken from the user's own fonts: the stored form, and the contours it draws. */

import ClipperLib from 'clipper-lib'
import type { Point, TextFontData, TextFontGlyph, TextFontStyle, TextFontWordPiece } from '../types/project'

/** A letter's contour in units of the letter height: x from the pen, y down from the baseline. */
export interface UnitContour {
  points: Point[]
  hole: boolean
}

export interface UnitGlyph {
  /** Distance the pen moves, in units of the letter height. */
  advance: number
  /** Outer contours each followed by their own holes, or the strokes of a single-line font. */
  contours: UnitContour[]
}

/** Largest gap between a curve and the lines that replace it, as a share of the letter height. */
const CURVE_TOLERANCE = 0.0002
const MAX_CURVE_STEPS = 32
/** Enough to keep a letter exact, small enough for Clipper's fast integer range. */
const UNION_SCALE = 100_000
/** Contours smaller than this share of the letter height squared are drawing dirt. */
const MIN_CONTOUR_AREA = 1e-5
const PATH_PATTERN = /^[MLQCZ\d\s.,+\-e]*$/

function curveSteps(deviation: number, tolerance: number): number {
  return Math.min(MAX_CURVE_STEPS, Math.max(1, Math.ceil(Math.sqrt(deviation / tolerance))))
}

/** Path data to polylines, in the path's own units. */
export function flattenGlyphPath(path: string, tolerance: number): Array<{ points: Point[]; closed: boolean }> {
  const result: Array<{ points: Point[]; closed: boolean }> = []
  let points: Point[] = []
  const finish = (closed: boolean) => {
    if (points.length > 1) result.push({ points, closed })
    points = []
  }
  for (const [, command, args] of path.matchAll(/([MLQCZ])([^MLQCZ]*)/g)) {
    const values = (args.match(/-?\d*\.?\d+(?:e[-+]?\d+)?/g) ?? []).map(Number)
    const from = points[points.length - 1]
    if (command === 'Z') {
      finish(true)
    } else if (command === 'M') {
      finish(false)
      if (values.length >= 2) points = [{ x: values[0], y: values[1] }]
    } else if (!from) {
      continue
    } else if (command === 'L' && values.length >= 2) {
      points.push({ x: values[0], y: values[1] })
    } else if (command === 'Q' && values.length >= 4) {
      const [cx, cy, x, y] = values
      const steps = curveSteps(Math.hypot(from.x - 2 * cx + x, from.y - 2 * cy + y) / 4, tolerance)
      for (let step = 1; step <= steps; step += 1) {
        const t = step / steps
        const u = 1 - t
        points.push({
          x: u * u * from.x + 2 * u * t * cx + t * t * x,
          y: u * u * from.y + 2 * u * t * cy + t * t * y,
        })
      }
    } else if (command === 'C' && values.length >= 6) {
      const [ax, ay, bx, by, x, y] = values
      const bend = Math.max(
        Math.hypot(from.x - 2 * ax + bx, from.y - 2 * ay + by),
        Math.hypot(ax - 2 * bx + x, ay - 2 * by + y),
      )
      const steps = curveSteps(bend * 0.75, tolerance)
      for (let step = 1; step <= steps; step += 1) {
        const t = step / steps
        const u = 1 - t
        points.push({
          x: u * u * u * from.x + 3 * u * u * t * ax + 3 * u * t * t * bx + t * t * t * x,
          y: u * u * u * from.y + 3 * u * u * t * ay + 3 * u * t * t * by + t * t * t * y,
        })
      }
    }
  }
  finish(false)
  return result
}

function withoutRepeats(points: Point[]): Point[] {
  return points.filter((point, index) => (
    index === 0 || Math.hypot(point.x - points[index - 1].x, point.y - points[index - 1].y) > 1e-12
  ))
}

export function contourArea(points: Point[]): number {
  let area = 0
  points.forEach((point, index) => {
    const next = points[(index + 1) % points.length]
    area += point.x * next.y - next.x * point.y
  })
  return area / 2
}

/**
 * Join contours into separate solid areas, each outer followed by its holes.
 * Fonts may draw one letter from overlapping pieces, and script letters overlap
 * their neighbours; cut as drawn, a bit would cross the seams.
 *
 * `size` is the letter height the contours are drawn at.
 */
export function uniteContours(contours: Point[][], size: number): UnitContour[] {
  const scale = UNION_SCALE / size
  const clipper = new ClipperLib.Clipper()
  clipper.AddPaths(
    contours.map((points) => points.map((point) => ({ X: Math.round(point.x * scale), Y: Math.round(point.y * scale) }))),
    ClipperLib.PolyType.ptSubject,
    true,
  )
  const tree = new ClipperLib.PolyTree()
  clipper.Execute(
    ClipperLib.ClipType.ctUnion,
    tree,
    ClipperLib.PolyFillType.pftNonZero,
    ClipperLib.PolyFillType.pftNonZero,
  )
  const minimumArea = MIN_CONTOUR_AREA * size * size
  const result: UnitContour[] = []
  type Node = InstanceType<typeof ClipperLib.PolyTree>
  const children = (node: Node) => node.Childs?.() ?? []
  const read = (node: Node): Point[] | null => {
    const points = node.Contour().map((point) => ({ x: point.X / scale, y: point.Y / scale }))
    return points.length >= 3 && Math.abs(contourArea(points)) > minimumArea ? points : null
  }
  const visitOuter = (node: Node) => {
    const outer = read(node)
    if (!outer) return
    result.push({ points: outer, hole: false })
    for (const hole of children(node)) {
      const points = read(hole)
      if (points) result.push({ points, hole: true })
    }
    for (const hole of children(node)) children(hole).forEach(visitOuter)
  }
  children(tree).forEach(visitOuter)
  return result
}

const glyphCache = new WeakMap<TextFontGlyph, UnitGlyph>()

/** A stored letter's contours. Null when the font data does not hold it. */
export function fontGlyph(font: TextFontData, style: TextFontStyle, char: string): UnitGlyph | null {
  return Object.hasOwn(font.glyphs, char) ? drawnGlyph(font, style, font.glyphs[char]) : null
}

function drawnGlyph(font: TextFontData, style: TextFontStyle, stored: TextFontGlyph): UnitGlyph {
  const cached = glyphCache.get(stored)
  if (cached) return cached
  const scale = 1 / font.capHeight
  const lines = flattenGlyphPath(stored.path, CURVE_TOLERANCE * font.capHeight)
    .map(({ points, closed }) => {
      const scaled = withoutRepeats(points.map((point) => ({ x: point.x * scale, y: -point.y * scale })))
      return closed && style === 'skeleton' && scaled.length > 0 ? [...scaled, scaled[0]] : scaled
    })
    .filter((points) => points.length > 1)
  const glyph: UnitGlyph = {
    advance: stored.advance * scale,
    contours: style === 'skeleton'
      ? lines.map((points) => ({ points, hole: false }))
      : uniteContours(lines, 1),
  }
  glyphCache.set(stored, glyph)
  return glyph
}

/** A piece of a word as the font draws it, placed from the pen. */
export interface WordPiece {
  letters: string
  glyph: UnitGlyph
  x: number
  y: number
}

/** A word the font shapes as a whole. Null when its letters are simply set side by side. */
export function fontWord(font: TextFontData, style: TextFontStyle, word: string): WordPiece[] | null {
  if (!font.words || !Object.hasOwn(font.words, word)) return null
  return font.words[word].map(([letters, form, advance, x, y]) => ({
    letters,
    // The word knows its own spacing, which may differ from the letter's.
    glyph: { ...drawnGlyph(font, style, font.forms![form]), advance: advance / font.capHeight },
    x: x / font.capHeight,
    y: -y / font.capHeight,
  }))
}

export function fontKerning(font: TextFontData, left: string, right: string): number {
  const pair = left + right
  return Object.hasOwn(font.kerning, pair) ? font.kerning[pair] / font.capHeight : 0
}

/** A 53-bit hash (cyrb53): two sets of letters under one font name must not share cached shapes. */
function fingerprint(value: string): string {
  let h1 = 0xdeadbeef
  let h2 = 0x41c6ce57
  for (let index = 0; index < value.length; index += 1) {
    const code = value.charCodeAt(index)
    h1 = Math.imul(h1 ^ code, 2654435761)
    h2 = Math.imul(h2 ^ code, 1597334677)
  }
  h1 = Math.imul(h1 ^ (h1 >>> 16), 2246822507) ^ Math.imul(h2 ^ (h2 >>> 13), 3266489909)
  h2 = Math.imul(h2 ^ (h2 >>> 16), 2246822507) ^ Math.imul(h1 ^ (h1 >>> 13), 3266489909)
  return (4294967296 * (2097151 & h2) + (h1 >>> 0)).toString(36)
}

export function buildTextFontData(data: Omit<TextFontData, 'key'>): TextFontData {
  const { id, name, capHeight, glyphs, kerning, words, forms } = data
  const shaped = words && forms ? { words, forms } : {}
  const font = { id, name, key: fingerprint(JSON.stringify([capHeight, glyphs, kerning, ...Object.values(shaped)])), capHeight, glyphs, kerning, ...shaped }
  checkedFonts.add(font)
  return font
}

/** Font data already checked here: a project is normalized far more often than it is loaded. */
const checkedFonts = new WeakSet<TextFontData>()

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

function checkedGlyph({ advance, path }: Record<string, unknown>): TextFontGlyph | null {
  if (typeof advance !== 'number' || !Number.isFinite(advance) || typeof path !== 'string' || !PATH_PATTERN.test(path)) return null
  return { advance, path }
}

function checkedWords(words: unknown, forms: unknown): Pick<TextFontData, 'words' | 'forms'> {
  if (!isRecord(words) || !isRecord(forms)) return {}
  const shapes = Object.fromEntries(Object.entries(forms).flatMap(([id, form]): [string, TextFontGlyph][] => {
    const glyph = isRecord(form) ? checkedGlyph(form) : null
    return glyph ? [[id, glyph]] : []
  }))
  const isPiece = (piece: unknown): piece is TextFontWordPiece => (
    Array.isArray(piece) && piece.length === 5 && typeof piece[0] === 'string' && typeof piece[1] === 'string' && Object.hasOwn(shapes, piece[1])
    && piece.slice(2).every((entry) => typeof entry === 'number' && Number.isFinite(entry))
  )
  const usable = Object.entries(words).filter((entry): entry is [string, TextFontWordPiece[]] => (
    Array.isArray(entry[1]) && entry[1].length > 0 && entry[1].every(isPiece)
  ))
  return usable.length > 0 ? { words: Object.fromEntries(usable), forms: shapes } : {}
}

/** Font data as a file carries it, checked. Undefined when it cannot draw anything. */
export function normalizeTextFontData(value: unknown): TextFontData | undefined {
  if (!isRecord(value) || !isRecord(value.glyphs)) return undefined
  if (checkedFonts.has(value as unknown as TextFontData)) return value as unknown as TextFontData
  const { id, name, capHeight } = value
  if (typeof id !== 'string' || typeof capHeight !== 'number' || !(capHeight > 0) || !Number.isFinite(capHeight)) return undefined
  const glyphs: Record<string, TextFontGlyph> = {}
  for (const [char, glyph] of Object.entries(value.glyphs)) {
    if ([...char].length !== 1 || !isRecord(glyph)) continue
    const checked = checkedGlyph(glyph)
    if (checked) glyphs[char] = checked
  }
  if (Object.keys(glyphs).length === 0) return undefined
  const kerning = Object.fromEntries(
    Object.entries(isRecord(value.kerning) ? value.kerning : {})
      .filter((entry): entry is [string, number] => typeof entry[1] === 'number' && Number.isFinite(entry[1])),
  )
  return buildTextFontData({ id, name: typeof name === 'string' ? name : id, capHeight, glyphs, kerning, ...checkedWords(value.words, value.forms) })
}
