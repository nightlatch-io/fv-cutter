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

/** Stand-ins for the fonts a file names without carrying them, shipped with pdf.js. */

import { LATIN1_ENCODING, STANDARD_ENCODING, readCff, readTrueType, unicodeOf, type OutlineFont } from './glyphs'

/** Loads one of pdf.js's standard font files by name, or one of its picture decoders. */
export type LoadArtworkFont = (fileName: string) => Promise<Uint8Array>

/** The closest of the shipped fonts, going by the name alone. */
export function standInFontFile(fontName: string): string {
  const name = fontName.toLowerCase()
  if (/symbol/.test(name)) return 'FoxitSymbol.pfb'
  if (/dingbats/.test(name)) return 'FoxitDingbats.pfb'
  const bold = /bold|black|heavy|demi/.test(name)
  const italic = /italic|oblique/.test(name)
  const style = `${bold ? 'Bold' : ''}${italic ? 'Italic' : ''}`
  if (/courier|mono|typewriter|fixed/.test(name)) return `FoxitFixed${style}.pfb`
  if (/times|roman|serif|garamond|palatino|bookman|schoolbook|georgia|minion|caslon|baskerville|bodoni/.test(name) && !/sans/.test(name)) {
    return `FoxitSerif${style}.pfb`
  }
  return `LiberationSans-${style || 'Regular'}.ttf`
}

export function readStandInFont(fileName: string, bytes: Uint8Array): OutlineFont | null {
  if (!fileName.endsWith('.ttf')) {
    const font = readCff(bytes)
    return font && { ...font, encoding: font.encoding ?? STANDARD_ENCODING }
  }
  const font = readTrueType(bytes)
  if (!font) return null
  return {
    scale: 1 / font.unitsPerEm,
    encoding: STANDARD_ENCODING,
    names: () => [...new Set([...STANDARD_ENCODING, ...LATIN1_ENCODING])],
    glyph: (name) => {
      const unicode = unicodeOf(name)
      const gid = unicode === null ? 0 : font.gidOf(unicode)
      return gid === 0 ? null : font.glyph(gid)
    },
  }
}
