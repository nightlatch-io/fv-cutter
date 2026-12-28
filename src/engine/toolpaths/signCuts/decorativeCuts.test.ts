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

/** Run with: npx tsx src/engine/toolpaths/signCuts/decorativeCuts.test.ts */

import { simulateOperationHeightfield } from '../../simulation/replay'
import { asMarked } from '../../simulation/springTool'
import { computeOperationToolpath } from '../generateOperation'
import type { MouldingSettings, Operation, Point, Project, QuickEngraveSettings, SketchFeature, TextureSettings } from '../../../types/project'
import type { ToolpathMove, ToolpathResult } from '../types'
import { fullPrismDepth } from './prism'
import { linesBeside } from './railLines'
import { assert, BALL, near, rect, shape, signOperation, signProject, surfaceAt, THICKNESS, V90, tool } from './signCutTestKit'

const square = shape('square', rect(0, 0, 60, 40), 'line')

function cut(features: SketchFeature[], kind: Operation['kind'], toolId: string, patch: Partial<Operation> = {}, others: Partial<Operation>[] = []): ToolpathResult & { project: Project } {
  const project = signProject(features)
  const operation = signOperation(project, kind, features.map(({ id }) => id), toolId, patch)
  project.operations = [operation, ...others.map((other, index) => ({ ...operation, id: `other${index}`, ...other }))]
  return { ...computeOperationToolpath(project, operation)!.result, project }
}
const codes = ({ warnings }: ToolpathResult) => warnings.map(({ code }) => code)
const feeding = ({ moves }: ToolpathResult) => moves.filter(({ kind }) => kind === 'cut')
const lowest = (moves: ToolpathMove[]) => Math.min(...moves.map(({ to }) => to.z))

// ── Texture ────────────────────────────────────────────────────────
const TEXTURE: TextureSettings = {
  seed: 1, pattern: false, rampEnds: true, minDepth: 0.5, length: 12, minLength: 0.5,
  overlap: 0.2, overlapVariation: 0.5, rowSpacing: 4, wander: 0.2, angle: 0, boundaryOffset: 0,
}
{
  const texture = (patch: Partial<TextureSettings> = {}, rest: Partial<Operation> = {}, features = [square]) => (
    cut(features, 'texture', 'ball', { carveDepth: 2, stepdown: 5, texture: { ...TEXTURE, ...patch }, ...rest })
  )
  const plain = texture()
  const cuts = feeding(plain)
  assert(cuts.length > 200, 'fills the square')
  assert(cuts.every(({ from, to }) => [from, to].every(({ x, y }) => x >= -1e-3 && x <= 60.001 && y >= -1e-3 && y <= 40.001)), 'no groove leaves the shape')
  assert(lowest(plain.moves) >= THICKNESS - 2 - 1e-9 && lowest(plain.moves) < THICKNESS - 1.2, 'stays within the greatest depth and uses it')
  assert(JSON.stringify(texture().moves) === JSON.stringify(plain.moves), 'the same seed gives the same cut')
  assert(JSON.stringify(texture({ seed: 2 }).moves) !== JSON.stringify(plain.moves), 'another seed gives another cut')
  const depths = new Set(plain.moves.filter(({ kind }) => kind === 'cut').map(({ to }) => to.z.toFixed(3)))
  assert(depths.size > 40, 'grooves differ in depth')
  const starts = plain.moves.filter(({ kind }) => kind === 'plunge')
  assert(starts.every(({ to }) => Math.abs(to.z - THICKNESS) < 1e-6), 'every groove starts at the surface')

  const layered = texture({}, { stepdown: 0.7 })
  near(lowest(layered.moves), lowest(plain.moves), 1e-6, 'layers reach the same depth')
  assert(layered.moves.filter(({ kind }) => kind === 'plunge').length > starts.length, 'deep grooves take several layers')

  const hole = shape('hole', rect(20, 10, 20, 20), 'line')
  assert(feeding(texture({ wander: 0 }, {}, [square, hole])).every(({ to }) => !(to.x > 20.01 && to.x < 39.99 && to.y > 10.01 && to.y < 29.99)), 'a line inside a line stays clear')
  const grown = feeding(texture({ boundaryOffset: 3 }))
  assert(Math.min(...grown.map(({ to }) => to.x)) < -2.9 && Math.min(...grown.map(({ to }) => to.x)) >= -3.001, 'a boundary offset grows the area')
  const upright = feeding(texture({ angle: 90, wander: 0 }))
  assert(upright.every(({ from, to }) => Math.abs(from.x - to.x) < 1e-6), 'the angle turns the rows')
  assert(codes(texture({ rowSpacing: 0.00001 })).includes('signCutTooFine'), 'refuses endless rows')
  assert(codes(texture({ rowSpacing: 0 })).includes('textureSizeInvalid'), 'refuses a zero distance')

  const project = signProject([])
  const board = { ...signOperation(project, 'texture', [], 'ball', { carveDepth: 1, texture: { ...TEXTURE, rowSpacing: 40, length: 80 } }), target: { source: 'stock' as const } }
  const whole = feeding(computeOperationToolpath(project, board)!.result)
  assert(Math.min(...whole.map(({ to }) => to.x)) < -195 && Math.max(...whole.map(({ to }) => to.x)) > 395, 'without a shape it covers the board')

  const line = shape('line', [{ x: 0, y: 0 }, { x: 40, y: 0 }], 'line', false)
  const flat = texture({ pattern: true, rampEnds: false, minDepth: 1 }, {}, [line])
  near(surfaceAt([{ moves: flat.moves, cutter: BALL }], { x: 1, y: 0 }), THICKNESS - 2, 1e-6, 'a pattern line without ramps is level')
  const ramped = texture({ pattern: true, minDepth: 1 }, {}, [line])
  near(surfaceAt([{ moves: ramped.moves, cutter: BALL }], { x: 20, y: 0 }), THICKNESS - 2, 1e-3, 'a ramped line is deepest in the middle')
  assert(surfaceAt([{ moves: ramped.moves, cutter: BALL }], { x: 0.5, y: 0 }) > THICKNESS - 0.5, 'and shallow at its end')
}

