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

/** PostScript's drawing state and drawing commands. */

import type { Point, SketchProfile } from '../../../types/project'
import { identityMatrix, multiplyMatrix, type AffineMatrix2D } from '../../normalize'
import { OutlineBuilder, applyMatrix, boundsOf, narrowClip, type ArtworkClip, type ArtworkRecorder } from '../artwork'
import type { Interpreter, Operators } from './interpreter'
import { PsArray, PsDict, PsError, PsFile, PsName, PsString, type PsValue } from './objects'
import { PsQuit } from './interpreter'

/**
 * Device dots per point, as programs see them. Many round their lines to whole
 * dots, so the dots are made far too small for that to show.
 */
const DOTS = 1000

interface State {
  matrix: AffineMatrix2D
  path: OutlineBuilder
  /** The path came from `strokepath`: filling it draws the line it was made from. */
  outlined: boolean
  clip: ArtworkClip
  color: number[]
  colorSpace: PsValue
  white: boolean
  lineWidth: number
  dash: [PsValue, number]
  flat: number
  cap: number
  join: number
  miter: number
  font: PsDict | null
}

export function toArray(m: AffineMatrix2D): number[] {
  return [m.a, m.b, m.c, m.d, m.e, m.f]
}

export function fromValues(values: readonly PsValue[]): AffineMatrix2D {
  if (values.length < 6 || !values.every((value) => typeof value === 'number')) throw new PsError('typecheck', 'matrix')
  const [a, b, c, d, e, f] = values as number[]
  return { a, b, c, d, e, f }
}

export function invert(m: AffineMatrix2D): AffineMatrix2D {
  const det = m.a * m.d - m.b * m.c
  if (det === 0 || !Number.isFinite(det)) throw new PsError('undefinedresult')
  return {
    a: m.d / det, b: -m.b / det, c: -m.c / det, d: m.a / det,
    e: (m.c * m.f - m.d * m.e) / det, f: (m.b * m.e - m.a * m.f) / det,
  }
}

function scaled(m: AffineMatrix2D, by: number): AffineMatrix2D {
  return { a: m.a * by, b: m.b * by, c: m.c * by, d: m.d * by, e: m.e * by, f: m.f * by }
}

export class Graphics {
  state: State
  /** Off while only the width of some text is wanted. */
  drawing = true
  layer: string | null = null
  readonly hiddenLayers = new Set<string>()
  private readonly saved: State[] = []
  private readonly recorder: ArtworkRecorder
  private readonly base: AffineMatrix2D

  constructor(recorder: ArtworkRecorder, base: AffineMatrix2D) {
    this.recorder = recorder
    this.base = base
    this.state = this.initial()
  }

  private initial(): State {
    return {
      matrix: this.base, path: new OutlineBuilder(), outlined: false, clip: this.recorder.pageClip(),
      color: [0], colorSpace: new PsArray([new PsName('DeviceGray')]), white: false,
      lineWidth: 1, dash: [new PsArray([]), 0], flat: 1, cap: 0, join: 0, miter: 10, font: null,
    }
  }

  reset(): void {
    this.state = { ...this.initial(), font: this.state.font }
  }

  get depth(): number {
    return this.saved.length
  }

  save(): void {
    this.saved.push({ ...this.state, path: this.state.path.clone() })
  }

  restore(): void {
    const state = this.saved.pop()
    if (state) this.state = state
  }

  restoreTo(depth: number): void {
    while (this.saved.length >= depth && this.saved.length > 0) this.restore()
  }

  // ── coordinates ──────────────────────────────────────────────────────

  /** What programs are told the matrix is. */
  get deviceMatrix(): AffineMatrix2D {
    return scaled(this.state.matrix, DOTS)
  }

  set deviceMatrix(m: AffineMatrix2D) {
    this.state.matrix = scaled(m, 1 / DOTS)
  }

  get defaultMatrix(): AffineMatrix2D {
    return scaled(this.base, DOTS)
  }

  concat(m: AffineMatrix2D): void {
    this.state.matrix = multiplyMatrix(this.state.matrix, m)
  }

  at(x: number, y: number): Point {
    return applyMatrix(this.state.matrix, x, y)
  }

