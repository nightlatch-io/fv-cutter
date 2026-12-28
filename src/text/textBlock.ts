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
 * Lays letters out in lines: aligned runs of several lines, and boxes that pick
 * the letter height and the line breaks themselves. Works on unit letters, so
 * one layout serves every size.
 */

import type { TextAlign, TextBoxSettings, TextLineSettings } from '../types/project'
import { uniteContours, type UnitContour, type UnitGlyph, type WordPiece } from './fontGlyphs'

/** Where the letters come from. Distances are in units of the letter height. */
export interface BlockLetters {
  glyph: (char: string) => UnitGlyph | null
  kerning: (left: string, right: string) => number
  /** Space after every letter, on top of its own advance. */
  letterSpacing: number
  /** A word drawn as a whole, or null to set it letter by letter. */
  word?: (word: string) => WordPiece[] | null
  /** Extra space after the character at this place in the text. */
  gap?: (place: number) => number
}

export interface PlacedContour extends UnitContour {
  glyphIndex: number
  glyphChar: string
}

export interface TextBlock {
  /** Contours in project units, y down. */
  contours: PlacedContour[]
  /** Letter height the block is drawn at. */
  size: number
}

export interface TextBlockRequest {
  text: string
  size: number
  lines: TextLineSettings
  box: (TextBoxSettings & { width: number; height: number }) | null
}

interface Extent { minX: number; maxX: number; minY: number; maxY: number }
interface PlacedGlyph { char: string; x: number; y: number; glyph: UnitGlyph }
interface Line { glyphs: PlacedGlyph[]; extent: Extent | null }

/** Normal distance between baselines, in letter heights. */
export const LINE_PITCH = 1.6
const FIT_STEPS = 40

const extents = new WeakMap<UnitGlyph, Extent | null>()

function glyphExtent(glyph: UnitGlyph): Extent | null {
  const known = extents.get(glyph)
  if (known !== undefined) return known
  let extent: Extent | null = null
  for (const { points } of glyph.contours) {
    for (const { x, y } of points) {
      extent = extent
        ? {
          minX: Math.min(extent.minX, x), maxX: Math.max(extent.maxX, x),
          minY: Math.min(extent.minY, y), maxY: Math.max(extent.maxY, y),
        }
        : { minX: x, maxX: x, minY: y, maxY: y }
    }
  }
  extents.set(glyph, extent)
  return extent
}

/** A character and its place in the whole text. */
interface Letter { char: string; place: number }

function setLine(run: readonly Letter[], letters: BlockLetters): Line {
  const glyphs: PlacedGlyph[] = []
  let extent = null as Extent | null
  let x = 0
  let previous: string | null = null
  const put = (char: string, glyph: UnitGlyph, dx: number, dy: number, after: number): void => {
    glyphs.push({ char, x: x + dx, y: dy, glyph })
    const own = glyphExtent(glyph)
    if (own) {
      extent = {
        minX: Math.min(extent?.minX ?? Infinity, own.minX + x + dx),
        maxX: Math.max(extent?.maxX ?? -Infinity, own.maxX + x + dx),
        minY: Math.min(extent?.minY ?? Infinity, own.minY + dy),
        maxY: Math.max(extent?.maxY ?? -Infinity, own.maxY + dy),
      }
    }
    x += glyph.advance + letters.letterSpacing + after
  }
  for (let index = 0; index < run.length; index += 1) {
    const { char, place } = run[index]
    const startsWord = letters.word && char !== ' ' && (index === 0 || run[index - 1].char === ' ')
    if (startsWord) {
      let end = index
      while (end < run.length && run[end].char !== ' ') end += 1
      const word = run.slice(index, end)
      // A gap set by hand parts the letters it is between.
      const parted = word.slice(0, -1).some((letter) => letters.gap?.(letter.place))
      const pieces = parted ? null : letters.word!(word.map((letter) => letter.char).join(''))
      if (pieces) {
        pieces.forEach((piece, i) => put(piece.letters, piece.glyph, piece.x, piece.y, i === pieces.length - 1 ? letters.gap?.(run[end - 1].place) ?? 0 : 0))
        previous = null
        index = end - 1
        continue
      }
    }
    const glyph = letters.glyph(char)
    if (!glyph) {
      previous = null
      continue
    }
    if (previous !== null) x += letters.kerning(previous, char)
    put(char, glyph, 0, 0, letters.gap?.(place) ?? 0)
    previous = char
  }
  return { glyphs, extent }
}

