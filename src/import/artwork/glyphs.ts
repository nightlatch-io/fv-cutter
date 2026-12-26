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

/** Glyph outlines from the font formats found inside EPS files: Type 1, CFF and TrueType. */

import type { SketchProfile } from '../../types/project'
import { identityMatrix, type AffineMatrix2D } from '../normalize'
import { OutlineBuilder, applyMatrix } from './artwork'

export interface GlyphOutline {
  /** In the font's own units, y up. */
  subpaths: SketchProfile[]
  width: number
}

/** A font that needs no PostScript to draw: glyphs by name, as `scale` times text-size units. */
export interface OutlineFont {
  scale: number
  glyph: (name: string) => GlyphOutline | null
  names: () => string[]
  /** The glyph name for each character code, when the font brings one. */
  encoding: string[] | null
}

const STANDARD_NAMES = ('.notdef space exclam quotedbl numbersign dollar percent ampersand quoteright parenleft parenright asterisk plus comma '
  + 'hyphen period slash zero one two three four five six seven eight nine colon semicolon less equal greater question at '
  + 'A B C D E F G H I J K L M N O P Q R S T U V W X Y Z bracketleft backslash bracketright asciicircum underscore quoteleft '
  + 'a b c d e f g h i j k l m n o p q r s t u v w x y z braceleft bar braceright asciitilde exclamdown cent sterling fraction '
  + 'yen florin section currency quotesingle quotedblleft guillemotleft guilsinglleft guilsinglright fi fl endash dagger '
  + 'daggerdbl periodcentered paragraph bullet quotesinglbase quotedblbase quotedblright guillemotright ellipsis perthousand '
  + 'questiondown grave acute circumflex tilde macron breve dotaccent dieresis ring cedilla hungarumlaut ogonek caron emdash '
  + 'AE ordfeminine Lslash Oslash OE ordmasculine ae dotlessi lslash oslash oe germandbls onesuperior logicalnot mu trademark '
  + 'Eth onehalf plusminus Thorn onequarter divide brokenbar degree thorn threequarters twosuperior registered minus eth '
  + 'multiply threesuperior copyright Aacute Acircumflex Adieresis Agrave Aring Atilde Ccedilla Eacute Ecircumflex Edieresis '
  + 'Egrave Iacute Icircumflex Idieresis Igrave Ntilde Oacute Ocircumflex Odieresis Ograve Otilde Scaron Uacute Ucircumflex '
  + 'Udieresis Ugrave Yacute Ydieresis Zcaron aacute acircumflex adieresis agrave aring atilde ccedilla eacute ecircumflex '
  + 'edieresis egrave iacute icircumflex idieresis igrave ntilde oacute ocircumflex odieresis ograve otilde scaron uacute '
  + 'ucircumflex udieresis ugrave yacute ydieresis zcaron').split(' ')
/** CFF predefines this many names; the ones above 228 belong to rarely used expert fonts. */
const CFF_STANDARD_STRINGS = 391

function encodingOf(ranges: [number, string[]][]): string[] {
  const out = new Array<string>(256).fill('.notdef')
  for (const [first, names] of ranges) names.forEach((name, i) => { out[first + i] = name })
  return out
}

export const STANDARD_ENCODING = encodingOf([
  [32, STANDARD_NAMES.slice(1, 96)], [161, STANDARD_NAMES.slice(96, 111)], [177, STANDARD_NAMES.slice(111, 115)],
  [182, STANDARD_NAMES.slice(115, 123)], [191, STANDARD_NAMES.slice(123, 124)], [193, STANDARD_NAMES.slice(124, 132)],
  [202, STANDARD_NAMES.slice(132, 134)], [205, STANDARD_NAMES.slice(134, 138)], [225, ['AE']], [227, ['ordfeminine']],
  [232, STANDARD_NAMES.slice(140, 144)], [241, ['ae']], [245, ['dotlessi']], [248, STANDARD_NAMES.slice(146, 150)],
])