  /** The pen in the program's coordinates. */
  pen(): Point {
    const { pen } = this.state.path
    if (!pen) throw new PsError('nocurrentpoint')
    return applyMatrix(invert(this.state.matrix), pen.x, pen.y)
  }

  // ── painting ─────────────────────────────────────────────────────────

  paint(name: 'path' | 'text', subpaths: readonly SketchProfile[], fill: boolean, stroke: boolean): void {
    if (!this.drawing) return
    this.recorder.paint(name, subpaths, { fill, white: this.state.white, stroke }, this.state.clip, this.layer)
  }

  paintPath(fill: boolean, stroke: boolean): void {
    const { path, outlined } = this.state
    this.paint('path', path.subpaths, fill && !outlined, stroke || (fill && outlined))
    this.newPath()
  }

  newPath(): void {
    this.state.path = new OutlineBuilder()
    this.state.outlined = false
  }

  clip(subpaths: readonly SketchProfile[]): void {
    this.state.clip = narrowClip(this.state.clip, subpaths)
  }

  resetClip(): void {
    this.state.clip = this.recorder.pageClip()
  }

  /** Paint that is not one color, over everything the mask leaves open. */
  pour(): void {
    const { clip } = this.state
    if (clip.outline) this.paint('path', clip.outline, true, false)
    else this.paint('path', this.box(clip.bounds.minX, clip.bounds.minY, clip.bounds.maxX, clip.bounds.maxY), true, false)
  }

  private box(minX: number, minY: number, maxX: number, maxY: number): SketchProfile[] {
    const path = new OutlineBuilder()
    path.rect({ x: minX, y: minY }, { x: maxX, y: minY }, { x: maxX, y: maxY }, { x: minX, y: maxY })
    return path.subpaths
  }

  rectangles(values: readonly number[]): SketchProfile[] {
    const path = new OutlineBuilder()
    for (let i = 0; i + 3 < values.length; i += 4) {
      const [x, y, w, h] = values.slice(i, i + 4)
      path.rect(this.at(x, y), this.at(x + w, y), this.at(x + w, y + h), this.at(x, y + h))
    }
    return path.subpaths
  }

  // ── path ─────────────────────────────────────────────────────────────

  moveTo(x: number, y: number): void {
    const { path } = this.state
    // A move that is followed by another one draws nothing.
    if (path.subpaths.length > 0 && path.subpaths[path.subpaths.length - 1].segments.length === 0) path.subpaths.pop()
    path.moveTo(this.at(x, y))
  }

  lineTo(x: number, y: number): void {
    if (!this.state.path.pen) throw new PsError('nocurrentpoint')
    this.state.path.lineTo(this.at(x, y))
  }

  curveTo(x1: number, y1: number, x2: number, y2: number, x3: number, y3: number): void {
    if (!this.state.path.pen) throw new PsError('nocurrentpoint')
    this.state.path.curveTo(this.at(x1, y1), this.at(x2, y2), this.at(x3, y3))
  }

  arc(x: number, y: number, r: number, from: number, to: number, clockwise: boolean): void {
    let end = to
    if (clockwise) while (end > from) end -= 360
    else while (end < from) end += 360
    const rad = Math.PI / 180
    const start = from * rad
    const sweep = (end - from) * rad
    const first = { x: x + r * Math.cos(start), y: y + r * Math.sin(start) }
    if (this.state.path.pen) this.lineTo(first.x, first.y)
    else this.moveTo(first.x, first.y)
    const pieces = Math.min(400, Math.ceil(Math.abs(sweep) / (Math.PI / 2) - 1e-9))
    const step = sweep / pieces
    const pull = (4 / 3) * Math.tan(step / 4) * r
    for (let i = 0; i < pieces; i += 1) {
      const a = start + step * i
      const b = a + step
      this.curveTo(
        x + r * Math.cos(a) - pull * Math.sin(a), y + r * Math.sin(a) + pull * Math.cos(a),
        x + r * Math.cos(b) + pull * Math.sin(b), y + r * Math.sin(b) - pull * Math.cos(b),
        x + r * Math.cos(b), y + r * Math.sin(b),
      )
    }
  }

