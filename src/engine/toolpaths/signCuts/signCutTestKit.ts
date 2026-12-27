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

/** Shared fixtures and a carved-surface probe for the sign cut tests. */

import { defaultTool, newProject, polygonProfile, rectProfile, type Operation, type Point, type Project, type SketchFeature, type Tool } from '../../../types/project'
import { defaultOperationForTarget } from '../../../store/helpers/operationDefaults'
import { projectWithFeatures } from '../../../test/projectFixtures'
import type { ToolpathMove } from '../types'

export function assert(condition: unknown, message: string): asserts condition {
  if (!condition) throw new Error(`Assertion failed: ${message}`)
}

export function near(actual: number, expected: number, tolerance: number, message: string): void {
  assert(Math.abs(actual - expected) <= tolerance, `${message}: expected ${expected} +/- ${tolerance}, got ${actual}`)
}

export const THICKNESS = 20

export const rect = (x: number, y: number, w: number, h: number): Point[] => (
  [{ x, y }, { x: x + w, y }, { x: x + w, y: y + h }, { x, y: y + h }]
)

export function shape(id: string, points: Point[], operation: SketchFeature['operation'], closed = true): SketchFeature {
  const profile = polygonProfile(points)
  return {
    id, name: id, kind: 'polygon', folderId: null,
    sketch: {
      profile: closed ? profile : { ...profile, closed: false, segments: profile.segments.slice(0, points.length - 1) },
      origin: { x: 0, y: 0 }, orientationAngle: 0, dimensions: [], constraints: [],
    },
    operation, z_top: THICKNESS, z_bottom: 0, visible: true, locked: false,
  }
}

export const tool = (id: string, patch: Partial<Tool>): Tool => ({
  ...defaultTool('mm', 1), id, name: id, units: 'mm', maxCutDepth: 0, defaultStepdown: 3, defaultStepover: 0.4, ...patch,
})
export const V60 = tool('v60', { type: 'v_bit', diameter: 25, vBitAngle: 60 })
export const V90 = tool('v90', { type: 'v_bit', diameter: 25, vBitAngle: 90 })
export const BALL = tool('ball', { type: 'ball_endmill', diameter: 6, vBitAngle: null, defaultStepover: 0.1 })
export const MILL = tool('mill', { type: 'flat_endmill', diameter: 2, vBitAngle: null })

export function signProject(features: SketchFeature[]): Project {
  const base = newProject('sign', 'mm')
  return projectWithFeatures({ ...base, stock: { ...base.stock, profile: rectProfile(-200, -200, 600, 600), thickness: THICKNESS }, tools: [V60, V90, BALL, MILL] }, features)
}

export function signOperation(project: Project, kind: Operation['kind'], featureIds: string[], toolId: string, patch: Partial<Operation> = {}): Operation {
  const selected = project.tools.find(({ id }) => id === toolId)!
  return {
    ...defaultOperationForTarget(project, kind, 'rough', { source: 'features', featureIds }, project.operations.length, { tool: selected, toolRef: toolId }),
    setupId: project.activeSetupId,
    ...patch,
  }
}

/** Height of the cutter's underside at `offset` from its axis, above the tip. */
function underside(cutter: Tool, offset: number): number {
  const radius = cutter.diameter / 2
  if (offset > radius) return Infinity
  if (cutter.type === 'v_bit') return offset / Math.tan((cutter.vBitAngle! * Math.PI) / 360)
  if (cutter.type === 'ball_endmill') return radius - Math.sqrt(radius * radius - offset * offset)
  return 0
}

/** Height of the surface left at `point`, sampling every feeding move. */
export function surfaceAt(cuts: ReadonlyArray<{ moves: ToolpathMove[]; cutter: Tool }>, point: Point, step = 0.05): number {
  let height = THICKNESS
  for (const { moves, cutter } of cuts) {
    const radius = cutter.diameter / 2
    for (const { kind, from, to } of moves) {
      if (kind === 'rapid') continue
      if (Math.min(from.x, to.x) - radius > point.x || Math.max(from.x, to.x) + radius < point.x
        || Math.min(from.y, to.y) - radius > point.y || Math.max(from.y, to.y) + radius < point.y) continue
      const count = Math.max(1, Math.ceil(Math.hypot(to.x - from.x, to.y - from.y) / step))
      for (let i = 0; i <= count; i += 1) {
        const t = i / count
        const offset = Math.hypot(from.x + (to.x - from.x) * t - point.x, from.y + (to.y - from.y) * t - point.y)
        height = Math.min(height, from.z + (to.z - from.z) * t + underside(cutter, offset))
      }
    }
  }
  return height
}
