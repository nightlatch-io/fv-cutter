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
 * PDF pages, which is also what Illustrator has saved in its .ai files since
 * version 9. pdf.js reads the file and gives the drawing commands and the glyph
 * outlines; this walks the commands and keeps the outlines instead of pixels.
 */

import type { SketchProfile } from '../../types/project'
import { identityMatrix, multiplyMatrix, type AffineMatrix2D } from '../normalize'
import {
  ArtworkError, ArtworkRecorder, OutlineBuilder, applyMatrix, clipArea, narrowClip,
  type Artwork, type ArtworkClip,
} from './artwork'
import type { LoadArtworkFont } from './artworkFonts'

/** pdf.js's numbers for the pieces of a path. */
const MOVE = 0
const LINE = 1
const CURVE = 2
const QUADRATIC = 3
const CLOSE = 4

const INVISIBLE_TEXT = 3
/** Text rendering modes from here on also clip to the letters. */
const CLIP_TEXT = 4

interface Glyph {
  fontChar: string
  width: number
  isSpace?: boolean
  isInFont?: boolean
  vmetric?: number[] | null
  operatorListId?: string
  accent?: { fontChar: string; offset: { x: number; y: number } } | null
}

interface Font {
  loadedName: string
  fontMatrix?: number[]
  isType3Font?: boolean
  vertical?: boolean
  missingFile?: boolean
  defaultVMetrics?: number[]
  charProcOperatorList?: Record<string, OperatorList>
}

interface OperatorList {
  fnArray: number[]
  argsArray: unknown[]
}

interface State {
  matrix: AffineMatrix2D
  clip: ArtworkClip
  fillWhite: boolean
  fillAlpha: number
  strokeAlpha: number
  font: Font | null
  fontSize: number
  charSpacing: number
  wordSpacing: number
  hScale: number
  leading: number
  rise: number
  renderMode: number
}

interface OptionalContent {
  isVisible: (group: unknown) => boolean
  getGroup: (id: string) => { name?: string | null } | null
}

interface PdfImage {
  width: number
  height: number
  /** Absent for a mask, which has one bit a pixel. */
  kind?: number
  /** A mask that is used more than once is kept under a name. */
  data?: Uint8Array | Uint8ClampedArray | string | null
}

/** pdf.js's numbers for the kinds of pixels. */
const ONE_BIT = 1
const RGB = 2
const RGBA = 3

/** A mask paints where its bits are 0. */
function pixelsOf({ width, height, kind, data }: PdfImage, mask: boolean, white: boolean): Uint8ClampedArray | null {
  if (!data || typeof data === 'string') return null
  const count = width * height
  if (!mask && kind === RGBA) return data.length >= count * 4 ? Uint8ClampedArray.from(data.subarray(0, count * 4)) : null
  const rgba = new Uint8ClampedArray(count * 4)
  if (!mask && kind === RGB) {
    if (data.length < count * 3) return null
    for (let i = 0; i < count; i += 1) {
      rgba[i * 4] = data[i * 3]
      rgba[i * 4 + 1] = data[i * 3 + 1]
      rgba[i * 4 + 2] = data[i * 3 + 2]
      rgba[i * 4 + 3] = 255
    }
    return rgba
  }
  if (!mask && kind !== ONE_BIT) return null
  const line = (width + 7) >> 3
  if (data.length < line * height) return null
  for (let y = 0; y < height; y += 1) {
    for (let x = 0; x < width; x += 1) {
      const bit = (data[y * line + (x >> 3)] >> (7 - (x & 7))) & 1
      const to = (y * width + x) * 4
      rgba.fill(mask ? (white ? 255 : 0) : bit * 255, to, to + 3)
      rgba[to + 3] = mask && bit === 1 ? 0 : 255
    }
  }
  return rgba
}

function matrixOf(values: ArrayLike<number>): AffineMatrix2D {
  return { a: values[0], b: values[1], c: values[2], d: values[3], e: values[4], f: values[5] }
}