  /** Rounds the corner at the first point; gives the two points where the arc meets the lines. */
  arcTo(x1: number, y1: number, x2: number, y2: number, r: number): number[] {
    const p = this.pen()
    const a = { x: p.x - x1, y: p.y - y1 }
    const b = { x: x2 - x1, y: y2 - y1 }
    const [la, lb] = [Math.hypot(a.x, a.y), Math.hypot(b.x, b.y)]
    const cross = a.x * b.y - a.y * b.x
    if (la === 0 || lb === 0 || Math.abs(cross) < 1e-9 * la * lb) {
      this.lineTo(x1, y1)
      return [x1, y1, x1, y1]
    }
    const half = Math.acos(Math.max(-1, Math.min(1, (a.x * b.x + a.y * b.y) / (la * lb)))) / 2
    const run = r / Math.tan(half)
    const t1 = { x: x1 + (a.x / la) * run, y: y1 + (a.y / la) * run }
    const t2 = { x: x1 + (b.x / lb) * run, y: y1 + (b.y / lb) * run }
    // The middle of the arc lies on the line that halves the corner.
    const middle = { x: a.x / la + b.x / lb, y: a.y / la + b.y / lb }
    const out = r / Math.sin(half) / Math.hypot(middle.x, middle.y)
    const center = { x: x1 + middle.x * out, y: y1 + middle.y * out }
    const angle = (q: Point): number => (Math.atan2(q.y - center.y, q.x - center.x) * 180) / Math.PI
    this.arc(center.x, center.y, r, angle(t1), angle(t2), cross > 0)
    return [t1.x, t1.y, t2.x, t2.y]
  }

  // ── color ────────────────────────────────────────────────────────────

  setColor(space: string, color: number[]): void {
    this.state.colorSpace = new PsArray([new PsName(space)])
    this.state.color = color
    this.state.white = isWhite(color)
  }
}

/** By the number of inks: one is gray, three are light, four are ink on paper. */
export function isWhite(color: readonly number[]): boolean {
  if (color.length === 4) return color.every((c) => c <= 0.001)
  return color.length > 0 && color.every((c) => c >= 0.999)
}

function rgbOf(color: readonly number[]): number[] {
  if (color.length === 3) return [...color]
  if (color.length === 4) return color.slice(0, 3).map((c) => Math.max(0, 1 - c - color[3]))
  return [color[0] ?? 0, color[0] ?? 0, color[0] ?? 0]
}

function hsbToRgb(h: number, s: number, b: number): number[] {
  return [5, 3, 1].map((n) => {
    const k = (n + h * 6) % 6
    return b - b * s * Math.max(0, Math.min(k, 4 - k, 1))
  })
}

const COMPONENTS: Record<string, number> = {
  DeviceGray: 1, DeviceRGB: 3, DeviceCMYK: 4, CIEBasedA: 1, CIEBasedABC: 3, CIEBasedDEF: 3, CIEBasedDEFG: 4, Indexed: 1, Separation: 1, Pattern: 0,
}

function spaceName(space: PsValue): string {
  const first = space instanceof PsArray ? space.get(0) : space
  return first instanceof PsName ? first.name : ''
}

function componentsOf(space: PsValue): number {
  const name = spaceName(space)
  if (space instanceof PsArray) {
    const second = space.length > 1 ? space.get(1) : null
    if (name === 'DeviceN' && second instanceof PsArray) return second.length
    if (name === 'ICCBased' && second instanceof PsDict) return Number(second.get('N') ?? 3)
  }
  return COMPONENTS[name] ?? 1
}

function setColor(ps: Interpreter): void {
  const { state } = ps.graphics
  if (ps.stack[ps.stack.length - 1] instanceof PsDict) {
    // A pattern, which may bring the color it is drawn in.
    ps.pop()
    const under = state.colorSpace instanceof PsArray && state.colorSpace.length > 1 ? componentsOf(state.colorSpace.get(1)) : 0
    ps.numbers(under)
    state.white = false
    return
  }
  const color = ps.numbers(componentsOf(state.colorSpace))
  state.color = color
  const name = spaceName(state.colorSpace)
  if (name === 'Separation' || name === 'DeviceN') state.white = color.every((c) => c <= 0.001)
  else state.white = name !== 'Indexed' && isWhite(color)
}

