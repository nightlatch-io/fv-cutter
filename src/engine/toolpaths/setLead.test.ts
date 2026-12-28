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
 * Leads sized by the user, and cutting past the line (negative stock to leave).
 *
 * Run with: npx tsx src/engine/toolpaths/setLead.test.ts
 */
import assert from 'node:assert/strict'
import { circleProfile, defaultTool, newProject, rectProfile, type Operation, type OperationKind, type SetLead, type SketchFeature } from '../../types/project'
import { projectWithFeatures } from '../../test/projectFixtures'
import { normalizeOperation } from '../../store/helpers/normalize'
import { generateEdgeRouteToolpath } from './edge'
import { generatePocketToolpath } from './pocket'
import type { ToolpathMove } from './types'

const shape = (id: string, profile: SketchFeature['sketch']['profile'], operation: 'add' | 'subtract'): SketchFeature => ({
  id, name: id, kind: 'rect', folderId: null,
  sketch: { profile, origin: { x: 0, y: 0 }, orientationAngle: 0, dimensions: [], constraints: [] },
  operation, z_top: 0, z_bottom: -6, visible: true, locked: false,
})
const project = projectWithFeatures(
  { ...newProject('set-lead', 'mm'), tools: [{ ...defaultTool('mm', 1), id: 't1', diameter: 6, defaultStepdown: 2 }] },
  [
    shape('part', rectProfile(40, 40, 50, 30), 'add'),
    shape('hole', rectProfile(120, 40, 50, 30), 'subtract'),
    shape('boss', circleProfile(145, 55, 5), 'add'),
  ],
)
const op = (kind: OperationKind, featureIds: string[], patch: Partial<Operation> = {}): Operation => normalizeOperation({
  id: 'op1', name: 'op', kind, pass: 'rough', enabled: true, showToolpath: true, debugToolpath: false,
  target: { source: 'features', featureIds }, toolRef: 't1',
  stepdown: 2, stepover: 0.4, feed: 800, plungeFeed: 300, rpm: 18000,
  pocketPattern: 'offset', pocketAngle: 0, stockToLeaveRadial: 0, stockToLeaveAxial: 0,
  finishWalls: false, finishFloor: false, carveDepth: 6, maxCarveDepth: 6,
  cutDirection: 'conventional', machiningOrder: 'level_first', entryStrategy: 'plunge',
  ...patch,
} as Operation, project, 0)
const extent = (moves: ToolpathMove[]) => {
  const cuts = moves.filter(({ kind }) => kind === 'cut').flatMap(({ from, to }) => [from, to])
  return [Math.min(...cuts.map(({ x }) => x)), Math.max(...cuts.map(({ x }) => x)), Math.min(...cuts.map(({ y }) => y)), Math.max(...cuts.map(({ y }) => y))]
}
const near = (actual: number[], expected: number[], message: string) => actual.forEach((value, index) => assert.ok(Math.abs(value - expected[index]) < 0.01, `${message}: ${actual} vs ${expected}`))

console.log('Testing negative stock to leave cuts past the line...')
near(extent(generateEdgeRouteToolpath(project, op('edge_route_outside', ['part'], { stockToLeaveRadial: -0.5 })).moves), [37.5, 92.5, 37.5, 72.5], 'outside route')
near(extent(generateEdgeRouteToolpath(project, op('edge_route_inside', ['hole'], { stockToLeaveRadial: -0.5, selectedShapesOnly: true })).moves), [122.5, 167.5, 42.5, 67.5], 'inside route')
const pocket = (leave: number) => generatePocketToolpath(project, op('pocket', ['hole'], { stockToLeaveRadial: leave }))
near(extent(pocket(-0.5).moves), [122.5, 167.5, 42.5, 67.5], 'pocket')
// The boss standing in the pocket gets narrower too.
const closest = (moves: ToolpathMove[]) => Math.min(...moves.filter(({ kind }) => kind === 'cut').map(({ to }) => Math.hypot(to.x - 145, to.y - 55)))
assert.ok(Math.abs(closest(pocket(0).moves) - 8) < 0.05 && Math.abs(closest(pocket(-0.5).moves) - 7.5) < 0.05)
// Further than the tool radius: the slot ends up wider than the drawing plus the tool.
near(extent(pocket(-5).moves), [118, 172, 38, 72], 'more than the tool radius')