const LATIN_UPPER = ('space exclamdown cent sterling currency yen brokenbar section dieresis copyright ordfeminine guillemotleft logicalnot '
  + 'hyphen registered macron degree plusminus twosuperior threesuperior acute mu paragraph periodcentered cedilla onesuperior '
  + 'ordmasculine guillemotright onequarter onehalf threequarters questiondown Agrave Aacute Acircumflex Atilde Adieresis Aring '
  + 'AE Ccedilla Egrave Eacute Ecircumflex Edieresis Igrave Iacute Icircumflex Idieresis Eth Ntilde Ograve Oacute Ocircumflex '
  + 'Otilde Odieresis multiply Oslash Ugrave Uacute Ucircumflex Udieresis Yacute Thorn germandbls agrave aacute acircumflex '
  + 'atilde adieresis aring ae ccedilla egrave eacute ecircumflex edieresis igrave iacute icircumflex idieresis eth ntilde '
  + 'ograve oacute ocircumflex otilde odieresis divide oslash ugrave uacute ucircumflex udieresis yacute thorn ydieresis').split(' ')

export const LATIN1_ENCODING = encodingOf([
  [32, STANDARD_NAMES.slice(1, 96)], [45, ['minus']],
  [144, ['dotlessi', 'grave', 'acute', 'circumflex', 'tilde', 'macron', 'breve', 'dotaccent', 'dieresis']], [154, ['ring', 'cedilla']],
  [157, ['hungarumlaut', 'ogonek', 'caron']], [160, LATIN_UPPER],
])

const UNICODE = new Map<string, number>([
  ...LATIN_UPPER.map((name, i): [string, number] => [name, 160 + i]),
  ...STANDARD_NAMES.slice(1, 96).map((name, i): [string, number] => [name, 32 + i]),
  ['quoteright', 0x2019], ['quoteleft', 0x2018], ['quotesingle', 39], ['grave', 96], ['minus', 0x2212], ['fraction', 0x2044],
  ['florin', 0x192], ['quotedblleft', 0x201c], ['quotedblright', 0x201d], ['guilsinglleft', 0x2039], ['guilsinglright', 0x203a],
  ['fi', 0xfb01], ['fl', 0xfb02], ['endash', 0x2013], ['emdash', 0x2014], ['dagger', 0x2020], ['daggerdbl', 0x2021],
  ['bullet', 0x2022], ['quotesinglbase', 0x201a], ['quotedblbase', 0x201e], ['ellipsis', 0x2026], ['perthousand', 0x2030],
  ['circumflex', 0x2c6], ['tilde', 0x2dc], ['breve', 0x2d8], ['dotaccent', 0x2d9], ['ring', 0x2da], ['hungarumlaut', 0x2dd],
  ['ogonek', 0x2db], ['caron', 0x2c7], ['Lslash', 0x141], ['lslash', 0x142], ['OE', 0x152], ['oe', 0x153], ['dotlessi', 0x131],
  ['trademark', 0x2122], ['Scaron', 0x160], ['scaron', 0x161], ['Zcaron', 0x17d], ['zcaron', 0x17e], ['Ydieresis', 0x178], ['Euro', 0x20ac],
])

export function unicodeOf(glyphName: string): number | null {
  const known = UNICODE.get(glyphName)
  if (known !== undefined) return known
  const hex = /^(?:uni|u)([0-9A-F]{4,6})$/.exec(glyphName)
  return hex ? parseInt(hex[1], 16) : null
}

/** Adobe's font scrambling, for the private part of a Type 1 font (key 55665) and its glyphs (4330). */
export function decrypt(bytes: Uint8Array, key: number, skip: number): Uint8Array {
  const out = new Uint8Array(bytes.length)
  let r = key
  for (let i = 0; i < bytes.length; i += 1) {
    out[i] = bytes[i] ^ (r >> 8)
    r = ((bytes[i] + r) * 52845 + 22719) & 0xffff
  }
  return out.subarray(skip)
}

/** The pen of a glyph program, which only ever moves by steps. */
class Pen {
  readonly path = new OutlineBuilder()
  x = 0
  y = 0

  move(dx: number, dy: number): void {
    this.path.close()
    this.path.moveTo({ x: this.x += dx, y: this.y += dy })
  }

  line(dx: number, dy: number): void {
    this.path.lineTo({ x: this.x += dx, y: this.y += dy })
  }

  curve(dx1: number, dy1: number, dx2: number, dy2: number, dx3: number, dy3: number): void {
    const a = { x: this.x + dx1, y: this.y + dy1 }
    const b = { x: a.x + dx2, y: a.y + dy2 }
    this.x = b.x + dx3
    this.y = b.y + dy3
    this.path.curveTo(a, b, { x: this.x, y: this.y })
  }
}

