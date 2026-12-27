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

/** Run with: npx tsx src/engine/toolpaths/signCuts/inlay.test.ts */

import { computeOperationToolpath } from '../generateOperation'
import type { InlaySettings, Operation, Point, SketchFeature } from '../../../types/project'
import { assert, MILL, near, rect, shape, signOperation, signProject, surfaceAt, THICKNESS, V60 } from './signCutTestKit'

const SETTINGS: InlaySettings = {
  groupId: 'g', part: 'pocket', style: 'v_carve', pocketDepth: 5, plugDepth: 4, surfaceGap: 2, margin: 15, fitGap: 0.1,
}

// A wide bar with a thin stem, so the art has flat floor, sharp corners inside and out, and V-only strokes.
const ART: Point[] = [
  { x: 40, y: 40 }, { x: 80, y: 40 }, { x: 80, y: 56 }, { x: 61.5, y: 56 }, { x: 61.5, y: 80 }, { x: 58.5, y: 80 }, { x: 58.5, y: 56 }, { x: 40, y: 56 },
]
const MIRROR = 200

/** Runs the four operations of an inlay, with the plug on a mirrored copy of the art. */
function inlay(patch: Partial<InlaySettings>, options: { mill?: boolean; art?: SketchFeature[] } = {}) {
  const art = options.art ?? [shape('art', ART, 'line')]
  const copies = art.map((feature) => shape(
    `${feature.id}-plug`,
    feature.sketch.profile.segments.map((segment) => ({ x: MIRROR - (segment as { to: Point }).to.x, y: (segment as { to: Point }).to.y })),
    feature.operation,
  ))
  const project = signProject([...art, ...copies])
  const straight = patch.style === 'straight'
  const add = (part: 'pocket' | 'plug', toolId: string) => {
    const operation: Operation = signOperation(project, 'inlay', (part === 'pocket' ? art : copies).map(({ id }) => id), toolId, {
      id: `${part}-${toolId}`, stepover: toolId === 'v60' ? 0.02 : 0.4, inlay: { ...SETTINGS, ...patch, part },
    })
    project.operations.push(operation)
    return operation
  }
  const run = (part: 'pocket' | 'plug') => {
    const cutters = straight ? [MILL] : options.mill === false ? [V60] : [MILL, V60]
    return cutters.map((cutter) => ({ cutter, operation: add(part, cutter.id) }))
  }
  const parts = { pocket: run('pocket'), plug: run('plug') }
  const generate = (part: 'pocket' | 'plug') => parts[part].map(({ cutter, operation }) => {
    const result = computeOperationToolpath(project, operation)!.result
    return { cutter, moves: result.moves, warnings: result.warnings }
  })
  return { pocket: generate('pocket'), plug: generate('plug') }
}

function codes(cuts: ReturnType<typeof inlay>['pocket']): string[] {
  return cuts.flatMap(({ warnings }) => warnings.map(({ code }) => code))
}

/** Turns the plug over onto the pocket and returns the space between them at each probe. */
function clearances(cuts: ReturnType<typeof inlay>, seat: number, probes: Point[]): number[] {
  return probes.map(({ x, y }) => {
    const pocket = surfaceAt(cuts.pocket, { x, y })
    const plug = surfaceAt(cuts.plug, { x: MIRROR - x, y })
    // The plug's original surface sits `seat` below the pocket board's surface.
    return (THICKNESS - seat) + (THICKNESS - plug) - pocket
  })
}

const grid: Point[] = []
for (let x = 30.3; x < 90; x += 1.7) for (let y = 30.3; y < 90; y += 1.7) grid.push({ x, y })

