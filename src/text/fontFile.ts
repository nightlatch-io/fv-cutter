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
 * Reads the user's font files: TrueType and OpenType (also inside WOFF files and
 * collections), and SVG fonts, which is how most single-line engraving fonts come.
 * Letters are stored one by one; words the font joins or changes are stored whole beside them.
 */

import type { Point, TextFontData, TextFontGlyph, TextFontStyle, TextFontWordPiece } from '../types/project'
import { profileVertices } from '../types/project'
import { parsePathProfiles } from '../import/svg'
import { buildTextFontData, contourArea, flattenGlyphPath } from './fontGlyphs'

export const FONT_FILE_EXTENSIONS = ['ttf', 'otf', 'ttc', 'otc', 'woff', 'woff2', 'svg'] as const

export interface UserFont {
  /** PostScript name. */
  id: string
  name: string
  /** `skeleton` for a single-line font, which engraves strokes instead of outlines. */
  style: TextFontStyle
  has: (char: string) => boolean
  /** The letters of `text`, ready to store with a run. Null when the font has none of them. */
  dataFor: (text: string) => TextFontData | null
}

/** One face, before it is known whether it draws outlines or single lines. */
interface FontFace {
  id: string
  name: string
  capHeight: number
  glyph: (char: string) => TextFontGlyph | null
  kerning: (left: string, right: string) => number
  /** The font's own way to draw a word, where that is not letter by letter. */
  word?: (word: string) => { pieces: TextFontWordPiece[]; forms: Record<string, TextFontGlyph> } | null
}

/** Straight letters: drawn as single lines they enclose nothing, as outlines they always do. */
const STRAIGHT_LETTERS = ['H', 'T', 'I', 'X', 'l', '-']
const FALLBACK_CAP_SHARE = 0.7

function number(value: number): string {
  return String(Number(value.toFixed(2)))
}

function pathTop(path: string): number {
  return Math.max(0, ...flattenGlyphPath(path, 1).flatMap(({ points }) => points.map((point) => point.y)))
}

function isSingleLine(face: FontFace): boolean {
  const areas = STRAIGHT_LETTERS.flatMap((char) => {
    const path = face.glyph(char)?.path
    if (!path) return []
    const contours = flattenGlyphPath(path, 1)
    return contours.length > 0 ? [Math.max(...contours.map(({ points }) => Math.abs(contourArea(points))))] : []
  })
  const empty = areas.filter((area) => area < face.capHeight * face.capHeight * 1e-4).length
  return empty > 0 && empty * 2 > areas.length
}

/**
 * A stroke as a TrueType font has to store it, back to the line it stands for.
 * Such fonts can only hold closed shapes, so a stroke either runs out and back
 * over itself or is closed by a line that was never meant to be cut.
 */
function openStroke(points: Point[], capHeight: number): Point[] {
  const near = capHeight * 0.002
  const same = (a: Point, b: Point) => Math.hypot(a.x - b.x, a.y - b.y) <= near
  const open = points.length > 2 && same(points[0], points[points.length - 1]) ? points.slice(0, -1) : points
  const half = Math.floor(open.length / 2)
  const returns = open.length > 2
    && open.length % 2 === 0
    && open.slice(1, half).every((point, index) => same(point, open[open.length - 1 - index]))
  if (returns) return open.slice(0, half + 1)
  const gap = Math.hypot(open[0].x - open[open.length - 1].x, open[0].y - open[open.length - 1].y)
  return open.length > 3 && gap <= capHeight * 0.02 ? [...open, open[0]] : open
}

function strokePath(path: string, capHeight: number): string {
  return flattenGlyphPath(path, capHeight * 0.0005)
    .map(({ points, closed }) => (closed ? openStroke(points, capHeight) : points))
    .filter((points) => points.length > 1)
    .map((points) => points.map(({ x, y }, index) => `${index ? 'L' : 'M'}${number(x)} ${number(y)}`).join(''))
    .join('')
}