const MAX_CALLS = 10

/** Runs a decrypted Type 1 glyph program. `standard` gives the glyphs that accented letters are put together from. */
export function type1Glyph(
  program: Uint8Array,
  subrs: (index: number) => Uint8Array | null,
  standard: (code: number) => Uint8Array | null,
): GlyphOutline {
  const pen = new Pen()
  let width = 0
  let bearing = 0
  let stack: number[] = []
  const passed: number[] = []
  let flex: number[] | null = null

  const run = (code: Uint8Array, depth: number): boolean => {
    let i = 0
    while (i < code.length) {
      const b = code[i]
      i += 1
      if (b >= 32) {
        if (b <= 246) stack.push(b - 139)
        else if (b <= 250) stack.push((b - 247) * 256 + code[i++] + 108)
        else if (b <= 254) stack.push(-(b - 251) * 256 - code[i++] - 108)
        else {
          stack.push((code[i] << 24) | (code[i + 1] << 16) | (code[i + 2] << 8) | code[i + 3])
          i += 4
        }
        continue
      }
      const s = stack
      const at = (n: number): number => s[n] ?? 0
      const move = (dx: number, dy: number): void => {
        if (flex) flex.push(dx, dy)
        else pen.move(dx, dy)
      }
      switch (b) {
        case 4: move(0, at(0)); stack = []; break
        case 5: pen.line(at(0), at(1)); stack = []; break
        case 6: pen.line(at(0), 0); stack = []; break
        case 7: pen.line(0, at(0)); stack = []; break
        case 8: pen.curve(at(0), at(1), at(2), at(3), at(4), at(5)); stack = []; break
        case 9: pen.path.close(); stack = []; break
        case 10: {
          const sub = subrs(stack.pop() ?? -1)
          if (sub && depth < MAX_CALLS && run(sub, depth + 1)) return true
          break
        }
        case 11: return false
        case 13: pen.x = bearing = at(0); width = at(1); stack = []; break
        case 14: return true
        case 21: move(at(0), at(1)); stack = []; break
        case 22: move(at(0), 0); stack = []; break
        case 30: pen.curve(0, at(0), at(1), at(2), at(3), 0); stack = []; break
        case 31: pen.curve(at(0), 0, at(1), at(2), 0, at(3)); stack = []; break
        case 12: {
          const e = code[i]
          i += 1
          if (e === 12) {
            const divisor = stack.pop() ?? 1
            stack.push((stack.pop() ?? 0) / divisor)
          } else if (e === 6) {
            // An accented letter: a base letter and an accent, both from the standard encoding.
            const [asb, adx, ady, base, accent] = [at(0), at(1), at(2), at(3), at(4)]
            stack = []
            const letter = standard(base)
            const mark = standard(accent)
            const start = bearing
            const letterWidth = width
            if (letter) run(letter, depth + 1)
            pen.path.close()
            if (mark) {
              const glyph = type1Glyph(mark, subrs, standard)
              const shift: AffineMatrix2D = { ...identityMatrix(), e: start - asb + adx, f: ady }
              pen.path.append(moveOutline(glyph.subpaths, shift))
            }
            width = letterWidth
            return true
          } else if (e === 7) {
            pen.x = bearing = at(0)
            pen.y = at(1)
            width = at(2)
            stack = []
          } else if (e === 16) {
            const number = stack.pop() ?? 0
            const count = stack.pop() ?? 0
            const values = count > 0 ? stack.splice(-count) : []
            if (number === 1) flex = []
            else if (number === 0 && flex && flex.length >= 14) {
              // Seven steps: to the middle, then the six points of two curves.
              const f = flex
              flex = null
              pen.curve(f[0] + f[2], f[1] + f[3], f[4], f[5], f[6], f[7])
              pen.curve(f[8], f[9], f[10], f[11], f[12], f[13])
              passed.push(values[2] ?? 0, values[1] ?? 0)
            } else if (number === 3) passed.push(3)
            else if (number !== 2) passed.push(...values.reverse())
          } else if (e === 17) stack.push(passed.pop() ?? 0)
          // After a flex the pen is already at the point it names.
          else stack = []
          break
        }
        default: stack = []
      }
    }
    return false
  }

  run(program, 0)
  pen.path.close()
  return { subpaths: pen.path.subpaths, width }
}