function lineWidth(line: Line): number {
  return line.extent ? line.extent.maxX - line.extent.minX : 0
}

function wordsOf(run: readonly Letter[]): Letter[][] {
  const words: Letter[][] = []
  let word: Letter[] = []
  for (const letter of [...run, { char: ' ', place: -1 }]) {
    if (!/\s/.test(letter.char)) word.push(letter)
    else if (word.length > 0) {
      words.push(word)
      word = []
    }
  }
  return words
}

/** Break paragraphs at spaces so no line is wider than `width`, unless one word is. */
function wrapLines(paragraphs: Letter[][], letters: BlockLetters, width: number): Line[] {
  return paragraphs.flatMap((paragraph) => {
    const lines: Line[] = []
    let run: Letter[] = []
    let line = setLine([], letters)
    for (const word of wordsOf(paragraph)) {
      const longerRun = run.length > 0 ? [...run, { char: ' ', place: -1 }, ...word] : word
      const longer = setLine(longerRun, letters)
      if (run.length > 0 && lineWidth(longer) > width) {
        lines.push(line)
        run = word
        line = setLine(word, letters)
      } else {
        run = longerRun
        line = longer
      }
    }
    return [...lines, line]
  })
}

/** Ink of all lines, measured from the first baseline. Lines are aligned later, so only widths count. */
function blockExtent(lines: Line[], pitch: number): { width: number; minY: number; maxY: number } | null {
  let width = 0
  let minY = Infinity
  let maxY = -Infinity
  lines.forEach((line, index) => {
    if (!line.extent) return
    width = Math.max(width, lineWidth(line))
    minY = Math.min(minY, line.extent.minY + index * pitch)
    maxY = Math.max(maxY, line.extent.maxY + index * pitch)
  })
  return minY <= maxY ? { width, minY, maxY } : null
}

function alignShare(align: TextAlign | TextBoxSettings['verticalAlign']): number {
  if (align === 'left' || align === 'top') return 0
  return align === 'right' || align === 'bottom' ? 1 : 0.5
}

/** Largest letter height whose lines stay inside the box, and those lines. */
function fitToBox(
  paragraphs: Letter[][],
  letters: BlockLetters,
  pitch: number,
  width: number,
  height: number,
): { size: number; lines: Line[] } | null {
  // Someone who typed line breaks chose the lines; only unbroken text is broken here.
  const typed = paragraphs.length > 1 ? paragraphs.map((text) => setLine(text, letters)) : null
  const attempt = (size: number): Line[] | null => {
    const lines = typed ?? wrapLines(paragraphs, letters, width / size)
    const extent = blockExtent(lines, pitch)
    return extent && extent.width * size <= width * (1 + 1e-9) && (extent.maxY - extent.minY) * size <= height * (1 + 1e-9)
      ? lines
      : null
  }
  // Short letters such as "ace" may grow past the box height, a lone dash not without end.
  let high = height * 2
  let best: { size: number; lines: Line[] } | null = null
  let low = 0
  for (let step = 0; step < FIT_STEPS; step += 1) {
    const size = step === 0 ? high : (low + high) / 2
    const lines = attempt(size)
    if (lines) {
      best = { size, lines }
      low = size
      if (step === 0) break
    } else {
      high = size
    }
  }
  return best
}