function outline(data: ArrayLike<number>, matrix: AffineMatrix2D): SketchProfile[] {
  const path = new OutlineBuilder()
  let x = 0
  let y = 0
  let i = 0
  const at = (px: number, py: number) => applyMatrix(matrix, px, py)
  while (i < data.length) {
    const command = data[i]
    if (command === MOVE) path.moveTo(at(x = data[i + 1], y = data[i + 2]))
    else if (command === LINE) path.lineTo(at(x = data[i + 1], y = data[i + 2]))
    else if (command === CURVE) {
      path.curveTo(at(data[i + 1], data[i + 2]), at(data[i + 3], data[i + 4]), at(x = data[i + 5], y = data[i + 6]))
    } else if (command === QUADRATIC) {
      const [qx, qy, ex, ey] = [data[i + 1], data[i + 2], data[i + 3], data[i + 4]]
      path.curveTo(
        at(x + (qx - x) * 2 / 3, y + (qy - y) * 2 / 3),
        at(ex + (qx - ex) * 2 / 3, ey + (qy - ey) * 2 / 3),
        at(ex, ey),
      )
      x = ex
      y = ey
    } else path.close()
    i += command === CLOSE ? 1 : command === CURVE ? 7 : command === QUADRATIC ? 5 : 3
  }
  return path.subpaths
}

function rectangle(box: ArrayLike<number>, matrix: AffineMatrix2D): SketchProfile[] {
  const path = new OutlineBuilder()
  path.rect(
    applyMatrix(matrix, box[0], box[1]), applyMatrix(matrix, box[2], box[1]),
    applyMatrix(matrix, box[2], box[3]), applyMatrix(matrix, box[0], box[3]),
  )
  return path.subpaths
}

type Ops = Record<string, number>

class PageWalker {
  readonly hiddenLayers = new Set<string>()
  private state: State
  private readonly stack: State[] = []
  private readonly content: (string | null)[] = []
  private lineX = 0
  private x = 0
  private lineY = 0
  private y = 0
  private textMatrix = identityMatrix()
  private pendingClip: 'nonzero' | 'even-odd' | null = null
  private lastPath: SketchProfile[] = []
  private textClip: SketchProfile[] = []
  /** Above zero inside a transparency mask, which shades other artwork and is not drawn itself. */
  private maskDepth = 0
  private readonly groups: boolean[] = []
  private readonly recorder: ArtworkRecorder
  private readonly ops: Ops
  private readonly object: (name: string) => unknown
  private readonly optionalContent: OptionalContent

  constructor(recorder: ArtworkRecorder, base: AffineMatrix2D, ops: Ops, object: (name: string) => unknown, optionalContent: OptionalContent) {
    this.recorder = recorder
    this.ops = ops
    this.object = object
    this.optionalContent = optionalContent
    this.state = {
      matrix: base, clip: recorder.pageClip(), fillWhite: false, fillAlpha: 1, strokeAlpha: 1, font: null, fontSize: 0,
      charSpacing: 0, wordSpacing: 0, hScale: 1, leading: 0, rise: 0, renderMode: 0,
    }
  }

  private layer(): string | null {
    for (let i = this.content.length - 1; i >= 0; i -= 1) if (this.content[i] !== null) return this.content[i]
    return null
  }

  private paint(name: 'path' | 'text', subpaths: readonly SketchProfile[], fill: boolean, stroke: boolean, evenOdd = false): void {
    if (this.maskDepth > 0) return
    const { state } = this
    this.recorder.paint(name, subpaths, {
      fill: fill && state.fillAlpha > 0, white: state.fillWhite, stroke: stroke && state.strokeAlpha > 0, evenOdd,
    }, state.clip, this.layer())
  }

  private transform(values: ArrayLike<number>): void {
    this.state.matrix = multiplyMatrix(this.state.matrix, matrixOf(values))
  }

  private save(): void {
    this.stack.push({ ...this.state })
  }

  private restore(): void {
    this.state = this.stack.pop() ?? this.state
  }