function setColorSpace(ps: Interpreter): void {
  const { state } = ps.graphics
  const space = ps.pop()
  state.colorSpace = space instanceof PsArray ? space : new PsArray([space])
  const count = componentsOf(state.colorSpace)
  const tint = ['Separation', 'DeviceN'].includes(spaceName(state.colorSpace))
  state.color = Array.from({ length: count }, (_, i) => (tint || (count === 4 && i === 3) ? 1 : 0))
  state.white = false
}

/** Steps over a picture's data so that the program goes on behind it. */
function skipPicture(ps: Interpreter, sources: readonly PsValue[], bytes: number): void {
  for (const source of sources) {
    if (source instanceof PsFile) {
      if (source.filtered) source.skip()
      else source.take(bytes)
    } else if (source instanceof PsArray) {
      for (let taken = 0; taken < bytes;) {
        ps.guarded(source)
        const chunk = ps.string().bytes.length
        if (chunk === 0) break
        taken += chunk
      }
    }
  }
}

function picture(ps: Interpreter, mask: boolean): void {
  const top = ps.pop()
  if (ps.graphics.drawing) ps.options.recorder.note('pictures')
  let dict = top
  if (dict instanceof PsDict && dict.get('DataDict') instanceof PsDict) dict = dict.get('DataDict') ?? null
  if (dict instanceof PsDict) {
    const [width, height, bits] = ['Width', 'Height', 'BitsPerComponent'].map((key) => Number((dict as PsDict).get(key) ?? 1))
    const source = dict.get('DataSource') ?? null
    const several = dict.get('MultipleDataSources') === true && source instanceof PsArray
    const inks = mask || several ? 1 : componentsOf(ps.graphics.state.colorSpace)
    skipPicture(ps, several ? source.list() : [source], Math.ceil((width * bits * inks) / 8) * height)
    return
  }
  ps.pop()
  const bits = ps.pop()
  const [width, height] = ps.numbers(2)
  skipPicture(ps, [top], Math.ceil((width * (typeof bits === 'number' ? bits : 1)) / 8) * height)
}

function colorPicture(ps: Interpreter): void {
  const inks = ps.number()
  const several = ps.boolean()
  const sources = several ? Array.from({ length: inks }, () => ps.pop()).reverse() : [ps.pop()]
  ps.pop()
  const [width, height, bits] = ps.numbers(3)
  ps.options.recorder.note('pictures')
  skipPicture(ps, sources, Math.ceil((width * bits * (several ? 1 : inks)) / 8) * height)
}

/** The four numbers of a rectangle, or an array of many. */
function rectangleValues(ps: Interpreter): number[] {
  const top = ps.stack[ps.stack.length - 1]
  if (top instanceof PsArray) return ps.array().list().map(Number)
  if (top instanceof PsString) {
    ps.pop()
    throw new PsError('typecheck', 'packed numbers')
  }
  return ps.numbers(4)
}

function pathForAll(ps: Interpreter): void {
  const [close, curve, line, move] = [ps.pop(), ps.pop(), ps.pop(), ps.pop()]
  const back = invert(ps.graphics.state.matrix)
  const give = (...points: Point[]): void => {
    for (const p of points) {
      const q = applyMatrix(back, p.x, p.y)
      ps.push(q.x, q.y)
    }
  }
  for (const subpath of ps.graphics.state.path.clone().subpaths) {
    give(subpath.start)
    if (!ps.loop(move)) return
    for (const segment of subpath.segments) {
      if (segment.type === 'bezier') give(segment.control1, segment.control2, segment.to)
      else give(segment.to)
      if (!ps.loop(segment.type === 'bezier' ? curve : line)) return
    }
    if (subpath.closed && !ps.loop(close)) return
  }
}

