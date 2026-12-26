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

/** PostScript's commands for fonts and text. */

import type { SketchProfile } from '../../../types/project'
import { identityMatrix, multiplyMatrix, type AffineMatrix2D } from '../../normalize'
import { applyMatrix } from '../artwork'
import { STANDARD_ENCODING, decrypt, moveOutline, readCff, readTrueType, type1Glyph, type GlyphOutline, type OutlineFont, type TrueTypeFont } from '../glyphs'
import { fromValues, toArray } from './graphics'
import type { Interpreter, Operators } from './interpreter'
import {
  MARK, PsArray, PsDict, PsError, PsName, PsOutlineFont, PsString, keyOf, type PsValue,
} from './objects'

const OUTLINES = '.outlines'
const CHARSTRING_KEY = 4330

export function encodingArray(names: readonly string[]): PsArray {
  return new PsArray(names.map((name) => new PsName(name)))
}

function outlineFontDict(name: string, font: OutlineFont): PsDict {
  return new PsDict([
    ['FontName', new PsName(name)], ['FontType', 1], ['PaintType', 0],
    ['FontMatrix', new PsArray([font.scale, 0, 0, font.scale, 0, 0])],
    ['FontBBox', new PsArray([0, 0, 0, 0])],
    ['Encoding', encodingArray(font.encoding ?? STANDARD_ENCODING)],
    ['CharStrings', new PsDict(font.names().map((glyph): [string, PsValue] => [glyph, 0]))],
    ['FontInfo', new PsDict()], ['Private', new PsDict()],
    [OUTLINES, new PsOutlineFont(font)],
  ])
}

function findFont(ps: Interpreter): void {
  const key = ps.pop()
  if (key instanceof PsDict) {
    ps.push(key)
    return
  }
  const known = ps.lookUp(ps.fonts, key)
  if (known !== undefined) {
    ps.push(known)
    return
  }
  const name = key instanceof PsName ? key.name : key instanceof PsString ? key.text : ''
  const font = ps.options.standIn(name)
  if (!font) throw new PsError('invalidfont', name)
  const dict = outlineFontDict(name, font)
  ps.fonts.set(name, dict)
  ps.push(dict)
}

function resized(font: PsDict, m: AffineMatrix2D): PsDict {
  const copy = new PsDict()
  for (const [key, value] of font.map) copy.map.set(key, value)
  const own = font.get('FontMatrix')
  copy.set('FontMatrix', new PsArray(toArray(multiplyMatrix(m, own instanceof PsArray ? fromValues(own.list()) : identityMatrix()))))
  return copy
}

/** A size, or a matrix that also stretches or slants. */
function sizeMatrix(value: PsValue): AffineMatrix2D {
  if (typeof value === 'number') return { ...identityMatrix(), a: value, d: value }
  if (value instanceof PsArray) return fromValues(value.list())
  throw new PsError('typecheck')
}

const trueTypes = new WeakMap<PsDict, { font: TrueTypeFont | null }>()

function trueTypeOf(font: PsDict, strings: PsDict): TrueTypeFont | null {
  const known = trueTypes.get(strings)
  if (known) return known.font
  const sfnts = font.get('sfnts')
  const parts = sfnts instanceof PsArray ? sfnts.list().filter((part) => part instanceof PsString) : []
  const bytes = new Uint8Array(parts.reduce((sum, part) => sum + part.bytes.length, 0))
  let at = 0
  for (const part of parts) {
    // Strings of odd length end in a filler byte.
    const data = part.bytes.length % 2 === 1 ? part.bytes.subarray(0, -1) : part.bytes
    bytes.set(data, at)
    at += data.length
  }
  const read = readTrueType(bytes)
  trueTypes.set(strings, { font: read })
  return read
}

