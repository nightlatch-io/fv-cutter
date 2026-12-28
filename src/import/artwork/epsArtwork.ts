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

/** EPS files and the Illustrator files from before it saved PDF: the page size, then the program. */

import type { AffineMatrix2D } from '../normalize'
import { ArtworkError, ArtworkRecorder, type Artwork } from './artwork'
import { readStandInFont, standInFontFile, type LoadArtworkFont } from './artworkFonts'
import type { OutlineFont } from './glyphs'
import type { DecodeJpeg } from './postscript/filters'
import { Interpreter, PsQuit } from './postscript/interpreter'
import { PsFile } from './postscript/objects'

class FontNeeded extends Error {
  readonly fileName: string

  constructor(fileName: string) {
    super(fileName)
    this.fileName = fileName
  }
}

/** A file with a preview picture for old programs says in its first bytes where the PostScript is. */
export function withoutPreview(bytes: Uint8Array): Uint8Array {
  if (bytes.length < 30 || bytes[0] !== 0xc5 || bytes[1] !== 0xd0 || bytes[2] !== 0xd3 || bytes[3] !== 0xc6) return bytes
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength)
  const start = view.getUint32(4, true)
  return bytes.subarray(start, start + view.getUint32(8, true))
}

async function jpegDecoder(): Promise<DecodeJpeg> {
  const { JpegImage } = await import('pdfjs-dist/legacy/image_decoders/pdf.image_decoders.mjs')
  return (file) => {
    const image = new JpegImage()
    image.parse(file)
    // Like PDF, a program says itself when its inks are stored the other way round.
    return Uint8Array.from(image.getData({ width: image.width, height: image.height, isSourcePDF: true }))
  }
}

const LETTER = [0, 0, 612, 792]

/** The page as the file states it, the exact one before the rounded one. */
function pageBox(text: string): number[] {
  for (const key of ['HiResBoundingBox', 'ExactBoundingBox', 'BoundingBox']) {
    // The first may only promise that the real one follows at the end.
    for (const match of text.matchAll(new RegExp(`^%%${key}:[ \\t]*(.*)$`, 'gm'))) {
      const box = match[1].trim().split(/\s+/).map(Number)
      if (box.length >= 4 && box.slice(0, 4).every(Number.isFinite) && box[2] > box[0] && box[3] > box[1]) return box.slice(0, 4)
    }
  }
  return LETTER
}

export async function readEpsArtwork(file: Uint8Array, loadFont: LoadArtworkFont): Promise<Artwork> {
  const bytes = withoutPreview(file)
  const text = new TextDecoder('latin1').decode(bytes)
  const [minX, minY, maxX, maxY] = pageBox(text.replace(/\r\n?/g, '\n'))
  const base: AffineMatrix2D = { a: 1, b: 0, c: 0, d: -1, e: -minX, f: maxY }
  const fonts = new Map<string, OutlineFont | null>()
  const decodeJpeg = text.includes('DCTDecode') ? await jpegDecoder() : undefined

  // Programs run without waiting, so one that asks for a font starts over once it is there.
  for (;;) {
    const recorder = new ArtworkRecorder(maxX - minX, maxY - minY)
    const interpreter = new Interpreter({
      recorder,
      base,
      decodeJpeg,
      standIn: (name) => {
        const fileName = standInFontFile(name)
        const font = fonts.get(fileName)
        if (font === undefined) throw new FontNeeded(fileName)
        return font
      },
    })
    try {
      interpreter.runFile(new PsFile(bytes))
    } catch (error) {
      if (error instanceof FontNeeded) {
        fonts.set(error.fileName, readStandInFont(error.fileName, await loadFont(error.fileName)))
        continue
      }
      if (error instanceof ArtworkError) throw error
      if (!(error instanceof PsQuit)) throw new ArtworkError('unreadable', error instanceof Error ? error.message : undefined)
    }
    return recorder.finish(1, 1, interpreter.graphics.hiddenLayers)
  }
}