for (const mill of [true, false]) {
  const cuts = inlay({}, { mill })
  const label = mill ? 'cleared with an end mill' : 'V-bit only'
  assert(codes(cuts.pocket).length === 0 && codes(cuts.plug).length === 0, `${label}: no warnings, got ${codes(cuts.pocket)} ${codes(cuts.plug)}`)
  // Between its rings a V-bit leaves ridges half a stepover high on a flat floor.
  const ridge = mill ? 0.001 : 0.25 / Math.tan(Math.PI / 6)
  near(surfaceAt(cuts.pocket, { x: 60, y: 48 }), THICKNESS - 5, ridge, `${label}: pocket floor`)
  near(surfaceAt(cuts.plug, { x: MIRROR - 60, y: 48 }), THICKNESS, 0.001, `${label}: the plug keeps its face`)
  near(surfaceAt(cuts.plug, { x: MIRROR - 32, y: 48 }), THICKNESS - 6, ridge, `${label}: around the plug`)
  // The seated plug's face is `plugDepth` below the board, so its cut face is at height THICKNESS - 4.
  const gaps = clearances(cuts, 4, grid)
  assert(gaps.every((gap) => gap > -0.06), `${label}: the plug fits, worst ${Math.min(...gaps)}`)
  // On a sloped wall the two faces meet: 1.5 inside the outline the wall is 1.5 / tan(30) deep.
  const [wall, stem] = clearances(cuts, 4, [{ x: 41.5, y: 48 }, { x: 59.6, y: 70 }])
  near(wall, 0, 0.03, `${label}: the straight wall touches`)
  near(stem, 0, 0.03, `${label}: the thin stem touches`)
}
{
  const cuts = inlay({ style: 'straight', pocketDepth: 5, plugDepth: 6 })
  assert(codes(cuts.pocket).length === 0 && codes(cuts.plug).length === 0, `straight: no warnings, got ${codes(cuts.pocket)} ${codes(cuts.plug)}`)
  const inPocket = (x: number, y: number) => surfaceAt(cuts.pocket, { x, y }) < THICKNESS - 4.9
  const inPlug = (x: number, y: number) => surfaceAt(cuts.plug, { x: MIRROR - x, y }) > THICKNESS - 0.1
  assert(inPocket(40.05, 48) && inPlug(40.15, 48) && !inPlug(40.05, 48), 'the plug is smaller than the pocket by the gap')
  assert(!inPocket(40.2, 40.2) && !inPlug(40.2, 40.2), 'outer corners take the radius of the cutter in both')
  assert(inPocket(61.7, 56.2) , 'the pocket opens up where the plug cannot have a sharp inside corner')
  const nearPlug = (x: number, y: number) => (y < 57 && x > 39 && x < 81) || (x > 57.5 && x < 62.5 && y < 81)
  for (let x = 39.1; x < 81; x += 0.37) for (let y = 39.1; y < 81; y += 0.37) {
    if (!nearPlug(x, y)) continue
    assert(!inPlug(x, y) || inPocket(x, y), `the plug fits the pocket at ${x.toFixed(2)}, ${y.toFixed(2)}`)
  }
}
{
  const ring = [shape('a', rect(40, 40, 40, 40), 'line'), shape('b', rect(52, 52, 16, 16), 'line')]
  const cuts = inlay({}, { art: ring })
  near(surfaceAt(cuts.pocket, { x: 60, y: 60 }), THICKNESS, 0.001, 'the middle of a letter O stays standing')
  near(surfaceAt(cuts.plug, { x: MIRROR - 60, y: 60 }), THICKNESS - 6, 0.05, 'and is opened in the plug')
  assert(clearances(cuts, 4, grid).every((gap) => gap > -0.06), 'a letter O fits')
  const flat = inlay({ style: 'straight' }, { art: ring })
  assert(surfaceAt(flat.plug, { x: MIRROR - 53, y: 60 }) < THICKNESS - 3.9, 'a straight plug has its hole cut')
}
{
  const refused = (code: string, patch: Partial<InlaySettings>) => {
    const { plug } = inlay(patch)
    assert(plug.at(-1)!.moves.length === 0 && plug.at(-1)!.warnings.some((warning) => warning.code === code), `${code} refuses the plug, got ${codes(plug)}`)
  }
  refused('inlayDepthInvalid', { plugDepth: 5.5 })
  refused('inlayDepthInvalid', { surfaceGap: 0 })
  refused('signCutTooDeep', { pocketDepth: 18, plugDepth: 18, surfaceGap: 3 })
  const alone = signProject([shape('art', ART, 'line')])
  const mill = signOperation(alone, 'inlay', ['art'], 'mill', { inlay: SETTINGS })
  alone.operations.push(mill)
  assert(computeOperationToolpath(alone, mill)!.result.warnings.some(({ code }) => code === 'inlayNeedsVBit'), 'an end mill needs the V-bit of its inlay')
}
console.log('inlay tests passed')
