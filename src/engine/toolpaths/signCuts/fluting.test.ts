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

/** Run with: npx tsx src/engine/toolpaths/signCuts/fluting.test.ts */

import { computeOperationToolpath } from '../generateOperation'
import type { Operation } from '../../../types/project'
import type { ToolpathMove } from '../types'
import { assert, BALL, near, shape, signOperation, signProject, THICKNESS } from './signCutTestKit'

const line = shape('line', [{ x: 10, y: 30 }, { x: 50, y: 30 }, { x: 110, y: 30 }], 'line', false)

function run(patch: Partial<Operation>, feature = line) {
  const project = signProject([feature])
  const operation = signOperation(project, 'fluting', [feature.id], 'ball', { carveDepth: 4, stepdown: 10, ...patch })
  const result = computeOperationToolpath(project, operation)!.result
  return { ...result, depth: (x: number) => tipDepth(result.moves, x) }
}

function tipDepth(moves: ToolpathMove[], x: number): number {
  let depth = 0
  for (const { kind, from, to } of moves) {
    if (kind !== 'cut' || from.x === to.x || x < Math.min(from.x, to.x) || x > Math.max(from.x, to.x)) continue
    depth = Math.max(depth, THICKNESS - (from.z + ((to.z - from.z) * (x - from.x)) / (to.x - from.x)))
  }
  return depth
}

{
  const cut = run({ fluteRamp: 'start_end', fluteRampPercent: 40, fluteRampShape: 'linear' })
  near(cut.depth(10), 0, 0.001, 'starts at the surface')
  near(cut.depth(20), 2, 0.001, 'half way down the start ramp')
  near(cut.depth(30), 4, 0.001, 'the ramp is 40% of half the line')
  near(cut.depth(60), 4, 0.001, 'full depth in the middle')
  near(cut.depth(100), 2, 0.001, 'rises again at the end')
  near(cut.depth(110), 0, 0.001, 'ends at the surface')
}
{
  const cut = run({ fluteRamp: 'start', fluteRampPercent: 20, fluteRampShape: 'smooth' })
  near(cut.depth(20), 4 * 0.75, 0.02, 'a smooth ramp curves into full depth')
  near(cut.depth(109.9), 4, 0.001, 'stays at full depth to the end')
}
{
  const cut = run({ fluteRamp: 'start_end', fluteRampDistance: 10, fluteRampPercent: 90, fluteRampShape: 'linear' })
  near(cut.depth(15), 2, 0.001, 'an exact ramp length replaces the percentage')
  near(cut.depth(20), 4, 0.001, 'the ramp ends at its length')
  near(run({ fluteRamp: 'start_end', fluteRampDistance: 500, fluteRampShape: 'linear' }).depth(60), 4, 0.001, 'a ramp is never longer than its half of the line')
}
{
  const cut = run({ fluteRamp: 'full', fluteRampShape: 'linear', fluteReverse: true })
  near(cut.depth(110), 0, 0.001, 'starts from the other end')
  near(cut.depth(60), 2, 0.001, 'falls over the whole line')
  near(cut.depth(10.0), 4, 0.001, 'is deepest where the line begins')
}
{
  const cut = run({ fluteRamp: 'start_end', fluteRampPercent: 40, fluteRampShape: 'linear', stepdown: 1.5 })
  const plunges = cut.moves.filter(({ kind }) => kind === 'plunge')
  assert(plunges.length === 3, `three passes, got ${plunges.length}`)
  const levels = plunges.map(({ to }) => THICKNESS - to.z)
  ;[0, 4 / 3, 8 / 3].forEach((level, index) => near(levels[index], level, 0.001, 'each pass enters where the one before it stopped'))
  near(cut.depth(20), 2, 0.001, 'passes leave the same ramp')
  near(cut.depth(60), 4, 0.001, 'passes reach full depth')
}
{
  assert(run({ carveDepth: 0 }).warnings.some(({ code }) => code === 'carveDepthPositive'), 'needs a depth')
  const deep = run({ carveDepth: THICKNESS + 1 })
  assert(deep.moves.length === 0 && deep.warnings.some(({ code }) => code === 'signCutTooDeep'), 'never cuts through the stock')
}
assert(BALL.type === 'ball_endmill', 'fixture')
console.log('fluting tests passed')