  private showText(glyphs: readonly (Glyph | number | null)[]): void {
    const { state } = this
    const { font } = state
    if (!font || state.fontSize === 0) return
    const size = Math.abs(state.fontSize)
    const direction = state.fontSize < 0 ? -1 : 1
    const hScale = state.hScale * direction
    const fontMatrix = font.fontMatrix ?? [0.001, 0, 0, 0.001, 0, 0]
    const unit = size * fontMatrix[0]
    const mode = state.renderMode % CLIP_TEXT
    const base = multiplyMatrix(
      multiplyMatrix(state.matrix, this.textMatrix),
      { a: hScale, b: 0, c: 0, d: direction, e: this.x, f: this.y + state.rise },
    )
    if (font.missingFile) this.recorder.note('font-replaced')

    let along = 0
    for (const glyph of glyphs) {
      if (glyph === null) continue
      if (typeof glyph === 'number') {
        along += (font.vertical ? 1 : -1) * glyph * size / 1000
        continue
      }
      const spacing = (glyph.isSpace ? state.wordSpacing : 0) + state.charSpacing
      if (font.isType3Font) {
        const list = font.charProcOperatorList?.[glyph.operatorListId ?? '']
        if (list && mode !== INVISIBLE_TEXT) {
          this.save()
          this.state.matrix = multiplyMatrix(
            multiplyMatrix(base, { a: size, b: 0, c: 0, d: size, e: along, f: 0 }), matrixOf(fontMatrix),
          )
          const text = { lineX: this.lineX, lineY: this.lineY, x: this.x, y: this.y, matrix: this.textMatrix }
          this.run(list)
          this.lineX = text.lineX
          this.lineY = text.lineY
          this.x = text.x
          this.y = text.y
          this.textMatrix = text.matrix
          this.restore()
        }
        along += glyph.width * unit + spacing
        continue
      }
      let left = along
      let up = 0
      let advance = glyph.width * unit
      if (font.vertical) {
        const metrics = glyph.vmetric ?? font.defaultVMetrics ?? [-1000, 500, 880]
        left = -(glyph.vmetric ? metrics[1] : glyph.width * 0.5) * unit
        up = -(along + metrics[2] * unit)
        advance = -metrics[0] * unit
      }
      // A subset font shows a box for the letters it does not hold, spaces above all.
      const drawn = glyph.isInFont !== false || font.missingFile === true
      if (drawn) this.showGlyph(font, glyph.fontChar, multiplyMatrix(base, { a: size, b: 0, c: 0, d: size, e: left, f: up }), mode)
      if (drawn && glyph.accent) {
        const { offset, fontChar } = glyph.accent
        this.showGlyph(font, fontChar, multiplyMatrix(base, {
          a: size, b: 0, c: 0, d: size, e: left + size * offset.x, f: up + size * offset.y,
        }), mode)
      }
      along += font.vertical ? advance - spacing * direction : advance + spacing * direction
    }
    if (font.vertical) this.y -= along
    else this.x += along * hScale
  }

  private showGlyph(font: Font, character: string, matrix: AffineMatrix2D, mode: number): void {
    let glyph: { path?: ArrayLike<number> } | null = null
    try {
      glyph = this.object(`${font.loadedName}_path_${character}`) as { path?: ArrayLike<number> } | null
    } catch {
      // pdf.js throws for a letter it could not build.
      if (character.trim() && mode !== INVISIBLE_TEXT) this.recorder.note('text-missing')
    }
    if (!glyph?.path) return
    const subpaths = outline(glyph.path, matrix)
    if (mode !== INVISIBLE_TEXT) this.paint('text', subpaths, mode !== 1, mode !== 0)
    if (this.state.renderMode >= CLIP_TEXT) this.textClip.push(...subpaths)
  }

  private beginContent(properties: unknown): void {
    if (typeof properties !== 'object' || properties === null) {
      this.content.push(null)
      return
    }
    const group = properties as { type?: string; id?: string; ids?: string[] }
    const id = group.type === 'OCG' ? group.id : group.ids?.[0]
    const name = id === undefined ? null : this.optionalContent.getGroup(id)?.name ?? null
    if (name !== null && !this.optionalContent.isVisible(properties)) this.hiddenLayers.add(name)
    this.content.push(name)
  }