/** The outline of one glyph, or null when this font draws with a program or does not have it. */
function glyphOf(font: PsDict, name: string): GlyphOutline | null {
  const shipped = font.get(OUTLINES)
  if (shipped instanceof PsOutlineFont) return shipped.font.glyph(name)
  const strings = font.get('CharStrings')
  if (!(strings instanceof PsDict)) return null
  const program = strings.get(name) ?? strings.get('.notdef')
  if (typeof program === 'number') {
    const trueType = trueTypeOf(font, strings)
    if (!trueType) return null
    const { subpaths, width } = trueType.glyph(program)
    const scale = 1 / trueType.unitsPerEm
    return { subpaths: moveOutline(subpaths, { ...identityMatrix(), a: scale, d: scale }), width: width * scale }
  }
  if (!(program instanceof PsString)) return null
  const hidden = font.get('Private')
  const skip = hidden instanceof PsDict ? Number(hidden.get('lenIV') ?? 4) : 4
  const open = (value: PsValue | undefined): Uint8Array | null => {
    if (!(value instanceof PsString)) return null
    return skip < 0 ? value.bytes : decrypt(value.bytes, CHARSTRING_KEY, skip)
  }
  const subrs = hidden instanceof PsDict ? hidden.get('Subrs') : null
  return type1Glyph(
    open(program) ?? new Uint8Array(),
    (index) => (subrs instanceof PsArray && index >= 0 && index < subrs.length ? open(subrs.get(index)) : null),
    (code) => open(strings.get(STANDARD_ENCODING[code])),
  )
}

/** Runs the program that draws a character of a Type 3 font, and gives its width in the font's units. */
function drawnGlyph(ps: Interpreter, font: PsDict, code: number, name: string, matrix: AffineMatrix2D): { x: number; y: number } {
  const build = font.get('BuildGlyph') ?? font.get('BuildChar')
  if (build === undefined) return { x: 0, y: 0 }
  const { graphics } = ps
  const before = ps.charWidth
  ps.charWidth = { x: 0, y: 0 }
  graphics.save()
  const { depth } = graphics
  graphics.newPath()
  graphics.state.matrix = matrix
  ps.push(font, font.get('BuildGlyph') !== undefined ? new PsName(name) : code)
  try {
    ps.guarded(build)
  } finally {
    graphics.restoreTo(depth)
  }
  const width = ps.charWidth
  ps.charWidth = before
  return width
}

interface ShowOptions {
  /** Extra movement for each character. */
  each?: (code: number, index: number) => { x: number; y: number }
  /** Replaces the font's own widths. */
  advance?: (index: number) => { x: number; y: number }
  between?: (code: number, next: number) => void
  /** Adds the letters to the path instead of drawing them. */
  toPath?: boolean
}

function currentFont(ps: Interpreter): PsDict {
  const { font } = ps.graphics.state
  if (!font) throw new PsError('invalidfont')
  return font
}