// ── Prism ──────────────────────────────────────────────────────────
{
  const full = 20 / Math.tan(Math.PI / 6)
  const project = signProject([square])
  near(fullPrismDepth(project, signOperation(project, 'prism', ['square'], 'v60'))!, full, 0.01, 'the full depth follows from the width and the angle')
  const roof = cut([shape('small', rect(0, 0, 30, 10), 'line')], 'prism', 'v90', { carveDepth: 5, stepdown: 2 })
  const at = (x: number, y: number) => surfaceAt([{ moves: roof.moves, cutter: V90 }], { x, y })
  near(at(15, 0), THICKNESS - 5, 0.01, 'the outline is at full depth')
  near(at(15, 2), THICKNESS - 3, 0.02, 'the side slopes at the angle of the bit')
  near(at(15, 5), THICKNESS, 0.02, 'the ridge is untouched')
  near(at(3, 5), THICKNESS - 2, 0.02, 'the ends slope too')
  const flat = cut([shape('small', rect(0, 0, 30, 10), 'line')], 'prism', 'v90', { carveDepth: 2 })
  near(surfaceAt([{ moves: flat.moves, cutter: V90 }], { x: 15, y: 3 }), THICKNESS, 0.01, 'a smaller depth leaves a flat top')

  // The flank of a 25 mm V-bit at 90 degrees is 12.5 deep.
  const deep = cut([shape('big', rect(0, 0, 60, 36), 'line')], 'prism', 'v90', { carveDepth: 18, stepdown: 6 })
  for (const [x, y] of [[30, 4], [30, 11], [30, 17], [5, 18]]) {
    near(surfaceAt([{ moves: deep.moves, cutter: V90 }], { x, y }, 0.2), THICKNESS - 18 + Math.min(x, y), 0.05, `deeper than the flank, at ${x},${y}`)
  }
  assert(codes(cut([square], 'prism', 'v60', { carveDepth: 30 })).includes('signCutTooDeep'), 'refuses to cut through the board')
}

