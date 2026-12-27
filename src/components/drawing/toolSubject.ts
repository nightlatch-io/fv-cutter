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
import { editableProjectFeatures } from '../../store/helpers/activeFace'
import { canReshape, featureOutlines, hasStoredOutline } from '../../store/helpers/outlineEdits'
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