console.log('Testing leads sized by the user...')
const lead: SetLead = { shape: 'line', in: true, out: true, length: 12, angle: 45, radius: 8, overcut: 0 }
const outside = (patch: Partial<SetLead> = {}, more: Partial<Operation> = {}) =>
  generateEdgeRouteToolpath(project, op('edge_route_outside', ['part'], { xyLeadStrategy: 'set', setLead: { ...lead, ...patch }, ...more }))
const wall = (x: number, y: number) => Math.hypot(Math.max(40 - x, 0, x - 90), Math.max(40 - y, 0, y - 70))
{
  const { moves, warnings } = outside()
  assert.deepEqual(warnings, [])
  const ins = moves.filter(({ kind }) => kind === 'lead_in')
  const outs = moves.filter(({ kind }) => kind === 'lead_out')
  assert.equal(ins.length, 3, 'one lead-in per depth')
  assert.equal(outs.length, 3, 'one lead-out per depth')
  for (const { from, to } of [...ins, ...outs]) assert.ok(Math.abs(Math.hypot(to.x - from.x, to.y - from.y) - 12) < 1e-6)
  for (const move of ins) {
    // 45 degrees off the wall: 12 long is 8.485 further out than the cut.
    assert.ok(Math.abs(wall(move.from.x, move.from.y) - (3 + 12 * Math.SQRT1_2)) < 1e-3, 'starts clear of the part')
    const next = moves[moves.indexOf(move) + 1]
    const dot = ((move.to.x - move.from.x) * (next.to.x - next.from.x) + (move.to.y - move.from.y) * (next.to.y - next.from.y))
      / (12 * Math.hypot(next.to.x - next.from.x, next.to.y - next.from.y))
    assert.ok(Math.abs(dot - Math.SQRT1_2) < 1e-6, 'meets the cut at 45 degrees')
  }
  for (const { kind, to } of moves) if (kind !== 'rapid') assert.ok(wall(to.x, to.y) > 2.99, 'nothing touches the part')
  // Every descent is beside the part, never on its wall.
  for (const move of moves.filter(({ kind }) => kind === 'plunge')) assert.ok(wall(move.to.x, move.to.y) > 3.5)
}
{
  const { moves } = outside({ shape: 'arc', out: false, length: 8 * Math.PI / 2 })
  assert.equal(moves.filter(({ kind }) => kind === 'lead_out').length, 0)
  const first = moves.find(({ kind }) => kind === 'lead_in')!
  assert.ok(Math.abs(wall(first.from.x, first.from.y) - 11) < 0.01, 'a quarter turn of radius 8 starts 8 further out')
}
{
  const cutLength = (moves: ToolpathMove[]) => moves.filter(({ kind }) => kind === 'cut').reduce((sum, { from, to }) => sum + Math.hypot(to.x - from.x, to.y - from.y), 0)
  assert.ok(Math.abs(cutLength(outside({ overcut: 7 }).moves) - cutLength(outside().moves) - 21) < 1e-6, 'overcut runs on past the start')
}
{
  const { moves, warnings } = outside({}, { entryStrategy: 'ramp', entryRampAngle: 10 })
  assert.deepEqual(warnings, [])
  assert.ok(moves.every(({ kind, to }) => kind === 'rapid' || wall(to.x, to.y) > 2.99))
}
{
  // The hole has a boss in the middle, so a long lead does not fit; the cut itself stays.
  const inside = (length: number) => generateEdgeRouteToolpath(project, op('edge_route_inside', ['hole'], { xyLeadStrategy: 'set', setLead: { ...lead, length } }))
  assert.equal(inside(6).moves.filter(({ kind }) => kind === 'lead_in').length, 3)
  const tooLong = inside(80)
  assert.ok(tooLong.warnings.some(({ code }) => code === 'xyLeadNoViablePath'))
  assert.equal(tooLong.moves.filter(({ kind }) => kind === 'lead_in' || kind === 'lead_out').length, 0)
  near(extent(tooLong.moves), [123, 167, 43, 67], 'the cut is still made')
}
// A setting that no longer applies is dropped, and nonsense numbers are cleaned.
assert.equal(op('pocket', ['hole'], { xyLeadStrategy: 'set', setLead: lead }).setLead, undefined)
assert.equal(op('edge_route_inside', ['hole'], { xyLeadStrategy: 'set', setLead: { ...lead, length: -3, angle: 200 } }).setLead?.angle, 90)
console.log('Set lead tests passed')