export function moveOutline(subpaths: readonly SketchProfile[], m: AffineMatrix2D): SketchProfile[] {
  const at = (p: { x: number; y: number }) => applyMatrix(m, p.x, p.y)
  return subpaths.map((subpath) => ({
    start: at(subpath.start),
    closed: subpath.closed,
    segments: subpath.segments.map((s) => (s.type === 'bezier'
      ? { type: 'bezier', control1: at(s.control1), control2: at(s.control2), to: at(s.to) }
      : { type: 'line', to: at(s.to) })),
  }))
}

// ── CFF ────────────────────────────────────────────────────────────────

type CffDict = Map<number, number[]>

class CffReader {
  readonly bytes: Uint8Array

  constructor(bytes: Uint8Array) {
    this.bytes = bytes
  }

  uint(at: number, size: number): number {
    let value = 0
    for (let i = 0; i < size; i += 1) value = value * 256 + (this.bytes[at + i] ?? 0)
    return value
  }

  index(at: number): { items: Uint8Array[]; end: number } {
    const count = this.uint(at, 2)
    if (count === 0) return { items: [], end: at + 2 }
    const size = this.bytes[at + 2]
    const base = at + 2 + (count + 1) * size
    const offset = (i: number): number => base + this.uint(at + 3 + i * size, size)
    const items = Array.from({ length: count }, (_, i) => this.bytes.subarray(offset(i), offset(i + 1)))
    return { items, end: offset(count) }
  }
}

function cffDict(bytes: Uint8Array): CffDict {
  const out: CffDict = new Map()
  let operands: number[] = []
  let i = 0
  while (i < bytes.length) {
    const b = bytes[i]
    i += 1
    if (b <= 21) {
      out.set(b === 12 ? 1200 + bytes[i++] : b, operands)
      operands = []
    } else if (b === 28) {
      operands.push(((bytes[i] << 8) | bytes[i + 1]) << 16 >> 16)
      i += 2
    } else if (b === 29) {
      operands.push((bytes[i] << 24) | (bytes[i + 1] << 16) | (bytes[i + 2] << 8) | bytes[i + 3])
      i += 4
    } else if (b === 30) {
      let text = ''
      for (let done = false; !done && i < bytes.length; i += 1) {
        for (const nibble of [bytes[i] >> 4, bytes[i] & 15]) {
          if (nibble === 15) { done = true; break }
          text += ['0', '1', '2', '3', '4', '5', '6', '7', '8', '9', '.', 'E', 'E-', '', '-'][nibble]
        }
      }
      operands.push(Number(text))
    } else if (b <= 246) operands.push(b - 139)
    else if (b <= 250) operands.push((b - 247) * 256 + bytes[i++] + 108)
    else operands.push(-(b - 251) * 256 - bytes[i++] - 108)
  }
  return out
}