function userFont(face: FontFace): UserFont {
  const style: TextFontStyle = isSingleLine(face) ? 'skeleton' : 'outline'
  const glyphs = new Map<string, TextFontGlyph | null>()
  const pairs = new Map<string, number>()
  const glyph = (char: string): TextFontGlyph | null => {
    const known = glyphs.get(char)
    if (known !== undefined) return known
    const read = face.glyph(char)
    const usable = read && style === 'skeleton' ? { ...read, path: strokePath(read.path, face.capHeight) } : read
    glyphs.set(char, usable)
    return usable
  }
  const kern = (left: string, right: string): number => {
    const known = pairs.get(left + right)
    if (known !== undefined) return known
    const value = face.kerning(left, right)
    pairs.set(left + right, value)
    return value
  }
  return {
    id: face.id,
    name: face.name,
    style,
    has: (char) => glyph(char) !== null,
    dataFor: (text) => {
      const chars = [...text]
      const used: Record<string, TextFontGlyph> = {}
      for (const char of [...new Set([...chars, ' '])].sort()) {
        const found = glyph(char)
        if (found) used[char] = found
      }
      if (!Object.values(used).some(({ path }) => path)) return null
      const kerning: Record<string, number> = {}
      chars.slice(1).forEach((right, index) => {
        const left = chars[index]
        if (!Object.hasOwn(used, left) || !Object.hasOwn(used, right)) return
        const value = kern(left, right)
        if (value) kerning[left + right] = value
      })
      const words: Record<string, TextFontWordPiece[]> = {}
      const forms: Record<string, TextFontGlyph> = {}
      for (const word of new Set(text.split(/\s+/).filter(Boolean))) {
        const shaped = face.word?.(word)
        if (!shaped) continue
        words[word] = shaped.pieces
        for (const [id, form] of Object.entries(shaped.forms)) forms[id] = style === 'skeleton' ? { ...form, path: strokePath(form.path, face.capHeight) } : form
      }
      return buildTextFontData({
        id: face.id, name: face.name, capHeight: face.capHeight, glyphs: used, kerning,
        ...(Object.keys(words).length > 0 ? { words, forms } : {}),
      })
    },
  }
}

/** A font known only from the letters stored with a run: enough to edit it, not to add new letters. */
export function storedUserFont(data: TextFontData, style: TextFontStyle): UserFont {
  return {
    id: data.id,
    name: data.name,
    style,
    has: (char) => Object.hasOwn(data.glyphs, char),
    dataFor: () => data,
  }
}

interface FontkitGlyph {
  id: number
  codePoints: number[]
  advanceWidth: number
  path: { commands: Array<{ command: string; args: number[] }> }
}

/** The parts of fontkit used here; its own type file leaves some of them out. */
interface FontkitFont {
  postscriptName: string | null
  fullName: string | null
  unitsPerEm: number
  capHeight: number
  hasGlyphForCodePoint: (codePoint: number) => boolean
  glyphForCodePoint: (codePoint: number) => FontkitGlyph
  layout: (text: string, features?: Record<string, boolean>) => { glyphs: FontkitGlyph[]; positions: Array<{ xAdvance: number; xOffset: number; yOffset: number }> }
}

const PATH_COMMANDS: Record<string, string> = {
  moveTo: 'M', lineTo: 'L', quadraticCurveTo: 'Q', bezierCurveTo: 'C', closePath: 'Z',
}
/** Swaps that would replace letters while a pair's spacing is measured. */
const PLAIN_LETTERS = { liga: false, clig: false, calt: false, dlig: false }

function storedGlyph(read: FontkitGlyph): TextFontGlyph {
  return {
    advance: read.advanceWidth,
    path: read.path.commands
      .map(({ command, args }) => (PATH_COMMANDS[command] ?? '') + args.map(number).join(' '))
      .join(''),
  }
}

function openTypeFace(font: FontkitFont, fallbackName: string): FontFace {
  const glyph = (char: string): TextFontGlyph | null => {
    const codePoint = char.codePointAt(0)!
    if (!font.hasGlyphForCodePoint(codePoint)) return null
    return storedGlyph(font.glyphForCodePoint(codePoint))
  }
  const measured = pathTop(glyph('H')?.path ?? '') || pathTop(glyph('X')?.path ?? '')
  // A stated capital height is trusted unless it is absent or plainly wrong.
  const stated = font.capHeight
  const capHeight = stated > font.unitsPerEm * 0.3 && stated < font.unitsPerEm * 1.5
    ? stated
    : measured || font.unitsPerEm * FALLBACK_CAP_SHARE
  const name = font.fullName || font.postscriptName || fallbackName
  return {
    id: font.postscriptName || name,
    name,
    capHeight,
    glyph,
    kerning: (left, right) => {
      const run = font.layout(left + right, PLAIN_LETTERS)
      if (run.positions.length !== 2) return 0
      const plain = font.glyphForCodePoint(left.codePointAt(0)!).advanceWidth
      return Number((run.positions[0].xAdvance - plain).toFixed(2))
    },
    word: (word) => {
      const chars = [...word]
      const plain = chars.map((char) => char.codePointAt(0)!)
      if (chars.length < 2 || !plain.every((code) => font.hasGlyphForCodePoint(code))) return null
      const run = font.layout(word)
      const usual = run.glyphs.length === chars.length
        && run.glyphs.every((glyph, index) => glyph.id === font.glyphForCodePoint(plain[index]).id)
        && run.positions.every(({ xOffset, yOffset }) => !xOffset && !yOffset)
      if (usual) return null
      const round = (value: number): number => Number(value.toFixed(2))
      return {
        pieces: run.glyphs.map((glyph, index) => {
          const { xAdvance, xOffset, yOffset } = run.positions[index]
          return [String.fromCodePoint(...glyph.codePoints), String(glyph.id), round(xAdvance), round(xOffset), round(yOffset)]
        }),
        forms: Object.fromEntries(run.glyphs.map((glyph) => [String(glyph.id), storedGlyph(glyph)])),
      }
    },
  }
}