// ── Lines beside a rail ────────────────────────────────────────────
{
  const project = signProject([])
  const straight = { points: [{ x: 0, y: 0 }, { x: 10, y: 0 }], closed: false }
  const [side] = linesBeside(straight, 3, false, project)
  near(side.points[0].y, 3, 1e-3, 'an open rail has its line on the right, which is down on screen')
  const bend = { points: [{ x: 0, y: 0 }, { x: 10, y: 0 }, { x: 10, y: -10 }], closed: false }
  const round = linesBeside(bend, 3, false, project)
  const sharp = linesBeside(bend, 3, true, project)
  assert(round.length === 1 && sharp.length === 1, 'one line around a corner')
  assert(round[0].points.every(({ x, y }) => Math.hypot(Math.max(0, x - 10), Math.max(0, y)) <= 3.001), 'rolls around a corner')
  assert(sharp[0].points.some(({ x, y }) => Math.hypot(x - 13, y - 3) < 0.01), 'or keeps it sharp')
  const inside = linesBeside({ points: [...bend.points].reverse(), closed: false }, 3, false, project)
  assert(inside.length === 1 && inside[0].points.some(({ x, y }) => Math.hypot(x - 7, y + 3) < 0.01), 'meets in the inside corner')
  const u = { points: [{ x: 0, y: 0 }, { x: 0, y: 20 }, { x: 8, y: 20 }, { x: 8, y: 0 }], closed: false }
  assert(linesBeside({ points: [...u.points].reverse(), closed: false }, 5, false, project).every(({ points }) => points.every(({ x }) => x < 0.01 || x > 7.99)), 'no line fits in a gap that is too narrow')
}

// ── Moulding ───────────────────────────────────────────────────────
const MOULDING: MouldingSettings = {
  groupId: 'moulding', flipRail: false, reverseProfile: false, varyStepover: true, cutFlatRegions: true, skipFlatRegions: false,
  sharpCorners: false, boundaryOffset: 0, autoBoundaryOffset: true, rampDistance: 0, allowance: 0.5,
}
const rail = shape('rail', [{ x: 0, y: 0 }, { x: 60, y: 0 }], 'line', false)
/** Goes down 6 over 10, stays level over 14, and rises 3 over 6. Project y points down. */
const SECTION: Point[] = [{ x: 100, y: 0 }, { x: 110, y: 6 }, { x: 124, y: 6 }, { x: 130, y: 3 }]
const crossSection = shape('section', SECTION, 'line', false)
const heightAt = (offset: number) => (offset <= 10 ? -0.6 * offset : offset <= 24 ? -6 : -6 + (offset - 24) / 2)
const EM6 = tool('em6', { type: 'flat_endmill', diameter: 6, vBitAngle: null })

