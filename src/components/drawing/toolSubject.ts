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

/** What the open drawing tool works on, read from the project. */

import type { CheckedOutline } from '../../sketch/outlineCheck'
import type { Box } from '../../sketch/distort'
import { profilePathLength } from '../../sketch/featureDistribution'
import { INCH_SCALE, joinArea } from '../../sketch/outlineArea'
import { enclosedArea } from '../../sketch/segmentParts'
import type { TrimmableOutline } from '../../sketch/trimOutline'
import { editableProjectFeatures } from '../../store/helpers/activeFace'
import { canReshape, featureOutlines, hasStoredOutline, isReshapedText } from '../../store/helpers/outlineEdits'
import { resolveFeatureInstances, type ResolvedSketchFeature } from '../../store/helpers/resolveFeatures'
import { getProfileBounds, type Project, type SketchProfile } from '../../types/project'

export interface ReshapeSubject {
  ids: string[]
  outlines: SketchProfile[]
}

export interface DistortSubject extends ReshapeSubject {
  box: Box | null
  /** The one or two open lines the shapes are to follow. */
  lines: SketchProfile[]
  /** Whether a text among them was bent before and can be put back. */
  reshapedText: boolean
}

const outlinesOf = (features: readonly ResolvedSketchFeature[]): SketchProfile[] => (
  features.flatMap((feature) => featureOutlines(feature).map((part) => part.profile))
)

export function reshapeSubject(project: Project, sourceIds: readonly string[]): ReshapeSubject {
  const features = resolveFeatureInstances(project, [...sourceIds]).filter(canReshape)
  return { ids: features.map((feature) => feature.id), outlines: outlinesOf(features) }
}

function boxOf(outlines: readonly SketchProfile[]): Box | null {
  if (outlines.length === 0) return null
  const bounds = outlines.map(getProfileBounds)
  return {
    minX: Math.min(...bounds.map((box) => box.minX)),
    maxX: Math.max(...bounds.map((box) => box.maxX)),
    minY: Math.min(...bounds.map((box) => box.minY)),
    maxY: Math.max(...bounds.map((box) => box.maxY)),
  }
}

export function distortSubject(project: Project, sourceIds: readonly string[], followLines: boolean): DistortSubject {
  const features = resolveFeatureInstances(project, [...sourceIds])
  const isLine = (feature: ResolvedSketchFeature) => hasStoredOutline(feature) && !feature.sketch.profile.closed
  // The line may be locked: it is followed, not changed.
  const lines = followLines ? features.filter(isLine) : []
  const shapes = features.filter((feature) => canReshape(feature) && !lines.includes(feature))
  const outlines = outlinesOf(shapes)
  return {
    ids: shapes.map((feature) => feature.id),
    outlines,
    box: boxOf(outlines),
    lines: lines.length <= 2 ? lines.map((line) => line.sketch.profile) : [],
    reshapedText: shapes.some(isReshapedText),
  }
}

export function checkSubject(project: Project, sourceIds: readonly string[]): CheckedOutline[] {
  const chosen = new Set(sourceIds)
  return editableProjectFeatures(project)
    .filter((feature) => feature.visible && feature.kind !== 'stl' && feature.operation !== 'model' && (chosen.size === 0 || chosen.has(feature.id)))
    .flatMap((feature) => featureOutlines(feature).map((part) => ({
      id: feature.id,
      profile: part.profile,
      editable: hasStoredOutline(feature) && canReshape(feature),
      role: part.operation,
    })))
}

export const drawingScale = (project: Project): number => (project.meta.units === 'inch' ? INCH_SCALE : 1)

/** Every visible outline of the face being drawn on; those that cannot be cut still cut others. */
export function trimSubject(project: Project): TrimmableOutline[] {
  return checkSubject(project, []).map(({ id, profile, editable }) => ({ id, profile, editable }))
}

export type FindKind = 'closed' | 'open' | 'circle' | 'text' | 'small'
export const FIND_KINDS: readonly FindKind[] = ['closed', 'open', 'circle', 'text', 'small']

function isCircle({ start, segments, closed }: SketchProfile): boolean {
  const first = segments[0]
  if (!closed || !first || (first.type !== 'circle' && first.type !== 'arc')) return false
  const near = Math.hypot(start.x - first.center.x, start.y - first.center.y) * 1e-4
  return segments.every((segment) => (
    (segment.type === 'circle' || segment.type === 'arc') && Math.hypot(segment.center.x - first.center.x, segment.center.y - first.center.y) <= near
  ))
}

/** Shapes of one kind, on one layer or all; `size` is the limit for small ones. */
export function findShapes(project: Project, kind: FindKind, size: number, layerId: string | null): string[] {
  return editableProjectFeatures(project).filter((feature) => {
    if (!feature.visible || feature.kind === 'stl' || feature.operation === 'model' || (layerId && feature.layerId !== layerId)) return false
    if (kind === 'text') return feature.kind === 'text'
    if (feature.kind === 'text') return false
    const outlines = featureOutlines(feature).map((part) => part.profile)
    if (kind === 'small') {
      const box = boxOf(outlines)
      return !!box && Math.max(box.maxX - box.minX, box.maxY - box.minY) <= size
    }
    if (kind === 'circle') return outlines.every(isCircle)
    return outlines.every((outline) => outline.closed === (kind === 'closed'))
  }).map((feature) => feature.id)
}

export interface ShapeMeasures {
  width: number
  height: number
  length: number
  /** Area inside the closed outlines, without their openings. */
  area: number
}

export function measureShapes(project: Project, ids: readonly string[]): ShapeMeasures | null {
  const outlines = outlinesOf(resolveFeatureInstances(project, [...ids]).filter((feature) => feature.kind !== 'stl' && feature.operation !== 'model'))
  const box = boxOf(outlines)
  if (!box) return null
  const closed = outlines.filter((outline) => outline.closed)
  const areas = joinArea({ outlines: closed, evenOdd: true }, drawingScale(project))
  return {
    width: box.maxX - box.minX,
    height: box.maxY - box.minY,
    length: outlines.reduce((sum, outline) => sum + profilePathLength(outline), 0),
    area: Math.abs(areas.reduce((sum, outline) => sum + enclosedArea(outline), 0)),
  }
}

/** The outlines of the selection, locked shapes too: they are only looked at. */
export function outlineSubject(project: Project, sourceIds: readonly string[]): SketchProfile[] {
  return outlinesOf(resolveFeatureInstances(project, [...sourceIds]).filter((feature) => feature.kind !== 'stl' && feature.operation !== 'model'))
}
