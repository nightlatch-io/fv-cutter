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

import type { Operation, Point, SetLead } from '../../types/project'

/**
 * Lead-ins and lead-outs whose size the user sets, for edge routes: a straight
 * line at an angle to the cut, or a tangent arc of a given radius. The tangent
 * arc in `xyLead.ts` picks its own size and only exists to spare a finished
 * wall; this one is what a machinist asks for by numbers, so it is cut as asked
 * or, where it would run into the part, reported and left out.
 */

const DEFAULT_SET_LEAD: SetLead = { shape: 'line', in: true, out: true, length: 0, angle: 45, radius: 0, overcut: 0 }

/** Starting values when the user turns set leads on: one cutter diameter long. */
export function defaultSetLead(toolDiameter: number): SetLead {
  return { ...DEFAULT_SET_LEAD, length: toolDiameter, radius: toolDiameter }
}

/** The lead an edge route asks for, or null when it asks for none that can be cut. */
export function setLeadOf(operation: Operation): SetLead | null {
  if (operation.kind !== 'edge_route_inside' && operation.kind !== 'edge_route_outside') return null
  const lead = operation.xyLeadStrategy === 'set' ? operation.setLead : undefined
  if (!lead || !(lead.length > 0) || (lead.shape === 'arc' && !(lead.radius > 0))) return null
  return lead.in || lead.out || lead.overcut > 0 ? lead : null
}

/** How far from the contour a lead can reach, for sizing the area it is checked in. */
export function setLeadReach(lead: SetLead | null): number {
  if (!lead) return 0
  return lead.shape === 'arc' ? Math.min(lead.length, lead.radius * 2) : lead.length
}

function rotate(vector: Point, radians: number): Point {
  const cos = Math.cos(radians)
  const sin = Math.sin(radians)
  return { x: vector.x * cos - vector.y * sin, y: vector.x * sin + vector.y * cos }
}

/**
 * The lead drawn outwards from the contour: from `anchor`, leaving along
 * `heading` and bearing to `side` (1 is left). A lead-in is the same path
 * walked back.
 */
export function setLeadPath(anchor: Point, heading: Point, side: number, lead: SetLead, arcStep: number): Point[] {
  if (lead.shape === 'line') {
    const direction = rotate(heading, side * (lead.angle * Math.PI) / 180)
    return [anchor, { x: anchor.x + direction.x * lead.length, y: anchor.y + direction.y * lead.length }]
  }
  const sweep = Math.min(Math.PI, lead.length / lead.radius)
  const steps = Math.max(2, Math.ceil(sweep / Math.max(arcStep, 1e-3)))
  const centre = { x: anchor.x - heading.y * side * lead.radius, y: anchor.y + heading.x * side * lead.radius }
  const spoke = { x: anchor.x - centre.x, y: anchor.y - centre.y }
  return Array.from({ length: steps + 1 }, (_, index) => {
    if (index === 0) return anchor
    const turned = rotate(spoke, (side * sweep * index) / steps)
    return { x: centre.x + turned.x, y: centre.y + turned.y }
  })
}

/** Is every point of the lead, sampled a fraction of the cutter apart, where the tool centre may be? */
export function setLeadIsClear(path: Point[], toolDiameter: number, isInsideDomain: (x: number, y: number) => boolean): boolean {
  const spacing = Math.max(toolDiameter * 0.05, 1e-6)
  return path.slice(1).every((to, index) => {
    const from = path[index]
    const samples = Math.max(1, Math.ceil(Math.hypot(to.x - from.x, to.y - from.y) / spacing))
    for (let step = 1; step <= samples; step += 1) {
      const t = step / samples
      if (!isInsideDomain(from.x + (to.x - from.x) * t, from.y + (to.y - from.y) * t)) return false
    }
    return true
  })
}