/** `transform` and its relatives: a point through the current matrix, or one that is given. */
const through = (change: (m: AffineMatrix2D) => AffineMatrix2D, distance: boolean): ((ps: Interpreter) => void) => (ps) => {
  let m = ps.graphics.deviceMatrix
  if (ps.stack[ps.stack.length - 1] instanceof PsArray) m = fromValues(ps.array().list())
  const [x, y] = ps.numbers(2)
  const p = applyMatrix(distance ? { ...change({ ...m, e: 0, f: 0 }) } : change(m), x, y)
  ps.push(p.x, p.y)
}

/** `scale` and its relatives change the current matrix, or fill in one that is given. */
const adjust = (count: number, make: (...n: number[]) => AffineMatrix2D): ((ps: Interpreter) => void) => (ps) => {
  const target = ps.stack[ps.stack.length - 1] instanceof PsArray ? ps.array() : null
  const m = make(...ps.numbers(count))
  if (target) giveMatrix(ps, target, m)
  else ps.graphics.concat(m)
}

function giveMatrix(ps: Interpreter, target: PsArray, m: AffineMatrix2D): void {
  toArray(m).forEach((value, i) => target.set(i, value))
  ps.push(target)
}

/** Screens do not matter here, but some programs measure their patterns while the printer asks for the dots. */
function setScreen(ps: Interpreter): void {
  const spot = ps.pop()
  ps.numbers(2)
  if (!(spot instanceof PsArray)) return
  for (let x = -7; x < 8; x += 2) {
    for (let y = -7; y < 8; y += 2) {
      ps.push(x / 8, y / 8)
      ps.guarded(spot)
      ps.pop()
    }
  }
}

const drop = (n: number): ((ps: Interpreter) => void) => (ps) => {
  for (let i = 0; i < n; i += 1) ps.pop()
}