function type2Glyph(program: Uint8Array, globals: Uint8Array[], locals: Uint8Array[], nominal: number, normal: number): GlyphOutline {
  const pen = new Pen()
  let stack: number[] = []
  let hints = 0
  let width = normal
  let first = true
  const biased = (subs: Uint8Array[], n: number): Uint8Array | undefined => subs[n + (subs.length < 1240 ? 107 : subs.length < 33900 ? 1131 : 32768)]
  /** The first command of a glyph may carry its width as one extra number. */
  const start = (extra: boolean): void => {
    if (first && extra) width = nominal + (stack.shift() ?? 0)
    first = false
  }

  const run = (code: Uint8Array, depth: number): boolean => {
    let i = 0
    while (i < code.length) {
      const b = code[i]
      i += 1
      if (b === 28) {
        stack.push(((code[i] << 8) | code[i + 1]) << 16 >> 16)
        i += 2
        continue
      }
      if (b >= 32) {
        if (b <= 246) stack.push(b - 139)
        else if (b <= 250) stack.push((b - 247) * 256 + code[i++] + 108)
        else if (b <= 254) stack.push(-(b - 251) * 256 - code[i++] - 108)
        else {
          stack.push(((code[i] << 24) | (code[i + 1] << 16) | (code[i + 2] << 8) | code[i + 3]) / 65536)
          i += 4
        }
        continue
      }
      const at = (n: number): number => stack[n] ?? 0
      switch (b) {
        case 1: case 3: case 18: case 23:
          start(stack.length % 2 === 1)
          hints += stack.length >> 1
          stack = []
          break
        case 19: case 20:
          start(stack.length % 2 === 1)
          hints += stack.length >> 1
          i += (hints + 7) >> 3
          stack = []
          break
        case 21: start(stack.length > 2); pen.move(at(0), at(1)); stack = []; break
        case 22: start(stack.length > 1); pen.move(at(0), 0); stack = []; break
        case 4: start(stack.length > 1); pen.move(0, at(0)); stack = []; break
        case 5: for (let k = 0; k + 1 < stack.length; k += 2) pen.line(at(k), at(k + 1)); stack = []; break
        case 6: case 7:
          stack.forEach((d, k) => { if ((k % 2 === 0) === (b === 6)) pen.line(d, 0); else pen.line(0, d) })
          stack = []
          break
        case 8: case 24: case 25: {
          let k = 0
          if (b === 25) for (; k + 7 < stack.length; k += 2) pen.line(at(k), at(k + 1))
          for (; k + 5 < stack.length; k += 6) pen.curve(at(k), at(k + 1), at(k + 2), at(k + 3), at(k + 4), at(k + 5))
          if (b === 24) pen.line(at(k), at(k + 1))
          stack = []
          break
        }
        case 26: case 27: {
          let k = stack.length % 4 === 0 ? 0 : 1
          let side = k ? at(0) : 0
          for (; k + 3 < stack.length; k += 4) {
            if (b === 26) pen.curve(side, at(k), at(k + 1), at(k + 2), 0, at(k + 3))
            else pen.curve(at(k), side, at(k + 1), at(k + 2), at(k + 3), 0)
            side = 0
          }
          stack = []
          break
        }
        case 30: case 31: {
          let across = b === 31
          for (let k = 0; k + 3 < stack.length; k += 4) {
            const last = stack.length - k === 5 ? at(k + 4) : 0
            if (across) pen.curve(at(k), 0, at(k + 1), at(k + 2), last, at(k + 3))
            else pen.curve(0, at(k), at(k + 1), at(k + 2), at(k + 3), last)
            across = !across
          }
          stack = []
          break
        }
        case 10: case 29: {
          const sub = biased(b === 10 ? locals : globals, stack.pop() ?? 0)
          if (sub && depth < MAX_CALLS && run(sub, depth + 1)) return true
          break
        }
        case 11: return false
        case 14: start(stack.length === 1 || stack.length === 5); return true
        case 12: {
          const e = code[i]
          i += 1
          if (e === 35) {
            pen.curve(at(0), at(1), at(2), at(3), at(4), at(5))
            pen.curve(at(6), at(7), at(8), at(9), at(10), at(11))
          } else if (e === 34) {
            pen.curve(at(0), 0, at(1), at(2), at(3), 0)
            pen.curve(at(4), 0, at(5), -at(2), at(6), 0)
          } else if (e === 36) {
            pen.curve(at(0), at(1), at(2), at(3), at(4), 0)
            pen.curve(at(5), 0, at(6), at(7), at(8), -(at(1) + at(3) + at(7)))
          } else if (e === 37) {
            const dx = at(0) + at(2) + at(4) + at(6) + at(8)
            const dy = at(1) + at(3) + at(5) + at(7) + at(9)
            pen.curve(at(0), at(1), at(2), at(3), at(4), at(5))
            if (Math.abs(dx) > Math.abs(dy)) pen.curve(at(6), at(7), at(8), at(9), at(10), -dy)
            else pen.curve(at(6), at(7), at(8), at(9), -dx, at(10))
          }
          stack = []
          break
        }
        default: stack = []
      }
    }
    return false
  }

  run(program, 0)
  pen.path.close()
  return { subpaths: pen.path.subpaths, width }
}