export function layoutTextBlock(request: TextBlockRequest, letters: BlockLetters): TextBlock | null {
  const pitch = (LINE_PITCH * request.lines.spacing) / 100
  const paragraphs: Letter[][] = [[]]
  ;[...request.text].forEach((char, place) => {
    if (char === '\n') paragraphs.push([])
    else paragraphs[paragraphs.length - 1].push({ char, place })
  })
  const { box } = request
  // A margin that leaves no room would hide the text, so it stops short of that.
  const margin = box ? Math.min(box.margin, Math.min(box.width, box.height) * 0.45) : 0

  if (request.lines.vertical) return stackLetters(request, paragraphs, letters, margin)

  const fitted = box
    ? fitToBox(paragraphs, letters, pitch, box.width - margin * 2, box.height - margin * 2)
    : { size: request.size, lines: paragraphs.map((text) => setLine(text, letters)) }
  const extent = fitted && blockExtent(fitted.lines, pitch)
  if (!fitted || !extent) return null

  const { size, lines } = fitted
  const areaWidth = box ? box.width - margin * 2 : extent.width * size
  const spareHeight = box ? box.height - margin * 2 - (extent.maxY - extent.minY) * size : 0
  const top = margin + spareHeight * alignShare(box?.verticalAlign ?? 'top') - extent.minY * size
  const share = alignShare(request.lines.align)
  const areaHeight = box ? box.height - margin * 2 : 0
  const textHeight = (extent.maxY - extent.minY) * size
  // Letters grow in one direction only; room between them is shared out evenly.
  const wide = box?.stretchX === 'letters' && extent.width > 0 ? areaWidth / (extent.width * size) : 1
  const tall = box?.stretchY === 'letters' && textHeight > 0 ? areaHeight / textHeight : 1
  const between = box?.stretchY === 'spacing' && lines.length > 1 ? (areaHeight - textHeight) / (lines.length - 1) : 0
  const originY = tall !== 1 || between > 0 ? margin - extent.minY * size * tall : top

  let glyphIndex = 0
  const contours = lines.flatMap((line, lineIndex) => {
    const width = lineWidth(line) * size * wide
    const last = line.glyphs.length - 1
    const apart = box?.stretchX === 'spacing' && last > 0 ? (areaWidth - width) / last : 0
    const left = margin + (apart ? 0 : (areaWidth - width) * share) - (line.extent?.minX ?? 0) * size * wide
    const baseline = originY + lineIndex * (pitch * size * tall + between)
    return line.glyphs.flatMap(({ char, x, y, glyph }, index) => {
      glyphIndex += 1
      return glyph.contours.map(({ points, hole }): PlacedContour => ({
        points: points.map((point) => ({ x: left + (x + point.x) * size * wide + apart * index, y: baseline + (y + point.y) * size * tall })),
        hole,
        glyphIndex,
        glyphChar: char,
      }))
    })
  })
  return { contours, size }
}

/** Normal distance between letters that stand under each other, in letter heights. */
const STACK_PITCH = 1.3

/** Every line as a column, the first one on the left. */
function stackLetters({ size, lines, box }: TextBlockRequest, paragraphs: Letter[][], letters: BlockLetters, margin: number): TextBlock | null {
  const placed: PlacedContour[] = []
  let glyphIndex = 0
  const pitch = STACK_PITCH + letters.letterSpacing
  const longest = Math.max(...paragraphs.map((paragraph) => paragraph.length))
  paragraphs.forEach((paragraph, column) => {
    const center = (column * LINE_PITCH * lines.spacing) / 100
    let y = (longest - paragraph.length) * pitch * alignShare(lines.align)
    for (const { char, place } of paragraph) {
      const glyph = letters.glyph(char)
      const own = glyph && glyphExtent(glyph)
      if (glyph && own) {
        glyphIndex += 1
        const dx = center - (own.minX + own.maxX) / 2
        const at = y
        placed.push(...glyph.contours.map(({ points, hole }) => ({
          points: points.map((point) => ({ x: point.x + dx, y: point.y + at })), hole, glyphIndex, glyphChar: char,
        })))
      }
      y += pitch + (letters.gap?.(place) ?? 0)
    }
  })
  if (placed.length === 0) return null
  const extent = groupExtent(placed)
  const [width, height] = [extent.maxX - extent.minX, extent.maxY - extent.minY]
  const area = box ? { width: box.width - margin * 2, height: box.height - margin * 2 } : null
  const scale = area ? Math.min(area.width / Math.max(width, 1e-9), area.height / Math.max(height, 1e-9)) : size
  const wide = area && box?.stretchX ? area.width / (width * scale) : 1
  const tall = area && box?.stretchY ? area.height / (height * scale) : 1
  const left = margin + (area ? (area.width - width * scale * wide) / 2 : 0)
  const top = margin + (area ? (area.height - height * scale * tall) * alignShare(box!.verticalAlign) : 0)
  return {
    size: scale,
    contours: placed.map((contour) => ({
      ...contour,
      points: contour.points.map(({ x, y }) => ({ x: left + (x - extent.minX) * scale * wide, y: top + (y - extent.minY) * scale * tall })),
    })),
  }
}

