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
 * What a PDF, Illustrator or EPS page holds once it is read: outlines in points
 * from the page's top left corner, y down like the sketch. Both readers paint
 * onto an `ArtworkRecorder`, which decides what is worth importing.
 */

import { getProfileBounds, type Point, type Segment, type SketchProfile } from '../../types/project'
import { convertLength, type Units } from '../../utils/units'
import { isProfileDegenerate, transformProfile, type AffineMatrix2D } from '../normalize'
import type { ImportedShape, ImportSourceType } from '../types'
import { cutArea, cutLine, type OutlineArea } from '../../sketch/outlineArea'

/** What the file holds that the import leaves out or changes; the dialog words these. */
export type ArtworkNote = 'pictures' | 'masks' | 'text-missing' | 'font-replaced' | 'unknown-commands'

export interface ArtworkPath {
  name: 'path' | 'text'
  profile: SketchProfile
  hasFill: boolean
  hasStroke: boolean
  layer: string | null
}

export interface ArtworkLayer {
  name: string
  visible: boolean
}

/** A picture placed on the page. */
export interface ArtworkPicture {
  width: number
  height: number
  /** Red, green, blue and opacity of every pixel, from the top left. */
  rgba: Uint8ClampedArray
  /** From fractions of the picture, 0,0 at its top left and 1,1 at its bottom right, to the page. */
  matrix: AffineMatrix2D
  clip: ArtworkClip
  layer: string | null
}

export interface Artwork {
  /** Page size in points. */
  width: number
  height: number
  page: number
  pageCount: number
  paths: ArtworkPath[]
  pictures: ArtworkPicture[]
  /** Only the layers that hold something, in drawing order. */
  layers: ArtworkLayer[]
  notes: ArtworkNote[]
}

export type ArtworkErrorCode = 'unreadable' | 'password' | 'no-pdf-content' | 'too-complex'

export class ArtworkError extends Error {
  readonly code: ArtworkErrorCode

  constructor(code: ArtworkErrorCode, detail?: string) {
    super(detail ? `${code}: ${detail}` : code)
    this.name = 'ArtworkError'
    this.code = code
  }
}

export interface ArtworkBounds {
  minX: number
  minY: number
  maxX: number
  maxY: number
}

/** The area painting is limited to, with the outline that limits it when that is not a plain rectangle. */
export interface ArtworkClip {
  bounds: ArtworkBounds
  outline: OutlineArea | null
}

export interface ArtworkPaint {
  fill: boolean
  /** The fill is white, like the paper. */
  white: boolean
  stroke: boolean
  /** Overlapping outlines cancel out instead of adding up. */
  evenOdd?: boolean
}

/** More outlines than this would leave the sketch unusable. */
const MAX_PATHS = 20_000
const MAX_PICTURES = 50
/** All the pictures of a page together. */
const MAX_PICTURE_PIXELS = 64_000_000
/** Pixels and points; smaller pictures are shadows, dots and swatches. */
const SMALLEST_PICTURE = 8
/** Points; a five-hundredth of a millimetre. */
const NEAR = 0.005

function near(a: Point, b: Point, slack = NEAR): boolean {
  return Math.abs(a.x - b.x) <= slack && Math.abs(a.y - b.y) <= slack
}

export function applyMatrix(m: AffineMatrix2D, x: number, y: number): Point {
  return { x: m.a * x + m.c * y + m.e, y: m.b * x + m.d * y + m.f }
}

/** Collects the subpaths of one path, moved by a matrix as they are drawn. */
export class OutlineBuilder {
  subpaths: SketchProfile[] = []
  /** The pen, in page coordinates. */
  pen: Point | null = null
  private open: SketchProfile | null = null

  moveTo(p: Point): void {
    this.open = { start: p, segments: [], closed: false }
    this.subpaths.push(this.open)
    this.pen = p
  }

  private current(p: Point): SketchProfile {
    if (!this.open) this.moveTo(this.pen ?? p)
    return this.open as SketchProfile
  }

  lineTo(p: Point): void {
    this.current(p).segments.push({ type: 'line', to: p })
    this.pen = p
  }

  curveTo(control1: Point, control2: Point, to: Point): void {
    this.current(control1).segments.push({ type: 'bezier', control1, control2, to })
    this.pen = to
  }

  close(): void {
    if (!this.open) return
    this.open.closed = true
    this.pen = this.open.start
    this.open = null
  }

  rect(a: Point, b: Point, c: Point, d: Point): void {
    this.moveTo(a)
    this.lineTo(b)
    this.lineTo(c)
    this.lineTo(d)
    this.close()
  }

