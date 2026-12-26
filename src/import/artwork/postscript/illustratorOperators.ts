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
 * The short drawing commands of Illustrator 3 to 8. Its .ai files and some EPS
 * files use them without bringing the program that defines them; when a file
 * does bring it, that program is found first and these are not used.
 */

import { isWhite } from './graphics'
import type { Interpreter, Operators } from './interpreter'

interface Colors {
  fill: boolean
  stroke: boolean
}

const colors = new WeakMap<Interpreter, Colors>()

function whites(ps: Interpreter): Colors {
  const known = colors.get(ps) ?? { fill: false, stroke: false }
  colors.set(ps, known)
  return known
}

const fillColor = (inks: number): ((ps: Interpreter) => void) => (ps) => { whites(ps).fill = isWhite(ps.numbers(inks)) }
const strokeColor = (inks: number): ((ps: Interpreter) => void) => (ps) => { whites(ps).stroke = isWhite(ps.numbers(inks)) }

/** Between `*u` and `*U` lies one compound path: its pieces are painted as they come, holes included. */
const paint = (close: boolean, fill: boolean, stroke: boolean): ((ps: Interpreter) => void) => (ps) => {
  const { graphics } = ps
  if (close) graphics.state.path.close()
  graphics.state.white = fill && whites(ps).fill
  graphics.paintPath(fill, stroke)
  graphics.state.white = false
}

const drop = (n: number): ((ps: Interpreter) => void) => (ps) => {
  for (let i = 0; i < n; i += 1) ps.pop()
}

const curve = (ps: Interpreter): void => {
  const [a, b, c, d, e, f] = ps.numbers(6)
  ps.graphics.curveTo(a, b, c, d, e, f)
}

/** The curve starts in the direction it leaves from: its first handle is the pen. */
const curveFromPen = (ps: Interpreter): void => {
  const [c, d, e, f] = ps.numbers(4)
  const pen = ps.graphics.pen()
  ps.graphics.curveTo(pen.x, pen.y, c, d, e, f)
}

const curveToEnd = (ps: Interpreter): void => {
  const [a, b, e, f] = ps.numbers(4)
  ps.graphics.curveTo(a, b, e, f, e, f)
}

const line = (ps: Interpreter): void => {
  const [x, y] = ps.numbers(2)
  ps.graphics.lineTo(x, y)
}

const nothing = (): void => {}
const textMissing = (count: number): ((ps: Interpreter) => void) => (ps) => {
  for (let i = 0; i < count; i += 1) ps.pop()
  ps.options.recorder.note('text-missing')
}

export const illustratorOperators: Operators = {
  m: (ps) => { const [x, y] = ps.numbers(2); ps.graphics.moveTo(x, y) },
  l: line, L: line, c: curve, C: curve, v: curveFromPen, V: curveFromPen, y: curveToEnd, Y: curveToEnd,
  b: paint(true, true, true), B: paint(false, true, true),
  f: paint(true, true, false), F: paint(false, true, false),
  s: paint(true, false, true), S: paint(false, false, true),
  n: (ps) => ps.graphics.newPath(), N: (ps) => ps.graphics.newPath(),
  h: nothing, H: nothing,
  W: (ps) => ps.graphics.clip(ps.graphics.state.path.clone().subpaths),
  q: (ps) => ps.graphics.save(), Q: (ps) => ps.graphics.restore(),
  g: fillColor(1), G: strokeColor(1), k: fillColor(4), K: strokeColor(4),
  Xa: fillColor(3), XA: strokeColor(3),
  x: (ps) => { ps.number(); ps.pop(); whites(ps).fill = isWhite(ps.numbers(4)) },
  X: (ps) => { ps.number(); ps.pop(); whites(ps).stroke = isWhite(ps.numbers(4)) },
  p: (ps) => { ps.stack.length = 0; whites(ps).fill = false }, P: (ps) => { ps.stack.length = 0 },
  Bg: (ps) => { ps.stack.length = 0; whites(ps).fill = false }, Bb: nothing, BB: drop(1),
  u: nothing, U: nothing, '*u': nothing, '*U': nothing,
  w: drop(1), j: drop(1), J: drop(1), M: drop(1), i: drop(1), D: drop(1), d: drop(2),
  O: drop(1), R: drop(1), XR: drop(1), A: drop(1), Ap: drop(1), Ae: drop(1), As: drop(1),
  Lb: (ps) => {
    const values = ps.stack.splice(-10)
    ps.graphics.state.white = false
    // The first number says whether the layer is shown.
    ps.layerHidden = values[0] === 0
  },
  Ln: (ps) => {
    const name = ps.name()
    ps.graphics.layer = name
    if (ps.layerHidden) ps.graphics.hiddenLayers.add(name)
  },
  LB: (ps) => { ps.graphics.layer = null },
  To: drop(1), TO: nothing, Tp: drop(7), TP: nothing, Tf: drop(2), Tx: textMissing(1), Tj: textMissing(1), TX: drop(1),
}