function svgFace(element: Element, fallbackName: string): FontFace {
  const faceElement = element.querySelector('font-face')
  const attribute = (source: Element | null, key: string): number => Number.parseFloat(source?.getAttribute(key) ?? '')
  const defaultAdvance = attribute(element, 'horiz-adv-x') || 0
  const glyphs = new Map<string, TextFontGlyph>()
  const charsByName = new Map<string, string>()
  for (const entry of element.querySelectorAll('glyph')) {
    const char = entry.getAttribute('unicode') ?? ''
    if ([...char].length !== 1 || glyphs.has(char)) continue
    const advance = attribute(entry, 'horiz-adv-x')
    glyphs.set(char, {
      advance: Number.isFinite(advance) ? advance : defaultAdvance,
      path: svgGlyphPath(entry.getAttribute('d') ?? ''),
    })
    const glyphName = entry.getAttribute('glyph-name')
    if (glyphName) charsByName.set(glyphName, char)
  }

  const kerning = new Map<string, number>()
  for (const entry of element.querySelectorAll('hkern')) {
    const side = (index: 1 | 2): string[] => [
      ...(entry.getAttribute(`u${index}`) ?? '').split(/,(?=.)/),
      ...(entry.getAttribute(`g${index}`) ?? '').split(',').map((glyphName) => charsByName.get(glyphName.trim()) ?? ''),
    ].filter((char) => [...char].length === 1)
    const amount = attribute(entry, 'k')
    if (!Number.isFinite(amount)) continue
    for (const left of side(1)) for (const right of side(2)) kerning.set(left + right, -amount)
  }

  const unitsPerEm = attribute(faceElement, 'units-per-em') || 1000
  const name = faceElement?.getAttribute('font-family') || element.getAttribute('id') || fallbackName
  return {
    id: element.getAttribute('id') || name,
    name,
    capHeight: attribute(faceElement, 'cap-height')
      || pathTop(glyphs.get('H')?.path ?? '')
      || unitsPerEm * FALLBACK_CAP_SHARE,
    glyph: (char) => glyphs.get(char) ?? null,
    kerning: (left, right) => kerning.get(left + right) ?? 0,
  }
}

function svgGlyphPath(data: string): string {
  if (!data.trim()) return ''
  const at = (point: Point) => `${number(point.x)} ${number(point.y)}`
  return parsePathProfiles(data, false).filter((profile) => profile.segments.length > 0).map((profile) => {
    const segments = profile.segments.map((segment) => (
      segment.type === 'bezier'
        ? `C${at(segment.control1)} ${at(segment.control2)} ${at(segment.to)}`
        : `L${at(segment.to)}`
    ))
    // Explicitly returned to the start: the closing line is part of the drawing.
    return `M${at(profileVertices(profile)[0])}${segments.join('')}`
  }).join('')
}

function isSvg(bytes: Uint8Array): boolean {
  return /^[\s\uFEFF]*</.test(new TextDecoder().decode(bytes.subarray(0, 64)))
}

/** Every face in a font file. Throws when the file is not a font this can read. */
export async function readFontFile(bytes: Uint8Array, fileName: string): Promise<UserFont[]> {
  const fallbackName = fileName.replace(/\.[^.]+$/, '')
  let faces: FontFace[]
  if (isSvg(bytes)) {
    const document = new DOMParser().parseFromString(new TextDecoder().decode(bytes), 'image/svg+xml')
    faces = [...document.querySelectorAll('font')].map((element) => svgFace(element, fallbackName))
  } else {
    const { default: fontkit } = await import('@pdf-lib/fontkit')
    const opened = fontkit.create(bytes) as unknown as FontkitFont & { fonts?: FontkitFont[] }
    faces = (opened.fonts ?? [opened]).map((font) => openTypeFace(font, fallbackName))
  }
  const fonts = faces.filter((face) => face.capHeight > 0).map(userFont)
  if (fonts.length === 0) throw new Error(`${fileName} holds no letters`)
  return fonts
}
