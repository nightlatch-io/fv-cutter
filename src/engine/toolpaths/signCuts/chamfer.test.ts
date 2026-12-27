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

/** Run with: npx tsx src/engine/toolpaths/signCuts/chamfer.test.ts */

import { computeOperationToolpath } from '../generateOperation'
import { offsetLine } from './chamfer'
import type { Operation, SketchFeature } from '../../../types/project'
import { assert, BALL, MILL, near, rect, shape, signOperation, signProject, surfaceAt, THICKNESS, V60, V90 } from './signCutTestKit'

function run(features: SketchFeature[], cutter: typeof V60, patch: Partial<Operation>) {
  const base = signProject(features)
  const project = base.tools.includes(cutter) ? base : { ...base, tools: [...base.tools, cutter] }
  const operation = signOperation(project, 'chamfer', features.map(({ id }) => id), cutter.id, patch)
  const result = computeOperationToolpath(project, operation)!.result
  return { ...result, at: (x: number, y: number) => surfaceAt([{ moves: result.moves, cutter }], { x, y }) }
}

const part = shape('part', rect(20, 20, 40, 40), 'add')
const hole = shape('hole', rect(20, 20, 40, 40), 'subtract')

{
  const cut = run([part], V90, { chamferWidth: 3 })
  near(cut.at(20.001, 40), THICKNESS - 3, 0.01, 'a part is cut to full depth at its outline')
  near(cut.at(21.5, 40), THICKNESS - 1.5, 0.01, 'the slope is 45 degrees')
  near(cut.at(23.05, 40), THICKNESS, 0.001, 'the chamfer stops at its width')
  near(cut.at(21, 21), THICKNESS - 2, 0.02, 'the corner is mitred')
}
{
  const cut = run([part], V60, { chamferWidth: 3, chamferOvercut: 1 })
  const depth = 3 / Math.tan(Math.PI / 6)
  near(cut.at(20.001, 40), THICKNESS - depth, 0.01, 'overcut leaves the size unchanged')
  near(cut.at(23.05, 40), THICKNESS, 0.001, 'overcut leaves the width unchanged')
  near(cut.bounds!.minZ, THICKNESS - depth - 1 / Math.tan(Math.PI / 6), 0.001, 'the point runs below the chamfer')
  near(cut.bounds!.minX, 19, 0.01, 'the point runs beside the part')
  const deepest = Math.max(...cut.moves.filter(({ kind }) => kind === 'plunge').map(({ from, to }) => from.z - to.z).filter((drop) => drop < 3.5))
  assert(deepest <= 3.01, 'passes follow the stepdown')
}
{
  const cut = run([hole], V90, { chamferWidth: 3 })
  near(cut.at(18.5, 40), THICKNESS - 1.5, 0.01, 'a hole is chamfered outside its outline')
  near(cut.at(19.999, 40), THICKNESS - 3, 0.01, 'and is deepest at the edge')
}
{
  const cut = run([hole], V90, { chamferWidth: 3, chamferSide: 'inside', chamferLineEdge: 'top' })
  near(cut.at(20, 40), THICKNESS, 0.01, 'the line is the top edge')
  near(cut.at(22, 40), THICKNESS - 2, 0.01, 'the slope falls away from the line')
}
{
  const rings = [shape('o', rect(20, 20, 40, 40), 'line'), shape('i', rect(35, 35, 10, 10), 'line')]
  const cut = run(rings, V90, { chamferWidth: 2 })
  near(cut.at(21, 40), THICKNESS - 1, 0.01, 'the outer line is a part edge')
  near(cut.at(34, 40), THICKNESS - 1, 0.01, 'a line inside it is a hole edge')
}
{
  const cut = run([part], BALL, { chamferWidth: 4, chamferAngle: 60 })
  for (const x of [20.1, 21, 22, 23]) {
    near(cut.at(x, 40), THICKNESS - (24 - x) / Math.tan(Math.PI / 3), 0.06, `a ball nose follows the 60 degree slope at ${x}`)
  }
}
{
  // The slope is taller than the flank of this 8 mm V-bit, so it is cut in layers.
  const small = { ...V90, id: 'small', diameter: 8 }
  const cut = run([part], small, { chamferWidth: 12, stepdown: 3 })
  for (const x of [20.1, 23, 26, 29, 31]) near(cut.at(x, 40), THICKNESS - (32 - x), 0.02, `the layers join into one slope at ${x}`)
  near(cut.at(32.05, 40), THICKNESS, 0.001, 'the layers stop at the width')
  near(cut.bounds!.minZ, THICKNESS - 12, 0.001, 'the layers stop at the depth')
  for (const x of [18, 20, 24, 28]) {
    const first = cut.moves.filter(({ to }) => to.z > THICKNESS - 3.01)
    assert(surfaceAt([{ moves: first, cutter: small }], { x, y: 40 }) < THICKNESS - (x < 20 ? -1 : 0.7), `the first layer clears the material above the slope at ${x}`)
  }
}
{
  const shapes = [shape('far', rect(100, 100, 10, 10), 'add'), shape('near', rect(5, 5, 10, 10), 'add')]
  const firstX = (useSelectionOrder: boolean) => run(shapes, V90, { chamferWidth: 1, useSelectionOrder }).moves.find(({ kind }) => kind === 'cut')!.from.x
  assert(firstX(false) < 50 && firstX(true) > 50, 'shapes can be cut in the order selected')
}
{
  // Seen from above with y pointing down, the left side of a line drawn downwards is at larger x.
  const line = shape('line', [{ x: 40, y: 20 }, { x: 40, y: 80 }], 'line', false)
  const inside = run([line], V90, { chamferWidth: 4, chamferSide: 'inside', chamferLineEdge: 'top' })
  near(inside.at(40, 50), THICKNESS, 0.01, 'an open line is the top edge')
  near(inside.at(43, 50), THICKNESS - 3, 0.01, 'inside is to the left of an open line')
  const outside = run([line], V90, { chamferWidth: 4, chamferSide: 'outside', chamferLineEdge: 'bottom' })
  near(outside.at(40, 50), THICKNESS - 4, 0.01, 'an open line is the bottom edge')
  near(outside.at(37, 50), THICKNESS - 1, 0.01, 'outside is to its right')
}
{
  const bend = offsetLine([{ x: 0, y: 0 }, { x: 10, y: 0 }, { x: 10, y: 10 }], 2)
  assert(bend.some(({ x, y }) => x > 11.5 && x < 12.01 && y < 0), 'the outer side of a corner is rounded')
  const inner = offsetLine([{ x: 0, y: 0 }, { x: 10, y: 0 }, { x: 10, y: 10 }], -2)
  assert(inner.length === 3 && Math.abs(inner[1].x - 8) < 1e-9 && Math.abs(inner[1].y - 2) < 1e-9, 'the inner side keeps its corner')
}
{
  const refused = (code: string, cut: ReturnType<typeof run>) => {
    assert(cut.moves.length === 0 && cut.warnings.some((warning) => warning.code === code), `${code} refuses the cut`)
  }
  refused('noToolAssigned', run([part], MILL, { chamferWidth: 3 }))
  refused('chamferSizeInvalid', run([part], V90, { chamferWidth: 0 }))
  refused('signCutToolTooSmall', run([part], V90, { chamferWidth: 3, chamferOvercut: 12 }))
  refused('signCutTooDeep', run([part], V60, { chamferWidth: 12 }))
  refused('chamferNoRoom', run([shape('tiny', rect(20, 20, 2, 2), 'subtract')], V90, { chamferWidth: 2, chamferOvercut: 1.5 }))
}
console.log('chamfer tests passed')