/** A box's text as fixed lines at the size the box gave them, so it can follow a curve. */
export function linesFromBox(request: TextBlockRequest, letters: BlockLetters): { text: string; size: number } | null {
  const { box, lines } = request
  if (!box || lines.vertical) return null
  const margin = Math.min(box.margin, Math.min(box.width, box.height) * 0.45)
  const paragraphs = request.text.split('\n').map((paragraph) => [...paragraph].map((char): Letter => ({ char, place: -1 })))
  const fitted = fitToBox(paragraphs, letters, (LINE_PITCH * lines.spacing) / 100, box.width - margin * 2, box.height - margin * 2)
  if (!fitted) return null
  return { size: fitted.size, text: fitted.lines.map((line) => line.glyphs.map(({ char }) => char).join('')).join('\n') }
}

interface Group { contours: PlacedContour[]; extent: Extent }

function groupExtent(contours: PlacedContour[]): Extent {
  return contours.reduce<Extent>((extent, { points }) => points.reduce((acc, { x, y }) => ({
    minX: Math.min(acc.minX, x), maxX: Math.max(acc.maxX, x),
    minY: Math.min(acc.minY, y), maxY: Math.max(acc.maxY, y),
  }), extent), { minX: Infinity, maxX: -Infinity, minY: Infinity, maxY: -Infinity })
}

/**
 * Join letters that overlap, as script letters do, into one outline. Letters
 * that only stand close keep their own contours and their own glyph index.
 */
export function joinOverlappingLetters(contours: PlacedContour[], size: number): PlacedContour[] {
  const byGlyph = new Map<number, PlacedContour[]>()
  for (const contour of contours) {
    const group = byGlyph.get(contour.glyphIndex)
    if (group) group.push(contour)
    else byGlyph.set(contour.glyphIndex, [contour])
  }

  const joined: Group[] = []
  for (const own of byGlyph.values()) {
    let group: Group = { contours: own, extent: groupExtent(own) }
    // A letter may bridge two groups that did not touch, so it meets every one.
    for (let index = joined.length - 1; index >= 0; index -= 1) {
      const other = joined[index]
      const apart = other.extent.maxX < group.extent.minX || group.extent.maxX < other.extent.minX
        || other.extent.maxY < group.extent.minY || group.extent.maxY < other.extent.minY
      if (apart) continue
      const united = uniteContours([...other.contours, ...group.contours].map(({ points }) => points), size)
      const outers = (list: readonly UnitContour[]) => list.filter(({ hole }) => !hole).length
      if (outers(united) >= outers(other.contours) + outers(group.contours)) continue
      const { glyphIndex, glyphChar } = other.contours[0]
      const merged = united.map((contour) => ({ ...contour, glyphIndex, glyphChar }))
      group = { contours: merged, extent: groupExtent(merged) }
      joined.splice(index, 1)
    }
    joined.push(group)
  }
  return joined.flatMap((group) => group.contours)
}
