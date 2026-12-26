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
 * DXF export: outlines as release 12 polylines, which every CNC and CAD program
 * reads. Straight lines and arcs are exact. Release 12 has no free curves, so
 * those become short lines that stay within a hundredth of a millimetre.
 */

import { convertLength } from '../../utils/units'
import type { Point, Project, SketchProfile } from '../../types/project'
import { designLines, designLinesOrigin } from './designLines'
import type { ModelExportFormat } from './types'

const CURVE_TOLERANCE_MM = 0.01

interface Vertex extends Point {
  /** A quarter of the tangent of the arc to the next vertex; 0 for a straight line. */
  bulge: number
}

function number(value: number): string {
  const text = value.toFixed(6).replace(/\.?0+$/, '')
  return text === '-0' ? '0' : text
}

/** Enough equal steps for the curve to stay within the tolerance of its chords. */
function curveSteps(a: Point, b: Point, c: Point, d: Point, tolerance: number): number {
  const bend = Math.max(
    Math.hypot(a.x - 2 * b.x + c.x, a.y - 2 * b.y + c.y),
    Math.hypot(b.x - 2 * c.x + d.x, b.y - 2 * c.y + d.y),
  )
  return Math.min(1000, Math.max(1, Math.ceil(Math.sqrt((0.75 * bend) / tolerance))))
}

/** The vertices of an outline, y still down; a mirrored arc turns the other way, which the caller handles. */
function vertices(profile: SketchProfile, tolerance: number): Vertex[] {
  const out: Vertex[] = [{ ...profile.start, bulge: 0 }]
  let at = profile.start
  for (const segment of profile.segments) {
    if (segment.type === 'bezier') {
      const { control1: b, control2: c, to: d } = segment
      const steps = curveSteps(at, b, c, d, tolerance)
      for (let i = 1; i <= steps; i += 1) {
        const t = i / steps
        const s = 1 - t
        const [p, q, r, u] = [s * s * s, 3 * s * s * t, 3 * s * t * t, t * t * t]
        out.push({ x: p * at.x + q * b.x + r * c.x + u * d.x, y: p * at.y + q * b.y + r * c.y + u * d.y, bulge: 0 })
      }
      at = d
    } else if (segment.type === 'arc') {
      const angle = (p: Point): number => Math.atan2(p.y - segment.center.y, p.x - segment.center.x)
      let sweep = angle(segment.to) - angle(at)
      if (segment.clockwise && sweep > 0) sweep -= Math.PI * 2
      else if (!segment.clockwise && sweep < 0) sweep += Math.PI * 2
      out[out.length - 1].bulge = Math.tan(sweep / 4)
      out.push({ ...segment.to, bulge: 0 })
      at = segment.to
    } else if (segment.type === 'circle') {
      // Two half circles.
      const bulge = segment.clockwise ? -1 : 1
      out[out.length - 1].bulge = bulge
      out.push({ x: 2 * segment.center.x - at.x, y: 2 * segment.center.y - at.y, bulge }, { ...at, bulge: 0 })
    } else {
      out.push({ ...segment.to, bulge: 0 })
      at = segment.to
    }
  }
  const last = out[out.length - 1]
  if (profile.closed && out.length > 1 && Math.hypot(last.x - out[0].x, last.y - out[0].y) <= tolerance) out.pop()
  return out
}

/** Release 12 allows few characters in a layer name. */
function layerName(name: string): string {
  return name.normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/[^A-Za-z0-9_$-]+/g, '_').slice(0, 31).replace(/^_+$/, '') || '0'
}

export function buildDesignDxf(project: Project): string {
  const { units } = project.meta
  const tolerance = convertLength(CURVE_TOLERANCE_MM, 'mm', units)
  const origin = designLinesOrigin(project)
  const lines = designLines(project).map((line) => ({ ...line, layer: layerName(line.layer) }))
  const layers = [...new Set(['0', ...lines.map((line) => line.layer)])]
  const out: (string | number)[] = [
    0, 'SECTION', 2, 'HEADER',
    9, '$ACADVER', 1, 'AC1009',
    9, '$INSUNITS', 70, units === 'inch' ? 1 : 4,
    9, '$MEASUREMENT', 70, units === 'inch' ? 0 : 1,
    0, 'ENDSEC',
    0, 'SECTION', 2, 'TABLES',
    0, 'TABLE', 2, 'LTYPE', 70, 1,
    0, 'LTYPE', 2, 'CONTINUOUS', 70, 0, 3, 'Solid line', 72, 65, 73, 0, 40, '0',
    0, 'ENDTAB',
    0, 'TABLE', 2, 'LAYER', 70, layers.length,
    // AutoCAD's seven plain colors, one layer after another.
    ...layers.flatMap((name, i) => [0, 'LAYER', 2, name, 70, 0, 62, i === 0 ? 7 : ((i - 1) % 7) + 1, 6, 'CONTINUOUS']),
    0, 'ENDTAB',
    0, 'ENDSEC',
    0, 'SECTION', 2, 'ENTITIES',
  ]
  for (const { layer, profile } of lines) {
    out.push(0, 'POLYLINE', 8, layer, 66, 1, 10, '0', 20, '0', 30, '0', 70, profile.closed ? 1 : 0)
    for (const { x, y, bulge } of vertices(profile, tolerance)) {
      out.push(0, 'VERTEX', 8, layer, 10, number(x - origin.x), 20, number(origin.y - y), 30, '0')
      // Turning y up mirrors the drawing, and with it the way arcs go.
      if (bulge !== 0) out.push(42, number(-bulge))
    }
    out.push(0, 'SEQEND', 8, layer)
  }
  out.push(0, 'ENDSEC', 0, 'EOF')
  return `${out.join('\n')}\n`
}

export const dxfExportFormat: ModelExportFormat<null> = {
  id: 'dxf',
  name: 'DXF (2D outlines)',
  extension: 'dxf',
  mimeType: 'image/vnd.dxf',
  kind: '2d',
  defaultOptions: null,
  renderOptions: () => null,
  export: ({ project }) => ({ data: buildDesignDxf(project), encoding: 'text' }),
}