/** Draws one character at the pen and moves the pen on. */
function showCharacter(ps: Interpreter, code: number, name: string, index: number, options: ShowOptions): void {
  const { graphics } = ps
  const font = currentFont(ps)
  const own = font.get('FontMatrix')
  const fontMatrix = own instanceof PsArray ? fromValues(own.list()) : { ...identityMatrix(), a: 0.001, d: 0.001 }
  const { matrix } = graphics.state
  const pen = graphics.state.path.pen
  if (!pen) throw new PsError('nocurrentpoint')
  const linear = multiplyMatrix({ ...matrix, e: 0, f: 0 }, fontMatrix)
  const placed = { ...linear, e: linear.e + pen.x, f: linear.f + pen.y }

  let width = { x: 0, y: 0 }
  const type = font.get('FontType')
  if (type === 0) ps.options.recorder.note('text-missing')
  else if (type === 3) {
    const { drawing } = graphics
    if (options.toPath) graphics.drawing = false
    width = drawnGlyph(ps, font, code, name, placed)
    graphics.drawing = drawing
  } else {
    const glyph = glyphOf(font, name)
    if (!glyph) ps.options.recorder.note('text-missing')
    else {
      width = { x: glyph.width, y: 0 }
      const subpaths: SketchProfile[] = moveOutline(glyph.subpaths, placed)
      if (options.toPath) graphics.state.path.append(subpaths)
      else graphics.paint('text', subpaths, font.get('PaintType') !== 2, font.get('PaintType') === 2)
      if (graphics.drawing && font.get(OUTLINES) instanceof PsOutlineFont && glyph.subpaths.length > 0 && font.get('.embedded') === undefined) {
        ps.options.recorder.note('font-replaced')
      }
    }
  }

  const moved = applyMatrix({ ...fontMatrix, e: 0, f: 0 }, width.x, width.y)
  const step = options.advance ? options.advance(index) : moved
  const extra = options.each?.(code, index) ?? { x: 0, y: 0 }
  const by = applyMatrix({ ...matrix, e: 0, f: 0 }, step.x + extra.x, step.y + extra.y)
  const to = { x: pen.x + by.x, y: pen.y + by.y }
  const { path } = graphics.state
  if (options.toPath) path.pen = to
  else {
    if (path.subpaths.length > 0 && path.subpaths[path.subpaths.length - 1].segments.length === 0) path.subpaths.pop()
    path.moveTo(to)
  }
}

function show(ps: Interpreter, text: PsString, options: ShowOptions = {}): void {
  const codes = [...text.bytes]
  codes.forEach((code, index) => {
    const encoding = currentFont(ps).get('Encoding')
    const entry = encoding instanceof PsArray && code < encoding.length ? encoding.get(code) : null
    showCharacter(ps, code, entry instanceof PsName ? entry.name : '.notdef', index, options)
    if (options.between && index + 1 < codes.length) options.between(code, codes[index + 1])
  })
}

function textWidth(ps: Interpreter): void {
  const text = ps.string()
  const { graphics } = ps
  const { drawing } = graphics
  graphics.save()
  const { depth } = graphics
  graphics.drawing = false
  try {
    graphics.newPath()
    graphics.moveTo(0, 0)
    show(ps, text)
    const end = graphics.pen()
    ps.push(end.x, end.y)
  } finally {
    graphics.drawing = drawing
    graphics.restoreTo(depth)
  }
}

/** `xshow` and its relatives, where the program gives the place of every letter. */
const placedShow = (perLetter: number, step: (values: number[], i: number) => { x: number; y: number }): ((ps: Interpreter) => void) => (ps) => {
  const values = ps.array().list().map(Number)
  if (values.length % perLetter !== 0) throw new PsError('rangecheck')
  show(ps, ps.string(), { advance: (i) => step(values, i) })
}

/** The font data Illustrator embeds: a CFF font as raw bytes behind the command. */
function startData(ps: Interpreter): void {
  const length = ps.number()
  const name = ps.name()
  const file = ps.files[ps.files.length - 1]
  const font = file ? readCff(file.take(length).slice()) : null
  if (font) {
    const dict = outlineFontDict(name, font)
    dict.set('.embedded', true)
    ps.fonts.set(name, dict)
  }
  // The command also ends the font set it belongs to.
  if (ps.dicts.length > 3) ps.dicts.pop()
}

/** The tables of a character map come as `n begin… values end…`; only their length has to be known. */
const beginTable = (ps: Interpreter): void => {
  ps.pop()
  ps.push(MARK)
}
const endTable = (ps: Interpreter): void => { ps.toMark() }