  run(list: OperatorList): void {
    const { ops } = this
    for (let i = 0; i < list.fnArray.length; i += 1) {
      const op = list.fnArray[i]
      const args = (list.argsArray[i] ?? []) as unknown[]
      const n = args as number[]
      const { state } = this
      switch (op) {
        case ops.save: this.save(); break
        case ops.restore: this.restore(); break
        case ops.transform: this.transform(n); break
        case ops.constructPath: this.path(n[0], (args[1] as (ArrayLike<number> | null)[])[0]); break
        case ops.clip: this.pendingClip = 'nonzero'; break
        case ops.eoClip: this.pendingClip = 'even-odd'; break
        case ops.shadingFill: {
          // A gradient poured over everything the mask leaves open.
          const { minX, minY, maxX, maxY } = state.clip.bounds
          if (state.clip.outline || maxX - minX < this.recorder.page.maxX - 1 || maxY - minY < this.recorder.page.maxY - 1) {
            const { outlines, evenOdd } = clipArea(state.clip)
            this.paint('path', outlines, true, false, evenOdd)
          }
          break
        }
        case ops.setGState:
          for (const [key, value] of args[0] as [string, unknown][]) {
            if (key === 'ca') state.fillAlpha = Number(value)
            else if (key === 'CA') state.strokeAlpha = Number(value)
            else if (key === 'Font') {
              const [name, size] = value as [string, number]
              state.font = this.object(name) as Font
              state.fontSize = size
            } else if (key === 'SMask' && value) this.recorder.note('masks')
          }
          break
        case ops.setFillRGBColor: state.fillWhite = String(args[0]).toLowerCase() === '#ffffff'; break // theme-exempt: a color in the file
        case ops.setFillColorN:
        case ops.setFillTransparent: state.fillWhite = false; break
        case ops.beginText:
          this.textMatrix = identityMatrix()
          this.x = this.lineX = this.y = this.lineY = 0
          break
        case ops.endText:
          if (this.textClip.length > 0) state.clip = narrowClip(state.clip, this.textClip)
          this.textClip = []
          break
        case ops.setCharSpacing: state.charSpacing = n[0]; break
        case ops.setWordSpacing: state.wordSpacing = n[0]; break
        case ops.setHScale: state.hScale = n[0] / 100; break
        case ops.setLeading: state.leading = -n[0]; break
        case ops.setFont:
          state.font = this.object(String(args[0])) as Font
          state.fontSize = n[1]
          break
        case ops.setTextRenderingMode: state.renderMode = n[0]; break
        case ops.setTextRise: state.rise = n[0]; break
        case ops.setTextMatrix:
          // pdf.js passes either the six numbers or one array holding them.
          this.textMatrix = matrixOf((args.length === 1 ? args[0] : args) as ArrayLike<number>)
          this.x = this.lineX = this.y = this.lineY = 0
          break
        case ops.setLeadingMoveText:
          state.leading = n[1]
          this.moveText(n[0], n[1])
          break
        case ops.moveText: this.moveText(n[0], n[1]); break
        case ops.nextLine: this.moveText(0, state.leading); break
        case ops.showText: this.showText(args[0] as (Glyph | number | null)[]); break
        case ops.paintFormXObjectBegin:
          this.save()
          if (args[0]) this.transform(args[0] as number[])
          if (args[1]) this.state.clip = narrowClip(this.state.clip, rectangle(args[1] as number[], this.state.matrix))
          break
        case ops.paintFormXObjectEnd: this.restore(); break
        case ops.beginGroup: {
          const group = args[0] as { matrix?: number[] | null; bbox?: number[] | null; smask?: unknown }
          this.save()
          const matrix = group.matrix ? multiplyMatrix(this.state.matrix, matrixOf(group.matrix)) : this.state.matrix
          if (group.bbox) this.state.clip = narrowClip(this.state.clip, rectangle(group.bbox, matrix))
          this.groups.push(Boolean(group.smask))
          if (group.smask) this.maskDepth += 1
          break
        }
        case ops.endGroup:
          this.restore()
          if (this.groups.pop()) this.maskDepth -= 1
          break
        case ops.beginMarkedContent: this.content.push(null); break
        case ops.beginMarkedContentProps: this.beginContent(args[0] === 'OC' ? args[1] : null); break
        case ops.endMarkedContent: this.content.pop(); break
        case ops.paintImageXObject: this.picture(this.object(String(args[0])), this.state.matrix); break
        case ops.paintInlineImageXObject: this.picture(args[0], this.state.matrix); break
        case ops.paintImageMaskXObject: this.picture(args[0], this.state.matrix, true); break
        case ops.paintImageMaskXObjectGroup:
          for (const image of args[0] as { transform: number[] }[]) this.picture(image, this.moved(image.transform), true)
          break
        // The same small picture over and over, or many cut from one: patterns rather than something to trace.
        case ops.paintInlineImageXObjectGroup:
        case ops.paintImageXObjectRepeat:
        case ops.paintImageMaskXObjectRepeat:
        case ops.paintSolidColorImageMask: break
        default:
      }
    }
  }

  private moved(transform: ArrayLike<number>): AffineMatrix2D {
    return multiplyMatrix(this.state.matrix, matrixOf(transform))
  }

  private picture(value: unknown, matrix: AffineMatrix2D, mask = false): void {
    if (this.maskDepth > 0 || this.state.fillAlpha === 0) return
    let image = value as PdfImage | null
    if (typeof image?.data === 'string') image = { ...image, data: (this.object(image.data) as PdfImage | null)?.data }
    const rgba = image && pixelsOf(image, mask, this.state.fillWhite)
    if (!image || !rgba) {
      this.recorder.note('pictures')
      return
    }
    // A picture fills the unit square, its first line at the top.
    this.recorder.picture({
      width: image.width, height: image.height, rgba,
      matrix: multiplyMatrix(matrix, { a: 1, b: 0, c: 0, d: -1, e: 0, f: 1 }), clip: this.state.clip, layer: this.layer(),
    })
  }

  private moveText(x: number, y: number): void {
    this.x = this.lineX += x
    this.y = this.lineY += y
  }