export const graphicsOperators: Operators = {
  gsave: (ps) => ps.graphics.save(),
  grestore: (ps) => ps.graphics.restore(),
  grestoreall: (ps) => ps.graphics.restoreTo(1),
  initgraphics: (ps) => ps.graphics.reset(),
  gstate: (ps) => ps.push(new PsDict()),
  currentgstate: () => {},
  setgstate: drop(1),

  matrix: (ps) => ps.push(new PsArray([1, 0, 0, 1, 0, 0])),
  identmatrix: (ps) => giveMatrix(ps, ps.array(), identityMatrix()),
  currentmatrix: (ps) => giveMatrix(ps, ps.array(), ps.graphics.deviceMatrix),
  defaultmatrix: (ps) => giveMatrix(ps, ps.array(), ps.graphics.defaultMatrix),
  setmatrix: (ps) => { ps.graphics.deviceMatrix = fromValues(ps.array().list()) },
  initmatrix: (ps) => { ps.graphics.deviceMatrix = ps.graphics.defaultMatrix },
  concat: (ps) => ps.graphics.concat(fromValues(ps.array().list())),
  concatmatrix: (ps) => {
    const target = ps.array()
    const second = fromValues(ps.array().list())
    giveMatrix(ps, target, multiplyMatrix(second, fromValues(ps.array().list())))
  },
  invertmatrix: (ps) => { const target = ps.array(); giveMatrix(ps, target, invert(fromValues(ps.array().list()))) },
  translate: adjust(2, (e, f) => ({ ...identityMatrix(), e, f })),
  scale: adjust(2, (a, d) => ({ ...identityMatrix(), a, d })),
  rotate: adjust(1, (degrees) => {
    const angle = (degrees * Math.PI) / 180
    const [cos, sin] = [Math.cos(angle), Math.sin(angle)]
    return { a: cos, b: sin, c: -sin, d: cos, e: 0, f: 0 }
  }),
  transform: through((m) => m, false),
  itransform: through(invert, false),
  dtransform: through((m) => m, true),
  idtransform: through(invert, true),

  newpath: (ps) => ps.graphics.newPath(),
  currentpoint: (ps) => { const p = ps.graphics.pen(); ps.push(p.x, p.y) },
  moveto: (ps) => { const [x, y] = ps.numbers(2); ps.graphics.moveTo(x, y) },
  rmoveto: (ps) => { const [x, y] = ps.numbers(2); const p = ps.graphics.pen(); ps.graphics.moveTo(p.x + x, p.y + y) },
  lineto: (ps) => { const [x, y] = ps.numbers(2); ps.graphics.lineTo(x, y) },
  rlineto: (ps) => { const [x, y] = ps.numbers(2); const p = ps.graphics.pen(); ps.graphics.lineTo(p.x + x, p.y + y) },
  curveto: (ps) => { const [a, b, c, d, e, f] = ps.numbers(6); ps.graphics.curveTo(a, b, c, d, e, f) },
  rcurveto: (ps) => {
    const [a, b, c, d, e, f] = ps.numbers(6)
    const { x, y } = ps.graphics.pen()
    ps.graphics.curveTo(x + a, y + b, x + c, y + d, x + e, y + f)
  },
  arc: (ps) => { const [x, y, r, a, b] = ps.numbers(5); ps.graphics.arc(x, y, r, a, b, false) },
  arcn: (ps) => { const [x, y, r, a, b] = ps.numbers(5); ps.graphics.arc(x, y, r, a, b, true) },
  arct: (ps) => { const [a, b, c, d, r] = ps.numbers(5); ps.graphics.arcTo(a, b, c, d, r) },
  arcto: (ps) => { const [a, b, c, d, r] = ps.numbers(5); ps.push(...ps.graphics.arcTo(a, b, c, d, r)) },
  closepath: (ps) => ps.graphics.state.path.close(),
  flattenpath: () => {},
  reversepath: () => {},
  strokepath: (ps) => { ps.graphics.state.outlined = true },
  clippath: (ps) => {
    const { bounds, outline } = ps.graphics.state.clip
    ps.graphics.newPath()
    const { path } = ps.graphics.state
    if (outline) path.append(outline)
    else {
      const { minX, minY, maxX, maxY } = bounds
      path.rect({ x: minX, y: maxY }, { x: maxX, y: maxY }, { x: maxX, y: minY }, { x: minX, y: minY })
    }
    path.pen = path.subpaths[0]?.start ?? null
  },
  pathbbox: (ps) => {
    const { path, matrix } = ps.graphics.state
    const b = boundsOf(path.subpaths)
    if (!b) throw new PsError('nocurrentpoint')
    const back = invert(matrix)
    const corners = [[b.minX, b.minY], [b.maxX, b.minY], [b.maxX, b.maxY], [b.minX, b.maxY]].map(([x, y]) => applyMatrix(back, x, y))
    const [xs, ys] = [corners.map((p) => p.x), corners.map((p) => p.y)]
    ps.push(Math.min(...xs), Math.min(...ys), Math.max(...xs), Math.max(...ys))
  },
  pathforall: pathForAll,
  setbbox: drop(4),

  fill: (ps) => ps.graphics.paintPath(true, false),
  eofill: (ps) => ps.graphics.paintPath(true, false),
  stroke: (ps) => ps.graphics.paintPath(false, true),
  rectfill: (ps) => ps.graphics.paint('path', ps.graphics.rectangles(rectangleValues(ps)), true, false),
  rectstroke: (ps) => ps.graphics.paint('path', ps.graphics.rectangles(rectangleValues(ps)), false, true),
  clip: (ps) => ps.graphics.clip(ps.graphics.state.path.clone().subpaths),
  eoclip: (ps) => ps.graphics.clip(ps.graphics.state.path.clone().subpaths),
  rectclip: (ps) => { ps.graphics.clip(ps.graphics.rectangles(rectangleValues(ps))); ps.graphics.newPath() },
  initclip: (ps) => ps.graphics.resetClip(),
  clipsave: () => {},
  cliprestore: () => {},
  shfill: (ps) => { ps.pop(); ps.graphics.pour() },
  image: (ps) => picture(ps, false),
  imagemask: (ps) => picture(ps, true),
  colorimage: colorPicture,
  showpage: (ps) => { if (ps.options.recorder.paths.length > 0) throw new PsQuit(); ps.graphics.reset() },
  copypage: () => {},
  erasepage: () => {},
  nulldevice: () => {},
  setpagedevice: drop(1),
  currentpagedevice: (ps) => ps.push(new PsDict()),

  setgray: (ps) => ps.graphics.setColor('DeviceGray', ps.numbers(1)),
  setrgbcolor: (ps) => ps.graphics.setColor('DeviceRGB', ps.numbers(3)),
  setcmykcolor: (ps) => ps.graphics.setColor('DeviceCMYK', ps.numbers(4)),
  sethsbcolor: (ps) => { const [h, s, b] = ps.numbers(3); ps.graphics.setColor('DeviceRGB', hsbToRgb(h, s, b)) },
  setcolorspace: setColorSpace,
  setcolor: setColor,
  setpattern: (ps) => { ps.pop(); ps.graphics.state.white = false },
  makepattern: (ps) => { ps.pop(); ps.push(new PsDict(Object.entries({ Pattern: ps.pop() }))) },
  currentgray: (ps) => { const [r, g, b] = rgbOf(ps.graphics.state.color); ps.push(0.3 * r + 0.59 * g + 0.11 * b) },
  currentrgbcolor: (ps) => ps.push(...rgbOf(ps.graphics.state.color)),
  currenthsbcolor: (ps) => ps.push(0, 0, rgbOf(ps.graphics.state.color)[0]),
  currentcmykcolor: (ps) => {
    const { color } = ps.graphics.state
    ps.push(...(color.length === 4 ? color : color.length === 3 ? [...color.map((c) => 1 - c), 0] : [0, 0, 0, 1 - (color[0] ?? 0)]))
  },
  currentcolor: (ps) => ps.push(...ps.graphics.state.color),
  currentcolorspace: (ps) => ps.push(ps.graphics.state.colorSpace),

  setlinewidth: (ps) => { ps.graphics.state.lineWidth = ps.number() },
  currentlinewidth: (ps) => ps.push(ps.graphics.state.lineWidth),
  setdash: (ps) => { const offset = ps.number(); ps.graphics.state.dash = [ps.array(), offset] },
  currentdash: (ps) => ps.push(...ps.graphics.state.dash),
  setflat: (ps) => { ps.graphics.state.flat = ps.number() },
  currentflat: (ps) => ps.push(ps.graphics.state.flat),
  setlinecap: (ps) => { ps.graphics.state.cap = ps.number() },
  currentlinecap: (ps) => ps.push(ps.graphics.state.cap),
  setlinejoin: (ps) => { ps.graphics.state.join = ps.number() },
  currentlinejoin: (ps) => ps.push(ps.graphics.state.join),
  setmiterlimit: (ps) => { ps.graphics.state.miter = ps.number() },
  currentmiterlimit: (ps) => ps.push(ps.graphics.state.miter),
  setstrokeadjust: drop(1),
  currentstrokeadjust: (ps) => ps.push(false),
  setsmoothness: drop(1),
  currentsmoothness: (ps) => ps.push(0.02),
  setoverprint: drop(1),
  currentoverprint: (ps) => ps.push(false),
  setscreen: setScreen,
  currentscreen: (ps) => ps.push(60, 45, new PsArray([], true)),
  setcolorscreen: drop(12),
  currentcolorscreen: (ps) => { for (let i = 0; i < 4; i += 1) ps.push(60, 45, new PsArray([], true)) },
  sethalftone: drop(1),
  currenthalftone: (ps) => ps.push(new PsDict(Object.entries({ HalftoneType: 1, Frequency: 60, Angle: 45, SpotFunction: new PsArray([], true) }))),
  sethalftonephase: drop(2),
  currenthalftonephase: (ps) => ps.push(0, 0),
  settransfer: drop(1),
  currenttransfer: (ps) => ps.push(new PsArray([], true)),
  setcolortransfer: drop(4),
  currentcolortransfer: (ps) => { for (let i = 0; i < 4; i += 1) ps.push(new PsArray([], true)) },
  setblackgeneration: drop(1),
  currentblackgeneration: (ps) => ps.push(new PsArray([], true)),
  setundercolorremoval: drop(1),
  currentundercolorremoval: (ps) => ps.push(new PsArray([], true)),
  setcolorrendering: drop(1),
  currentcolorrendering: (ps) => ps.push(new PsDict()),
}