export const fontOperators: Operators = {
  begincmap: () => {},
  endcmap: () => {},
  usecmap: (ps) => { ps.pop() },
  usefont: (ps) => { ps.pop() },
  begincodespacerange: beginTable,
  endcodespacerange: endTable,
  begincidrange: beginTable,
  endcidrange: endTable,
  begincidchar: beginTable,
  endcidchar: endTable,
  beginbfrange: beginTable,
  endbfrange: endTable,
  beginbfchar: beginTable,
  endbfchar: endTable,
  beginnotdefrange: beginTable,
  endnotdefrange: endTable,

  findfont: findFont,
  definefont: (ps) => {
    const font = ps.dict()
    const key = ps.pop()
    ps.fonts.map.set(keyOf(key), font)
    if (!font.map.has('FID')) font.set('FID', new PsDict())
    ps.push(font)
  },
  undefinefont: (ps) => { ps.fonts.map.delete(keyOf(ps.pop())) },
  composefont: (ps) => { ps.pop(); ps.pop(); ps.push(new PsDict([['FontType', 0], ['FontName', ps.pop()]])) },
  scalefont: (ps) => { const size = sizeMatrix(ps.number()); ps.push(resized(ps.dict(), size)) },
  makefont: (ps) => { const m = sizeMatrix(ps.pop()); ps.push(resized(ps.dict(), m)) },
  selectfont: (ps) => { const m = sizeMatrix(ps.pop()); findFont(ps); ps.graphics.state.font = resized(ps.dict(), m) },
  setfont: (ps) => { ps.graphics.state.font = ps.dict() },
  currentfont: (ps) => ps.push(ps.graphics.state.font ?? new PsDict()),
  rootfont: (ps) => ps.push(ps.graphics.state.font ?? new PsDict()),

  show: (ps) => show(ps, ps.string()),
  ashow: (ps) => { const text = ps.string(); const [x, y] = ps.numbers(2); show(ps, text, { each: () => ({ x, y }) }) },
  widthshow: (ps) => {
    const text = ps.string()
    const [x, y, wide] = ps.numbers(3)
    show(ps, text, { each: (code) => (code === wide ? { x, y } : { x: 0, y: 0 }) })
  },
  awidthshow: (ps) => {
    const text = ps.string()
    const [wx, wy, wide, x, y] = ps.numbers(5)
    show(ps, text, { each: (code) => (code === wide ? { x: x + wx, y: y + wy } : { x, y }) })
  },
  kshow: (ps) => {
    const text = ps.string()
    const between = ps.pop()
    show(ps, text, { between: (code, next) => { ps.push(code, next); ps.guarded(between) } })
  },
  xshow: placedShow(1, (values, i) => ({ x: values[i] ?? 0, y: 0 })),
  yshow: placedShow(1, (values, i) => ({ x: 0, y: values[i] ?? 0 })),
  xyshow: placedShow(2, (values, i) => ({ x: values[i * 2] ?? 0, y: values[i * 2 + 1] ?? 0 })),
  glyphshow: (ps) => showCharacter(ps, 0, ps.name(), 0, {}),
  cshow: (ps) => {
    const text = ps.string()
    const body = ps.pop()
    for (const code of text.bytes) {
      ps.push(new PsString(Uint8Array.of(code)))
      textWidth(ps)
      const [x, y] = ps.numbers(2)
      ps.push(code, x, y)
      if (!ps.loop(body)) return
    }
  },
  charpath: (ps) => { ps.boolean(); show(ps, ps.string(), { toPath: true }) },
  stringwidth: textWidth,
  setcharwidth: (ps) => { const [x, y] = ps.numbers(2); ps.charWidth = { x, y } },
  setcachedevice: (ps) => { const [x, y] = ps.numbers(6); ps.charWidth = { x, y } },
  setcachedevice2: (ps) => { const [x, y] = ps.numbers(10); ps.charWidth = { x, y } },
  setcachelimit: (ps) => { ps.pop() },
  setcacheparams: (ps) => { ps.toMark() },
  currentcacheparams: (ps) => ps.push(ps.system.get('mark') ?? null, 0, 0),
  cachestatus: (ps) => ps.push(0, 0, 0, 0, 0, 0, 0),

  StartData: startData,
  addglyph: (ps) => { ps.pop(); ps.pop(); ps.pop() },
}