/** A CFF font set's first font; fonts keyed by number instead of name are not read. */
export function readCff(bytes: Uint8Array): OutlineFont | null {
  const cff = new CffReader(bytes)
  const names = cff.index(bytes[2])
  const tops = cff.index(names.end)
  const strings = cff.index(tops.end)
  const globals = cff.index(strings.end).items
  if (tops.items.length === 0) return null
  const top = cffDict(tops.items[0])
  const programs = cff.index(top.get(17)?.[0] ?? 0).items
  if (top.has(1230) || programs.length === 0) return null

  const decoder = new TextDecoder('latin1')
  const nameOf = (sid: number): string => (sid < CFF_STANDARD_STRINGS
    ? STANDARD_NAMES[sid] ?? `.sid${sid}`
    : decoder.decode(strings.items[sid - CFF_STANDARD_STRINGS] ?? new Uint8Array()))
  const glyphNames = ['.notdef']
  const charset = top.get(15)?.[0] ?? 0
  if (charset <= 2) for (let gid = 1; gid < programs.length; gid += 1) glyphNames.push(nameOf(gid))
  else {
    const format = bytes[charset]
    for (let at = charset + 1; glyphNames.length < programs.length && at < bytes.length;) {
      const sid = cff.uint(at, 2)
      const more = format === 0 ? 0 : cff.uint(at + 2, format)
      for (let k = 0; k <= more; k += 1) glyphNames.push(nameOf(sid + k))
      at += 2 + format
    }
  }

  const [privateSize = 0, privateAt = 0] = top.get(18) ?? []
  const own = cffDict(bytes.subarray(privateAt, privateAt + privateSize))
  const subrsAt = own.get(19)?.[0]
  const locals = subrsAt ? cff.index(privateAt + subrsAt).items : []
  const normal = own.get(20)?.[0] ?? 0
  const nominal = own.get(21)?.[0] ?? 0

  let encoding: string[] | null = null
  const encodingAt = top.get(16)?.[0] ?? 0
  if (encodingAt > 1) {
    encoding = new Array<string>(256).fill('.notdef')
    const format = bytes[encodingAt] & 127
    const count = bytes[encodingAt + 1]
    let gid = 1
    for (let k = 0; k < count; k += 1) {
      const code = bytes[encodingAt + 2 + k * (format + 1)]
      const more = format === 0 ? 0 : bytes[encodingAt + 3 + k * 2]
      for (let n = 0; n <= more; n += 1) encoding[code + n] = glyphNames[gid++] ?? '.notdef'
    }
  }

  const byName = new Map(glyphNames.map((name, gid) => [name, gid]))
  return {
    scale: top.get(1207)?.[0] ?? 0.001,
    names: () => glyphNames,
    encoding,
    glyph: (name) => {
      const gid = byName.get(name)
      return gid === undefined ? null : type2Glyph(programs[gid], globals, locals, nominal, normal)
    },
  }
}

// ── TrueType ───────────────────────────────────────────────────────────

export interface TrueTypeFont {
  unitsPerEm: number
  glyph: (gid: number) => GlyphOutline
  gidOf: (unicode: number) => number
}