  append(subpaths: readonly SketchProfile[]): void {
    for (const subpath of subpaths) this.subpaths.push(subpath)
    this.open = null
  }

  clone(): OutlineBuilder {
    const copy = new OutlineBuilder()
    copy.subpaths = this.subpaths.map((subpath) => ({ ...subpath, segments: [...subpath.segments] }))
    copy.pen = this.pen
    copy.open = this.open ? copy.subpaths[this.subpaths.indexOf(this.open)] ?? null : null
    return copy
  }
}

export function boundsOf(subpaths: readonly SketchProfile[]): ArtworkBounds | null {
  let out: ArtworkBounds | null = null
  for (const subpath of subpaths) {
    const b = getProfileBounds(subpath)
    out = out
      ? { minX: Math.min(out.minX, b.minX), minY: Math.min(out.minY, b.minY), maxX: Math.max(out.maxX, b.maxX), maxY: Math.max(out.maxY, b.maxY) }
      : { minX: b.minX, minY: b.minY, maxX: b.maxX, maxY: b.maxY }
  }
  return out
}

function overlaps(a: ArtworkBounds, b: ArtworkBounds): boolean {
  return a.maxX >= b.minX - NEAR && a.minX <= b.maxX + NEAR && a.maxY >= b.minY - NEAR && a.minY <= b.maxY + NEAR
}

function joined(a: ArtworkBounds, b: ArtworkBounds): ArtworkBounds {
  return { minX: Math.min(a.minX, b.minX), minY: Math.min(a.minY, b.minY), maxX: Math.max(a.maxX, b.maxX), maxY: Math.max(a.maxY, b.maxY) }
}

function within(inner: ArtworkBounds, outer: ArtworkBounds, slack: number): boolean {
  return inner.minX >= outer.minX - slack && inner.minY >= outer.minY - slack
    && inner.maxX <= outer.maxX + slack && inner.maxY <= outer.maxY + slack
}

/** Whether these subpaths are one rectangle with sides along the axes. */
function isRectangle(subpaths: readonly SketchProfile[]): boolean {
  if (subpaths.length !== 1) return false
  const corners = cornersOf(subpaths[0])
  if (!corners || corners.length !== 4) return false
  return corners.every((corner, i) => {
    const next = corners[(i + 1) % 4]
    return Math.abs(corner.x - next.x) <= NEAR || Math.abs(corner.y - next.y) <= NEAR
  })
}

/** The corners of a path made of straight lines only. */
function cornersOf(subpath: SketchProfile): Point[] | null {
  const corners: Point[] = [subpath.start]
  for (const segment of subpath.segments) {
    if (segment.type !== 'line') return null
    if (!near(segment.to, corners[corners.length - 1])) corners.push(segment.to)
  }
  if (corners.length > 1 && near(corners[corners.length - 1], corners[0])) corners.pop()
  return corners
}

/** Narrows a clip by a path. A rectangle only moves the limits; anything else is kept as an outline too. */
export function narrowClip(clip: ArtworkClip, subpaths: readonly SketchProfile[], evenOdd = false): ArtworkClip {
  const drawn = subpaths.filter((subpath) => subpath.segments.length > 0)
  const b = boundsOf(drawn)
  if (!b) return { bounds: { minX: 0, minY: 0, maxX: -1, maxY: -1 }, outline: null }
  const bounds = {
    minX: Math.max(clip.bounds.minX, b.minX), minY: Math.max(clip.bounds.minY, b.minY),
    maxX: Math.min(clip.bounds.maxX, b.maxX), maxY: Math.min(clip.bounds.maxY, b.maxY),
  }
  if (isRectangle(drawn)) return { bounds, outline: clip.outline }
  const area: OutlineArea = { outlines: drawn, evenOdd }
  // A mask inside a mask leaves open what both do.
  return { bounds, outline: clip.outline ? { outlines: cutArea(area, clip.outline), evenOdd: true } : area }
}

function boxOutline({ minX, minY, maxX, maxY }: ArtworkBounds): SketchProfile {
  const outline = new OutlineBuilder()
  outline.rect({ x: minX, y: minY }, { x: maxX, y: minY }, { x: maxX, y: maxY }, { x: minX, y: maxY })
  return outline.subpaths[0]
}

const UNIT_BOX = boxOutline({ minX: 0, minY: 0, maxX: 1, maxY: 1 })

/** Whether a picture's mask takes something off it. */
export function isClipped({ matrix, clip }: Pick<ArtworkPicture, 'matrix' | 'clip'>): boolean {
  const b = boundsOf([transformProfile(UNIT_BOX, matrix)])
  return clip.outline !== null || !b || !within(b, clip.bounds, 1)
}