  private path(paint: number, data: ArrayLike<number> | null): void {
    const { ops } = this
    this.lastPath = data ? outline(data, this.state.matrix) : []
    const both = [ops.fillStroke, ops.eoFillStroke, ops.closeFillStroke, ops.closeEOFillStroke].includes(paint)
    const fill = both || paint === ops.fill || paint === ops.eoFill
    const stroke = both || paint === ops.stroke || paint === ops.closeStroke
    const evenOdd = [ops.eoFill, ops.eoFillStroke, ops.closeEOFillStroke].includes(paint)
    if (fill || stroke) this.paint('path', this.lastPath, fill, stroke, evenOdd)
    if (this.pendingClip) this.state.clip = narrowClip(this.state.clip, this.lastPath, this.pendingClip === 'even-odd')
    this.pendingClip = null
  }
}

/** The page Illustrator writes when "Create PDF Compatible File" was off. */
const WITHOUT_PDF_CONTENT = /saved\s*without\s*PDF\s*Content/i

export async function readPdfArtwork(bytes: Uint8Array, pageNumber: number, loadFont: LoadArtworkFont): Promise<Artwork> {
  // Where the browser has 16-bit floats pdf.js packs glyph outlines into them,
  // which would move the points of a large letter by up to a tenth of a millimetre.
  Reflect.deleteProperty(globalThis, 'Float16Array')
  const worker = await import('pdfjs-dist/legacy/build/pdf.worker.mjs')
  // With its worker code at hand pdf.js runs in this thread, which is a worker already.
  Object.assign(globalThis, { pdfjsWorker: worker })
  const pdfjs = await import('pdfjs-dist/legacy/build/pdf.mjs')

  class FontFactory {
    async fetch({ kind, filename }: { kind: string; filename: string }): Promise<Uint8Array> {
      if (kind !== 'standardFontDataUrl' && kind !== 'wasmUrl') throw new Error(`No ${filename}`)
      return loadFont(filename)
    }
  }

  const task = pdfjs.getDocument({
    // pdf.js takes the buffer over.
    data: bytes.slice(),
    disableFontFace: true,
    fontExtraProperties: true,
    useSystemFonts: false,
    useWorkerFetch: false,
    // Reads JPEG 2000 and fax pictures.
    useWasm: true,
    wasmUrl: 'wasm/',
    isOffscreenCanvasSupported: false,
    isImageDecoderSupported: false,
    standardFontDataUrl: 'fonts/',
    BinaryDataFactory: FontFactory,
    verbosity: pdfjs.VerbosityLevel.ERRORS,
  })
  try {
    const document = await task.promise
    const pageCount = document.numPages
    const page = await document.getPage(Math.min(Math.max(1, Math.round(pageNumber)), pageCount))
    const viewport = page.getViewport({ scale: 1 })
    const list = await page.getOperatorList({ annotationMode: pdfjs.AnnotationMode.DISABLE })
    const recorder = new ArtworkRecorder(viewport.width, viewport.height)
    const storeOf = (name: string): typeof page.objs => (name.startsWith('g_') ? page.commonObjs : page.objs)
    // Pictures arrive after the list that uses them.
    const { paintImageXObject, paintImageMaskXObject } = pdfjs.OPS
    await Promise.all((list as unknown as OperatorList).fnArray.map((op, i) => {
      if (op !== paintImageXObject && op !== paintImageMaskXObject) return null
      const [first] = list.argsArray[i] as [string | { data?: unknown }]
      const name = typeof first === 'string' ? first : first?.data
      return typeof name === 'string' ? new Promise((resolve) => { storeOf(name).get(name, resolve) }) : null
    }))
    const walker = new PageWalker(
      recorder,
      matrixOf(viewport.transform),
      pdfjs.OPS as unknown as Ops,
      (name) => storeOf(name).get(name) as unknown,
      await document.getOptionalContentConfig() as unknown as OptionalContent,
    )
    walker.run(list as unknown as OperatorList)
    const text = await page.getTextContent()
    const words = text.items.map((item) => ('str' in item ? item.str : '')).join(' ')
    if (WITHOUT_PDF_CONTENT.test(words)) throw new ArtworkError('no-pdf-content')
    return recorder.finish(page.pageNumber, pageCount, walker.hiddenLayers)
  } catch (error) {
    if (error instanceof ArtworkError) throw error
    if (error instanceof Error && error.name === 'PasswordException') throw new ArtworkError('password')
    throw new ArtworkError('unreadable', error instanceof Error ? error.message : undefined)
  } finally {
    await task.destroy()
  }
}
