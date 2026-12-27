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
 * Star: like the regular polygon, with every second vertex pulled in towards
 * the centre. `inner` is the inner radius as a percentage of `size`, so
 * resizing keeps the look of the star.
 */

import { polygonProfile, type CannedShapeParams, type SketchProfile } from '../../types/project'
import { defineCannedShape } from '../types'
import { STAR_CANNED_KIND } from './kinds'
import type { CannedShapeEditorRequest } from './editorRequest'

export const STAR_MIN_POINTS = 3
export const STAR_MAX_POINTS = 50
export const STAR_DEFAULT_POINTS = 5
/** The five-point star whose edges line up. */
export const STAR_DEFAULT_INNER = 38.2

export type StarCannedParams = CannedShapeParams & {
  points: number
  /** Centre to tip. */
  size: number
  /** Inner radius, percent of `size`. */
  inner: number
  /** Degrees, first tip. */
  rotation: number
}

export function starProfile(cx: number, cy: number, points: number, size: number, inner: number, firstTipAngle: number): SketchProfile {
  return polygonProfile(Array.from({ length: points * 2 }, (_, i) => {
    const radius = i % 2 === 0 ? size : (size * inner) / 100
    const angle = firstTipAngle + (i * Math.PI) / points
    return { x: cx + radius * Math.cos(angle), y: cy + radius * Math.sin(angle) }
  }))
}

export function normalizeStarParams(value: CannedShapeParams): StarCannedParams | null {
  const points = Math.round(Number(value.points))
  const size = Number(value.size)
  const inner = Number(value.inner)
  const rotation = Number(value.rotation)
  if (!Number.isFinite(points) || points < STAR_MIN_POINTS || points > STAR_MAX_POINTS) return null
  if (!Number.isFinite(size) || size <= 0) return null
  if (!Number.isFinite(inner) || inner < 1 || inner > 100) return null
  if (!Number.isFinite(rotation)) return null
  return { points, size, inner, rotation }
}

export const starCannedShape = defineCannedShape<StarCannedParams>({
  kind: STAR_CANNED_KIND,
  labelKey: 'canned.star.name',
  generate: (params) => [{
    profile: starProfile(0, 0, params.points, params.size, params.inner, (params.rotation * Math.PI) / 180),
  }],
  normalizeParams: normalizeStarParams,
  convertParams: (params, convertLength) => ({ ...params, size: convertLength(params.size) }),
  summary: (params) => ({
    key: 'canned.star.summary',
    values: { points: params.points, size: params.size, inner: params.inner, rotation: params.rotation },
  }),
})

export const STAR_EDITOR_REQUEST: CannedShapeEditorRequest = {
  kind: STAR_CANNED_KIND,
  labelKey: 'canned.star.name',
  fields: [
    { key: 'points', labelKey: 'canvas.param.starPoints', integer: true },
    { key: 'size', labelKey: 'canvas.field.size' },
    { key: 'inner', labelKey: 'canvas.param.starInner' },
    { key: 'rotation', labelKey: 'canvas.field.rotation' },
  ],
  normalize: normalizeStarParams,
}