/** Everything a clip leaves open, as one area. */
export function clipArea({ bounds, outline }: ArtworkClip): OutlineArea {
  const box: OutlineArea = { outlines: [boxOutline(bounds)], evenOdd: false }
  if (!outline) return box
  const b = boundsOf(outline.outlines)
  if (!b || within(b, bounds, NEAR)) return outline
  return { outlines: cutArea(outline, box), evenOdd: true }
}

/** Without repeated points, and closed when it ends where it started or is filled. */
function tidy(subpath: SketchProfile, fill: boolean): SketchProfile | null {
  const segments: Segment[] = []
  let at = subpath.start
  for (const segment of subpath.segments) {
    const still = near(segment.to, at)
      && (segment.type !== 'bezier' || (near(segment.control1, at) && near(segment.control2, at)))
    if (still) continue
    segments.push(segment)
    at = segment.to
  }
  if (segments.length === 0) return null
  let closed = subpath.closed || fill
  if (near(at, subpath.start) && (segments.length > 1 || segments[0].type === 'bezier')) {
    closed = true
    segments[segments.length - 1] = { ...segments[segments.length - 1], to: subpath.start }
  } else if (closed) {
    // One straight line cannot enclose anything.
    if (segments.length === 1 && segments[0].type === 'line') closed = false
    else segments.push({ type: 'line', to: subpath.start })
  }
  return { start: subpath.start, segments, closed }
}

/** The same outline drawn twice, once filled and once stroked, gives the same key. */
function outlineKey(profile: SketchProfile): string {
  const r = (n: number): number => Math.round(n * 100)
  const parts: number[] = [r(profile.start.x), r(profile.start.y)]
  for (const s of profile.segments) {
    if (s.type === 'bezier') parts.push(r(s.control1.x), r(s.control1.y), r(s.control2.x), r(s.control2.y))
    parts.push(r(s.to.x), r(s.to.y))
  }
  return parts.join()
}

export class ArtworkRecorder {
  readonly page: ArtworkBounds
  readonly paths: ArtworkPath[] = []
  readonly pictures: ArtworkPicture[] = []
  private picturePixels = 0
  /** Outlines whose cut area is already there, so that their edge is not drawn once more. */
  private readonly filled = new Set<string>()
  private readonly notes = new Set<ArtworkNote>()
  private readonly seen = new Map<string, ArtworkPath>()

  constructor(width: number, height: number) {
    this.page = { minX: 0, minY: 0, maxX: width, maxY: height }
  }

  /** The whole page: what is drawn entirely beside it cannot be seen. */
  pageClip(): ArtworkClip {
    return { bounds: this.page, outline: null }
  }

  note(note: ArtworkNote): void {
    this.notes.add(note)
  }

  paint(name: ArtworkPath['name'], subpaths: readonly SketchProfile[], paint: ArtworkPaint, clip: ArtworkClip, layer: string | null): void {
    if (!paint.fill && !paint.stroke) return
    // Color poured through a mask is how gradients and patterns are often saved:
    // the mask is the shape that was drawn.
    if (paint.fill && clip.outline && isRectangle(subpaths)) {
      const poured = boundsOf(subpaths)
      if (poured && within(clip.bounds, poured, NEAR)) {
        const open = clipArea(clip)
        this.paint('path', open.outlines, { ...paint, stroke: false, evenOdd: open.evenOdd }, { bounds: clip.bounds, outline: null }, layer)
        return
      }
    }
    if (!this.isCut(subpaths, clip)) {
      for (const subpath of subpaths) this.add(name, subpath, paint, layer)
      return
    }
    const b = boundsOf(subpaths)
    if (!b || !overlaps(b, clip.bounds)) return
    // Only the edge of the paper, painted white, is worth nothing; so is what is left of it.
    if (paint.white && !paint.stroke && within(this.page, b, 1) && isRectangle(subpaths)) return
    const mask = clipArea(clip)
    const key = `${layer ?? ''}\n${subpaths.map(outlineKey).join()}`
    if (paint.fill) {
      this.filled.add(key)
      const area = { outlines: subpaths.filter((subpath) => subpath.segments.length > 0), evenOdd: paint.evenOdd ?? false }
      for (const piece of cutArea(area, mask)) this.add(name, piece, paint, layer)
    } else if (!this.filled.has(key)) {
      for (const subpath of subpaths) {
        const line = tidy(subpath, false)
        if (line) for (const piece of cutLine(line, mask)) this.add(name, piece, paint, layer)
      }
    }
  }