function moulding(patch: Partial<MouldingSettings> = {}, rest: Partial<Operation> = {}, features = [rail, crossSection], toolId = 'ball', others: Partial<Operation>[] = []) {
  const project = signProject(features)
  project.tools = [...project.tools, EM6]
  const operation = signOperation(project, 'moulding', features.map(({ id }) => id), toolId, { pass: 'finish', stepover: 0.05, moulding: { ...MOULDING, ...patch }, ...rest })
  project.operations = [operation, ...others.map((other, index) => ({ ...operation, id: `other${index}`, ...other }))]
  return computeOperationToolpath(project, operation)!.result
}
{
  const finish = moulding()
  const at = (x: number, y: number) => surfaceAt([{ moves: finish.moves, cutter: BALL }], { x, y }, 0.2)
  for (const offset of [1, 4, 8, 14, 20, 26, 29]) {
    const height = at(30, offset) - THICKNESS
    assert(height >= heightAt(offset) - 0.002, `never cuts below the cross-section, at ${offset}: ${height}`)
    near(height, heightAt(offset), 0.02, `reaches the cross-section at ${offset}`)
  }
  const level = moulding({ varyStepover: false })
  near(surfaceAt([{ moves: level.moves, cutter: BALL }], { x: 30, y: 5 }, 0.2) - THICKNESS, -3, 0.03, 'evenly spaced from above also follows it')

  const span = (result: ToolpathResult) => {
    const places = feeding(result).map(({ to }) => to.y)
    return [Math.min(...places), Math.max(...places)]
  }
  const wide = span(moulding({ autoBoundaryOffset: false, boundaryOffset: 5 }))
  near(wide[0], -5, 1e-3, 'a boundary offset widens the moulding at its rail')
  near(wide[1], 35, 1e-3, 'and at its other edge')
  assert(span(moulding({ autoBoundaryOffset: false }))[0] > -1e-3, 'without one it stays on its side')
  near(at(30, -1) - THICKNESS, 0, 0.002, 'the board beside the rail keeps the height of the rail')

  const flipped = moulding({ flipRail: true })
  near(surfaceAt([{ moves: flipped.moves, cutter: BALL }], { x: 30, y: -14 }, 0.2) - THICKNESS, -6, 0.02, 'the other rail direction puts it on the other side')
  const reversed = moulding({ reverseProfile: true })
  near(surfaceAt([{ moves: reversed.moves, cutter: BALL }], { x: 30, y: 25 }, 0.2) - THICKNESS, -3, 0.03, 'the other end of the cross-section sits on the rail')

  const frame = shape('frame', rect(0, 0, 50, 40), 'line')
  const around = moulding({}, {}, [frame, crossSection])
  near(surfaceAt([{ moves: around.moves, cutter: BALL }], { x: -14, y: 20 }, 0.2) - THICKNESS, -6, 0.02, 'goes around the outside of a closed rail')
  near(surfaceAt([{ moves: around.moves, cutter: BALL }], { x: 20, y: 20 }, 0.2), THICKNESS, 1e-6, 'and leaves its inside alone')
  const corner = (sharpCorners: boolean) => surfaceAt([{ moves: moulding({ sharpCorners }, {}, [frame, crossSection]).moves, cutter: BALL }], { x: -14, y: -14 }, 0.2) - THICKNESS
  near(corner(true), -6, 0.02, 'a sharp corner has the same height on both sides of the mitre')
  near(corner(false), heightAt(Math.hypot(14, 14)), 0.02, 'a rolled corner goes by distance')

  const rough = moulding({}, { pass: 'rough', stepdown: 2, stepover: 0.4 }, undefined, 'em6')
  for (const offset of [2, 6, 12, 17, 22, 27]) {
    const height = surfaceAt([{ moves: rough.moves, cutter: EM6 }], { x: 30, y: offset }, 0.2) - THICKNESS
    assert(height >= heightAt(offset) - 0.002, `clearing leaves the moulding whole at ${offset}: ${height}`)
  }
  near(surfaceAt([{ moves: rough.moves, cutter: EM6 }], { x: 30, y: 17 }, 0.2) - THICKNESS, -6, 1e-3, 'clearing cuts a flat to its depth')
  const kept = moulding({ cutFlatRegions: false }, { pass: 'rough', stepdown: 2, stepover: 0.4 }, undefined, 'em6')
  near(surfaceAt([{ moves: kept.moves, cutter: EM6 }], { x: 30, y: 17 }, 0.2) - THICKNESS, -5.5, 1e-3, 'or leaves the allowance on it')
  let down = THICKNESS
  for (const { to, kind } of rough.moves) if (kind === 'cut') down = Math.min(down, to.z)
  assert(rough.moves.every(({ kind, to }) => kind !== 'rapid' || to.z >= THICKNESS), 'rapid moves stay above the board')
  near(down, THICKNESS - 6, 1e-6, 'no clearing pass is deeper than the cross-section')
  const ramped = moulding({ rampDistance: 10 }, { pass: 'rough', stepdown: 2, stepover: 0.4 }, undefined, 'em6')
  assert(ramped.moves.filter(({ kind, to }) => kind === 'plunge' && to.z < THICKNESS - 5.9).length === 0, 'a ramp replaces the plunge into the material')

  const clearing: Partial<Operation> = { pass: 'rough', toolRef: 'em6' }
  const skipping = moulding({ skipFlatRegions: true }, {}, undefined, 'ball', [clearing])
  assert(feeding(skipping).length < feeding(finish).length, 'the finish leaves out cleared flats')
  assert(!skipping.moves.some(({ kind, from, to }) => kind === 'cut' && Math.abs(to.y - 17) < 1 && Math.abs(from.y - to.y) < 1e-6 && to.z < THICKNESS - 5), 'nothing runs along the middle of the flat')
  const both = [{ moves: rough.moves, cutter: EM6 }, { moves: skipping.moves, cutter: BALL }]
  for (const offset of [5, 10.5, 12, 17, 22, 23.5, 27]) near(surfaceAt(both, { x: 30, y: offset }, 0.2) - THICKNESS, heightAt(offset), 0.03, `both cuts together finish ${offset}`)

  assert(codes(moulding({}, {}, [rail])).includes('mouldingNeedsRail'), 'needs a rail and a cross-section')
  assert(codes(moulding({}, {}, [rail, square])).includes('mouldingNeedsRail'), 'the cross-section is an open line')
}