export function readTrueType(bytes: Uint8Array): TrueTypeFont | null {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength)
  const tables = new Map<string, number>()
  if (bytes.length < 12) return null
  for (let i = 0; i < view.getUint16(4); i += 1) {
    const at = 12 + i * 16
    tables.set(String.fromCharCode(...bytes.subarray(at, at + 4)), view.getUint32(at + 8))
  }
  const [head, loca, glyf] = ['head', 'loca', 'glyf'].map((name) => tables.get(name))
  if (head === undefined || loca === undefined || glyf === undefined) return null
  const unitsPerEm = view.getUint16(head + 18) || 1000
  const longOffsets = view.getInt16(head + 50) === 1
  const hhea = tables.get('hhea')
  const hmtx = tables.get('hmtx')
  const metrics = hhea === undefined ? 0 : view.getUint16(hhea + 34)
  const offsetOf = (gid: number): number => glyf + (longOffsets ? view.getUint32(loca + gid * 4) : view.getUint16(loca + gid * 2) * 2)

  const contours = (gid: number, depth: number): SketchProfile[] => {
    const start = offsetOf(gid)
    if (offsetOf(gid + 1) <= start) return []
    const count = view.getInt16(start)
    let at = start + 10
    if (count < 0) {
      const out: SketchProfile[] = []
      for (let more = depth < MAX_CALLS; more;) {
        const flags = view.getUint16(at)
        const part = view.getUint16(at + 2)
        at += 4
        const words = (flags & 1) !== 0
        const placed = (flags & 2) !== 0
        const e = words ? view.getInt16(at) : view.getInt8(at)
        const f = words ? view.getInt16(at + 2) : view.getInt8(at + 1)
        at += words ? 4 : 2
        const m: AffineMatrix2D = { ...identityMatrix(), e: placed ? e : 0, f: placed ? f : 0 }
        const fraction = (): number => {
          at += 2
          return view.getInt16(at - 2) / 16384
        }
        if (flags & 8) m.a = m.d = fraction()
        else if (flags & 64) {
          m.a = fraction()
          m.d = fraction()
        } else if (flags & 128) {
          m.a = fraction()
          m.b = fraction()
          m.c = fraction()
          m.d = fraction()
        }
        out.push(...moveOutline(contours(part, depth + 1), m))
        more = (flags & 32) !== 0
      }
      return out
    }
    const ends = Array.from({ length: count }, (_, i) => view.getUint16(at + i * 2))
    const points = count > 0 ? ends[count - 1] + 1 : 0
    at += count * 2
    at += 2 + view.getUint16(at)
    const flags: number[] = []
    while (flags.length < points) {
      const flag = view.getUint8(at++)
      flags.push(flag)
      if (flag & 8) for (let n = view.getUint8(at++); n > 0; n -= 1) flags.push(flag)
    }
    const axis = (short: number, same: number): number[] => {
      let value = 0
      return flags.slice(0, points).map((flag) => {
        if (flag & short) value += (flag & same ? 1 : -1) * view.getUint8(at++)
        else if (!(flag & same)) {
          value += view.getInt16(at)
          at += 2
        }
        return value
      })
    }
    const xs = axis(2, 16)
    const ys = axis(4, 32)
    const path = new OutlineBuilder()
    let first = 0
    for (const last of ends) {
      const ring = Array.from({ length: last - first + 1 }, (_, i) => ({ x: xs[first + i], y: ys[first + i], on: (flags[first + i] & 1) !== 0 }))
      first = last + 1
      if (ring.length < 2) continue
      const middle = (a: typeof ring[number], b: typeof ring[number]) => ({ x: (a.x + b.x) / 2, y: (a.y + b.y) / 2, on: true })
      const begin = ring.findIndex((p) => p.on)
      const loop = begin >= 0 ? [...ring.slice(begin), ...ring.slice(0, begin)] : [middle(ring[ring.length - 1], ring[0]), ...ring]
      loop.push(loop[0])
      let pen = loop[0]
      path.moveTo({ x: pen.x, y: pen.y })
      for (let i = 1; i < loop.length; i += 1) {
        const p = loop[i]
        if (p.on) path.lineTo({ x: p.x, y: p.y })
        else {
          const next = loop[i + 1]
          const to = next.on ? next : middle(p, next)
          path.curveTo(
            { x: pen.x + (p.x - pen.x) * 2 / 3, y: pen.y + (p.y - pen.y) * 2 / 3 },
            { x: to.x + (p.x - to.x) * 2 / 3, y: to.y + (p.y - to.y) * 2 / 3 },
            { x: to.x, y: to.y },
          )
          if (next.on) i += 1
          pen = to
          continue
        }
        pen = p
      }
      path.close()
    }
    return path.subpaths
  }

  const gidOf = (unicode: number): number => {
    const cmap = tables.get('cmap')
    if (cmap === undefined) return 0
    for (let i = 0; i < view.getUint16(cmap + 2); i += 1) {
      const at = cmap + view.getUint32(cmap + 8 + i * 8)
      if (view.getUint16(at) !== 4) continue
      const span = view.getUint16(at + 6)
      for (let k = 0; k < span; k += 2) {
        if (view.getUint16(at + 14 + k) < unicode) continue
        const low = view.getUint16(at + 16 + span + k)
        if (low > unicode) break
        const delta = view.getUint16(at + 16 + span * 2 + k)
        const rangeAt = at + 16 + span * 3 + k
        const range = view.getUint16(rangeAt)
        if (range === 0) return (unicode + delta) & 0xffff
        const gid = view.getUint16(rangeAt + range + (unicode - low) * 2)
        return gid === 0 ? 0 : (gid + delta) & 0xffff
      }
    }
    return 0
  }

  return {
    unitsPerEm,
    gidOf,
    glyph: (gid) => ({
      subpaths: contours(gid, 0),
      width: hmtx === undefined || metrics === 0 ? 0 : view.getUint16(hmtx + Math.min(gid, metrics - 1) * 4),
    }),
  }
}