  /** Whether a mask may take something off. Artwork that only runs over the edge of the page is not masked. */
  private isCut(subpaths: readonly SketchProfile[], clip: ArtworkClip): boolean {
    if (clip.outline) return true
    if (within(this.page, clip.bounds, 1)) return false
    const b = boundsOf(subpaths)
    return b !== null && !within(b, clip.bounds, 1)
  }

  /** `matrix` as in `ArtworkPicture`. */
  picture(picture: ArtworkPicture): void {
    const { width, height, matrix: m, clip, layer } = picture
    const b = boundsOf([transformProfile(UNIT_BOX, m)])
    if (!b || ![b.minX, b.minY, b.maxX, b.maxY].every(Number.isFinite) || !overlaps(b, clip.bounds)) return
    // Many programs send a large picture in strips.
    const last = this.pictures[this.pictures.length - 1]
    if (last && last.width === width && last.layer === layer
      && near(applyMatrix(last.matrix, 0, 1), applyMatrix(m, 0, 0), 0.5) && near(applyMatrix(last.matrix, 1, 1), applyMatrix(m, 1, 0), 0.5)
      && this.picturePixels + width * height <= MAX_PICTURE_PIXELS) {
      const rgba = new Uint8ClampedArray(last.rgba.length + picture.rgba.length)
      rgba.set(last.rgba)
      rgba.set(picture.rgba, last.rgba.length)
      Object.assign(last, {
        rgba, height: last.height + height,
        matrix: { ...last.matrix, c: last.matrix.c + m.c, d: last.matrix.d + m.d },
        clip: { ...last.clip, bounds: joined(last.clip.bounds, clip.bounds) },
      })
      this.picturePixels += width * height
      return
    }
    if (this.pictures.length >= MAX_PICTURES || this.picturePixels + width * height > MAX_PICTURE_PIXELS) {
      this.notes.add('pictures')
      return
    }
    this.picturePixels += width * height
    this.pictures.push({ ...picture })
  }

  private add(name: ArtworkPath['name'], subpath: SketchProfile, paint: ArtworkPaint, layer: string | null): void {
    const profile = tidy(subpath, paint.fill)
    if (!profile || isProfileDegenerate(profile, NEAR)) return
    if (!profile.closed && !paint.stroke) return
    const b = getProfileBounds(profile)
    if (![b.minX, b.minY, b.maxX, b.maxY].every(Number.isFinite)) return
    if (!overlaps(b, this.page)) return
    // The paper itself, painted white by many programs.
    if (paint.white && !paint.stroke && within(this.page, b, 1) && isRectangle([profile])) return

    const key = `${layer ?? ''}\n${outlineKey(profile)}`
    const twin = this.seen.get(key)
    if (twin) {
      if (paint.fill && !twin.profile.closed) twin.profile = profile
      twin.hasFill ||= paint.fill
      twin.hasStroke ||= paint.stroke
      return
    }
    if (this.paths.length >= MAX_PATHS) throw new ArtworkError('too-complex')
    const path: ArtworkPath = { name, profile, hasFill: paint.fill, hasStroke: paint.stroke, layer }
    this.seen.set(key, path)
    this.paths.push(path)
  }

  finish(page: number, pageCount: number, hiddenLayers: ReadonlySet<string> = new Set()): Artwork {
    const pictures = this.pictures.filter(({ width, height, matrix: { a, b, c, d } }) => Math.min(width, height) >= SMALLEST_PICTURE
      && Math.min(Math.hypot(a, b), Math.hypot(c, d)) >= SMALLEST_PICTURE)
    const names = [...new Set([...this.paths, ...pictures].flatMap(({ layer }) => (layer === null ? [] : [layer])))]
    return {
      width: this.page.maxX, height: this.page.maxY, page, pageCount,
      paths: this.paths,
      pictures,
      layers: names.map((name) => ({ name, visible: !hiddenLayers.has(name) })),
      notes: [...this.notes],
    }
  }
}

/** The shapes to import, at the size they have on the page. */
export function artworkShapes(
  artwork: Artwork,
  options: { name: string; sourceType: ImportSourceType; units: Units; layers: ReadonlySet<string> | null },
): ImportedShape[] {
  const scale = convertLength(1 / 72, 'inch', options.units)
  const matrix: AffineMatrix2D = { a: scale, b: 0, c: 0, d: scale, e: 0, f: 0 }
  return artwork.paths
    .filter((path) => options.layers === null || path.layer === null || options.layers.has(path.layer))
    .map((path) => ({
      name: path.name,
      sourceType: options.sourceType,
      layerName: artwork.layers.length > 1 && path.layer !== null ? path.layer : options.name,
      profile: transformProfile(path.profile, matrix),
      hasFill: path.hasFill,
      hasStroke: path.hasStroke,
    }))
}