// ── Quick engrave ──────────────────────────────────────────────────
const ENGRAVE: QuickEngraveSettings = { strategy: 'lines', angle: 0, spacing: 1, outlinePass: 'none', passes: 1, spring: false, lineWidth: 0.05 }
{
  const engrave = (patch: Partial<QuickEngraveSettings> = {}, features = [square]) => cut(features, 'quick_engrave', 'v60', { carveDepth: 0.3, engrave: { ...ENGRAVE, ...patch } })
  const plunges = ({ moves }: ToolpathResult) => moves.filter(({ kind }) => kind === 'plunge')
  const lines = engrave()
  assert(plunges(lines).length === 1, 'fills a rectangle without lifting')
  near(lowest(lines.moves), THICKNESS - 0.3, 1e-9, 'at the depth')
  const reach = feeding(lines).map(({ to }) => to.x)
  near(Math.min(...reach), 0, 1e-6, 'the lines reach the outline')
  near(Math.max(...reach), 60, 1e-6, 'on both sides')
  assert(plunges(engrave({ outlinePass: 'last' })).length === 2, 'adds the outline')
  assert(feeding(engrave({ strategy: 'crosshatch' })).some(({ from, to }) => Math.abs(from.x - to.x) < 1e-6 && Math.abs(from.y - to.y) > 30), 'crossed lines run both ways')
  const rings = engrave({ strategy: 'offset', spacing: 5 })
  assert(plunges(rings).length >= 4, 'offset lines reach the middle')
  const donut = feeding(engrave({}, [square, shape('hole', rect(20, 10, 20, 20), 'line')]))
  assert(donut.every(({ from, to }) => !((from.x + to.x) / 2 > 20.1 && (from.x + to.x) / 2 < 39.9 && to.y > 10.1 && to.y < 29.9)), 'a hole stays empty')
  const open = shape('open', [{ x: 0, y: 0 }, { x: 30, y: 10 }], 'line', false)
  assert(feeding(engrave({ strategy: 'outline' }, [open])).length === 1, 'an outline follows an open line')
  assert(codes(engrave({}, [open])).includes('signCutNoShapes'), 'a fill needs a closed shape')
  const twice = (spring: boolean) => new Set(feeding(engrave({ strategy: 'outline', passes: 2, spring })).map(({ to }) => (THICKNESS - to.z).toFixed(3)))
  assert([...twice(false)].sort().join() === '0.150,0.300', 'passes share the depth')
  assert([...twice(true)].join() === '0.300', 'a spring-loaded tool is pressed all the way each time')

  const pressed = engrave({ strategy: 'outline', spring: true, lineWidth: 0.1 })
  const [operation] = pressed.project.operations
  const depth = 0.05 / Math.tan(Math.PI / 6)
  near(lowest(asMarked(pressed.project, operation, pressed).moves), THICKNESS - depth, 1e-6, 'the simulation shows the line a sprung tool leaves')
  const mark = simulateOperationHeightfield(pressed.project, operation, asMarked(pressed.project, operation, pressed))
  assert(mark.stats.minTopZ >= THICKNESS - depth - 1e-4, 'and no more')
  const rigid = { ...operation, engrave: { ...ENGRAVE, lineWidth: 0.1 } }
  assert(asMarked(pressed.project, rigid, pressed) === pressed, 'a rigid tool cuts what it is told')
}

console.log('decorativeCuts.test.ts passed')
