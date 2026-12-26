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

/** EPS export: outlines at true size as thin black lines, with every curve kept as a curve. */

import { convertLength } from '../../utils/units'
import type { Point, Project, SketchProfile } from '../../types/project'
import { designLines, designLinesBounds } from './designLines'
import type { ModelExportFormat } from './types'

const LINE_WIDTH_PT = 0.25
const DEGREES = 180 / Math.PI

function number(value: number): string {
  const text = value.toFixed(4).replace(/\.?0+$/, '')
  return text === '-0' ? '0' : text
}

export function buildDesignEps(project: Project): string {
  const lines = designLines(project)
  const bounds = designLinesBounds(lines) ?? { minX: 0, minY: 0, maxX: 0, maxY: 0 }
  const scale = convertLength(1, project.meta.units, 'inch') * 72
  const at = (p: Point): string => `${number((p.x - bounds.minX) * scale + LINE_WIDTH_PT)} ${number((bounds.maxY - p.y) * scale + LINE_WIDTH_PT)}`

  const path = (profile: SketchProfile): string => {
    const out = [`${at(profile.start)} m`]
    let from = profile.start
    for (const segment of profile.segments) {
      if (segment.type === 'bezier') out.push(`${at(segment.control1)} ${at(segment.control2)} ${at(segment.to)} c`)
      else if (segment.type === 'line') out.push(`${at(segment.to)} l`)
      else {
        const { center } = segment
        // Turning y up mirrors the drawing, and with it the way arcs go.
        const angle = (p: Point): number => Math.atan2(center.y - p.y, p.x - center.x) * DEGREES
        const radius = Math.hypot(from.x - center.x, from.y - center.y) * scale
        const start = angle(from)
        const full = segment.type === 'circle'
        const end = full ? start + (segment.clockwise ? 360 : -360) : angle(segment.to)
        out.push(`${at(center)} ${number(radius)} ${number(start)} ${number(end)} ${segment.clockwise ? 'arc' : 'arcn'}`)
      }
      if (segment.type !== 'circle') from = segment.to
    }
    return `${out.join('\n')}\n${profile.closed ? 'h ' : ''}s`
  }

  const [width, height] = [bounds.maxX - bounds.minX, bounds.maxY - bounds.minY].map((size) => size * scale + LINE_WIDTH_PT * 2)
  return [
    '%!PS-Adobe-3.0 EPSF-3.0',
    '%%Creator: FV cutter',
    `%%BoundingBox: 0 0 ${Math.ceil(width)} ${Math.ceil(height)}`,
    `%%HiResBoundingBox: 0 0 ${number(width)} ${number(height)}`,
    '%%LanguageLevel: 2',
    '%%EndComments',
    '%%BeginProlog',
    '10 dict begin',
    '/m {moveto} bind def /l {lineto} bind def /c {curveto} bind def /h {closepath} bind def /s {stroke} bind def',
    '%%EndProlog',
    `${LINE_WIDTH_PT} setlinewidth 0 setgray 1 setlinejoin 1 setlinecap`,
    ...lines.map((line) => path(line.profile)),
    'end',
    'showpage',
    '%%EOF',
    '',
  ].join('\n')
}

export const epsExportFormat: ModelExportFormat<null> = {
  id: 'eps',
  name: 'EPS (2D outlines)',
  extension: 'eps',
  mimeType: 'application/postscript',
  kind: '2d',
  defaultOptions: null,
  renderOptions: () => null,
  export: ({ project }) => ({ data: buildDesignEps(project), encoding: 'text' }),
}
