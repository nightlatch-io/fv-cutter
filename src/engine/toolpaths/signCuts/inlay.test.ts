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

import { mesaModelFeature } from '../../../test/waterlineMesaFixture'
import { DEFAULT_CLIPPER_SCALE } from '../geometry'
import { tidyArea } from './inlay'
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
function inlay(patch: Partial<InlaySettings>, options: { mill?: boolean; art?: SketchFeature[]; border?: Point[] } = {}) {
  const art = options.art ?? [shape('art', ART, 'line')]
  const copies = art.map((feature) => shape(
    `${feature.id}-plug`,
    feature.sketch.profile.segments.map((segment) => ({ x: MIRROR - (segment as { to: Point }).to.x, y: (segment as { to: Point }).to.y })),
    feature.operation,
  ))
  if (options.border) copies.push(shape('border', options.border, 'line'))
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

function codes(cuts: Pick<ReturnType<typeof inlay>['pocket'][number], 'warnings'>[]): string[] {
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
  // The insert goes in from the back: its face fits the hole and its shelf does not.
  const cuts = inlay({ style: 'straight', pocketDepth: THICKNESS, plugDepth: 12, hole: true, gapOn: 'pocket', stepDepth: 5, stepWidth: 3 })
  assert(codes(cuts.pocket).length === 0 && codes(cuts.plug).length === 0, `stepped: no warnings, got ${codes(cuts.pocket)} ${codes(cuts.plug)}`)
  const board = (x: number, y: number) => surfaceAt(cuts.pocket, { x, y })
  const plug = (x: number, y: number) => surfaceAt(cuts.plug, { x: MIRROR - x, y })
  near(board(41, 48), 0, 0.001, 'the hole goes through at its outline')
  near(board(60, 48), THICKNESS, 0.001, 'the middle of the hole drops out in one piece')
  assert(board(39.95, 48) < 0.01 && board(39.85, 48) > THICKNESS - 0.01, 'the play is taken from the hole')
  near(plug(40.05, 48), THICKNESS, 0.001, 'the face keeps its size')
  near(plug(39.5, 48), THICKNESS - 5, 0.001, 'the shelf lies below the face')
  near(plug(37.1, 48), THICKNESS - 5, 0.001, 'the shelf has its width')
  near(plug(36.5, 48), THICKNESS - 12, 0.001, 'the plug is cut out around the shelf')
  near(plug(35.1, 48), THICKNESS - 12, 0.001, 'the cut around the shelf is as wide as the cutter')
}
{
  // A 12 mm end mill clears what it reaches and the 3 mm one makes the corners and the stem's walls.
  const big = { ...MILL, id: 'big', diameter: 12 }
  const project = signProject([shape('art', ART, 'line')])
  project.tools.push(big)
  const add = (toolId: string) => {
    const operation = signOperation(project, 'inlay', ['art'], toolId, { id: `pocket-${toolId}`, stepover: 0.4, inlay: { ...SETTINGS, style: 'straight' } })
    project.operations.push(operation)
    return operation
  }
  const operations = [add(MILL.id), add('big')]
  const [small, large] = operations.map((operation) => computeOperationToolpath(project, operation)!.result)
  const cuts = [{ cutter: big, moves: large.moves }, { cutter: MILL, moves: small.moves }]
  assert(small.warnings.length === 0 && large.warnings.length === 0, 'two cutters: no warnings')
  const alone = computeOperationToolpath({ ...project, operations: [operations[0]] }, operations[0])!.result
  const deep = (cut: typeof cuts, x: number, y: number) => surfaceAt(cut, { x, y }) < THICKNESS - 4.9
  for (let x = 39.1; x < 81; x += 0.43) for (let y = 39.1; y < 81; y += 0.43) {
    assert(deep(cuts, x, y) === deep([{ cutter: MILL, moves: alone.moves }], x, y), `two cutters leave the same pocket at ${x.toFixed(2)}, ${y.toFixed(2)}`)
  }
  const length = (moves: typeof small.moves) => moves.reduce((sum, { kind, from, to }) => sum + (kind === 'cut' ? Math.hypot(to.x - from.x, to.y - from.y) : 0), 0)
  assert(length(small.moves) < length(alone.moves) * 0.7, 'the small cutter has less to do')
}
{
  // The model is a mesa: 18 high in the middle, 10 at the rim.
  const model = mesaModelFeature({ span: 120, topZ: 18, baseZ: 10, topHalf: 30 })
  const board = signProject([model, shape('line', [{ x: 40, y: 60 }, { x: 80, y: 60 }], 'line', false), shape('art', rect(50, 50, 10, 10), 'line')])
  const flute = signOperation(board, 'fluting', ['line'], 'ball', { carveDepth: 2, fluteRamp: 'full', fluteRampShape: 'linear', projectOntoModel: true })
  const cut = computeOperationToolpath(board, flute)!.result
  const lowest = Math.min(...cut.moves.map(({ to }) => to.z))
  near(lowest, 16, 0.02, 'a projected flute is as deep below the model as below a flat board')
  const pocket = signOperation(board, 'inlay', ['art'], 'mill', { projectOntoModel: true, inlay: { ...SETTINGS, style: 'straight', pocketDepth: 3 } })
  near(Math.min(...computeOperationToolpath(board, pocket)!.result.moves.map(({ to }) => to.z)), 15, 0.02, 'so is a projected inlay')
  const flat = signProject([shape('line', [{ x: 40, y: 60 }, { x: 80, y: 60 }], 'line', false)])
  const refused = computeOperationToolpath(flat, { ...flute, setupId: flat.activeSetupId })!.result
  assert(refused.moves.length === 0 && refused.warnings.some(({ code }) => code === 'projectionNeedsModel'), 'a projected cut needs a model')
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
  // Art on the plug side spans x 120 to 160 and y 40 to 80.
  const cuts = inlay({ plugBorder: 'drawn' }, { border: rect(110, 32, 60, 56) })
  assert(codes(cuts.pocket).length === 0 && codes(cuts.plug).length === 0, `drawn border: no warnings, got ${codes(cuts.pocket)} ${codes(cuts.plug)}`)
  near(surfaceAt(cuts.plug, { x: MIRROR - 60, y: 48 }), THICKNESS, 0.001, 'drawn border: the plug keeps its face')
  near(surfaceAt(cuts.plug, { x: 113, y: 85 }), THICKNESS - 6, 0.001, 'drawn border: cleared up to the shape')
  near(surfaceAt(cuts.plug, { x: 107, y: 60 }), THICKNESS, 0.001, 'drawn border: nothing cut past the shape')
  near(surfaceAt(cuts.pocket, { x: 60, y: 48 }), THICKNESS - 5, 0.001, 'drawn border: the pocket is unchanged')
  const inside = grid.filter(({ x, y }) => x > 38 && x < 82 && y > 38 && y < 82)
  assert(clearances(cuts, 4, inside).every((gap) => gap > -0.06), 'drawn border: the plug fits')

  const wide = inlay({ plugBorder: 'drawn' }, { mill: false, border: rect(110, 32, 291, 56) })
  assert(!codes(wide.plug).includes('inlayOffStock'), 'only the plug itself has to be on the board')
  const bare = inlay({ plugBorder: 'drawn' })
  assert(codes(bare.plug).every((code) => code === 'inlayNeedsBorder') && bare.plug.every(({ moves }) => moves.length === 0), `a plug without its border is refused, got ${codes(bare.plug)}`)
}
{
  // A disc around a figure of eight: the floor narrows to crescents only a little wider than the end mill.
  const arc = (cx: number, cy: number, r: number, from: number, to: number): Point[] => (
    Array.from({ length: 160 }, (_, i) => from + ((to - from) * i) / 159).map((a) => ({ x: cx + r * Math.cos(a), y: cy + r * Math.sin(a) }))
  )
  const eight = [...arc(60, 54, 6.9, -Math.PI * 1.22, Math.PI * 0.22), ...arc(60, 65, 6.1, -Math.PI * 0.27, Math.PI * 1.27)]
  const art = [shape('disc', arc(60, 60, 17.5, 0, Math.PI * 1.99), 'line'), shape('eight', eight, 'line')]
  const cuts = inlay({ pocketDepth: 4, plugDepth: 3.5, surfaceGap: 1 }, { art })
  assert(codes(cuts.pocket).length === 0, `crescents: no warnings, got ${codes(cuts.pocket)}`)
  for (let y = 50; y <= 70; y += 1) {
    for (const side of [-1, 1]) near(surfaceAt(cuts.pocket, { x: 60 + side * 10.7, y }), THICKNESS - 4, 0.4, `crescent floor at ${side}, ${y}`)
  }
  const count = [cuts.pocket[1], cuts.plug[1]].map(({ moves }) => moves.length)
  assert(Math.max(...count) < 20_000, `the V-bit's rings do not gather points, got ${count}`)
}
{
  const outline = (...points: [number, number][]) => points.map(([X, Y]) => ({ X: X * DEFAULT_CLIPPER_SCALE, Y: Y * DEFAULT_CLIPPER_SCALE }))
  const kept = tidyArea([
    outline([0, 0], [10, 0], [10, 10], [0, 10]),
    outline([5, 5], [5, 5.01], [5.004, 5.005]),
    outline([1, 1], [9, 1.0005], [9, 1]),
    outline([3, 3], [3, 3.2], [3.2, 3.2], [3.2, 3]),
  ], 0.002)
  assert(kept.length === 2, `slivers go and a small real island stays, got ${kept.length} outlines`)
}
for (const topZ of [18, 30]) {
  // The board also holds a relief, as when the inlay goes in before the relief is carved.
  const board = signProject([mesaModelFeature({ span: 120, topZ }), shape('art', rect(40, 40, 30, 30), 'line')])
  const cuts = [MILL, V60].map((cutter) => {
    const operation = signOperation(board, 'inlay', ['art'], cutter.id, { id: cutter.id, stepover: cutter === MILL ? 0.4 : 0.02, inlay: SETTINGS })
    board.operations.push(operation)
    return { cutter, operation }
  }).map(({ cutter, operation }) => ({ cutter, ...computeOperationToolpath(board, operation)!.result }))
  assert(codes(cuts).length === 0, `inlay over a relief ${topZ} high: no warnings, got ${codes(cuts)}`)
  near(surfaceAt(cuts, { x: 55, y: 55 }), THICKNESS - 5, 0.001, `inlay over a relief ${topZ} high: the floor is cut`)
  const travel = cuts.map(({ moves }) => Math.max(...moves.map(({ to }) => to.z)))
  assert(travel.every((z) => z > Math.max(THICKNESS, topZ)), `travel clears the relief, got ${travel}`)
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
