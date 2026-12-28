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


/** Adds, copies, aligns and cuts shapes for the drawing tools, each as one edit of the project. */

import { cutArea, cutLine } from '../../sketch/outlineArea'
import { sortPieces, type OutlineRepair } from '../../sketch/outlineCheck'
import { getProfileBounds, inferFeatureKind, type Bounds2D, type FeatureFolder, type FeatureOperation, type Project, type SketchProfile } from '../../types/project'
import { getFeatureGeometryBounds } from '../../text'
import { activeFace, aroundSheetAuthoringRefused } from './activeFace'
import { buildShapeFeature } from './buildShapeFeature'
import { layerForNewFeature } from './drawingLayers'
import { createFeatureInstance, createSnapshotDefinition } from './featureDefinitions'
import { applyTranslatedFeatureOffsets } from './featureMutations'
import { sectionForOperation } from './featureRoles'
import { nextUniqueGeneratedId } from './ids'
import { syncFeatureTreeProject } from './normalize'
import { applyOutlineRepair, canReshape, hasStoredOutline, reshapeFeatures } from './outlineEdits'
import { resolveFeatureInstance, resolveFeatureInstances } from './resolveFeatures'

export interface NewShape {
  profile: SketchProfile
  name: string
  /** Absent: a line for open outlines, and for closed ones what a drawn shape would be there. */
  operation?: 'line' | 'construction'
}

/** More shapes than this go into a folder of their own. */
const LOOSE_SHAPES = 3

/** Adds outlines the way drawn shapes are added: on the active face and layer. Returns their ids. */
export function insertShapes(project: Project, shapes: readonly NewShape[], folderName: string): { project: Project; ids: string[] } {
  const face = activeFace(project)
  const drafts = shapes.map(({ profile, name, operation }) => (
    buildShapeFeature(project, operation ?? 'feature', 'composite', profile, name, project.stock.thickness)
  ))
  if (drafts.length === 0 || drafts.some((draft) => aroundSheetAuthoringRefused(project, face, draft.operation))) return { project, ids: [] }
  const folders: FeatureFolder[] = [...project.featureFolders]
  const tree = [...project.featureTree]
  let folderId: string | null = null
  if (drafts.length > LOOSE_SHAPES) {
    folderId = nextUniqueGeneratedId(project, 'fg')
    folders.push({ id: folderId, name: folderName, collapsed: true, grouped: true, section: sectionForOperation(drafts[0].operation) })
    tree.push({ type: 'folder', folderId })
  }
  const definitions = { ...project.featureDefinitions }
  const rows = drafts.map((draft) => {
    const { definition } = createSnapshotDefinition({ ...project, featureDefinitions: definitions }, {
      profile: draft.sketch.profile, kind: inferFeatureKind(draft.sketch.profile), operation: draft.operation,
    })
    definitions[definition.id] = definition
    const id = nextUniqueGeneratedId(project, 'f')
    const layerId = layerForNewFeature(project)
    if (folderId === null) tree.push({ type: 'feature', featureId: id })
    return createFeatureInstance({ ...draft, id, folderId, authoringFace: face, ...(layerId ? { layerId } : {}) }, definition.id)
  })
  return {
    ids: rows.map(({ id }) => id),
    project: syncFeatureTreeProject({
      ...project, featureDefinitions: definitions, featureFolders: folders, featureTree: tree, features: [...project.features, ...rows],
    }),
  }
}

/** Text and generated shapes as plain outlines; the others are left as they are. */
function withStoredOutlines(project: Project, ids: readonly string[]): { project: Project; ids: string[] } {
  let next = project
  const all = ids.flatMap((id) => {
    const feature = resolveFeatureInstance(next, id)
    if (!feature || !canReshape(feature)) return []
    if (hasStoredOutline(feature)) return [id]
    const result = reshapeFeatures(next, [id], (profile) => profile)
    next = result.project
    return result.ids
  })
  return { project: next, ids: all }
}

/** Puts several outlines, or none, in the place of each feature's one. */
export function replaceOutlines(project: Project, parts: ReadonlyMap<string, readonly SketchProfile[]>): Project {
  const repair: OutlineRepair = { changed: new Map(), removed: new Map(), added: new Map() }
  for (const [id, outlines] of parts) {
    const [first, ...others] = sortPieces(outlines)
    if (!first) repair.removed.set(id, null)
    else {
      repair.changed.set(id, first.profile)
      if (others.length > 0) repair.added.set(id, others)
    }
  }
  return applyOutlineRepair(project, repair)
}

/** Whether an operation stands for an area, which stays closed when it is cut. */
const isArea = (operation: FeatureOperation): boolean => operation !== 'line' && operation !== 'construction'

/** Cuts shapes along a closed one and keeps what lies inside it, or outside. */
export function clipShapes(
  project: Project, ids: readonly string[], maskId: string, keep: 'inside' | 'outside', scale: number,
): { project: Project; ids: string[] } {
  const mask = resolveFeatureInstance(project, maskId)
  if (!mask) return { project, ids: [] }
  const outlines = maskOutlines(project, maskId)
  const plain = withStoredOutlines(project, ids.filter((id) => id !== maskId))
  const parts = new Map(plain.ids.flatMap((id): [string, readonly SketchProfile[]][] => {
    const feature = resolveFeatureInstance(plain.project, id)
    if (!feature) return []
    const { profile } = feature.sketch
    const area = { outlines, evenOdd: true }
    const left = profile.closed && isArea(feature.operation)
      ? cutArea({ outlines: [profile], evenOdd: false }, area, scale, keep)
      : cutLine(profile, area, scale, keep)
    return left.length === 1 && left[0] === profile ? [] : [[id, left]]
  }))
  const result = replaceOutlines(plain.project, parts)
  const known = new Set(result.features.map(({ id }) => id))
  return { project: result, ids: plain.ids.filter((id) => known.has(id)) }
}

/** The closed outlines of a feature, to cut others with. */
export function maskOutlines(project: Project, id: string): SketchProfile[] {
  const feature = resolveFeatureInstance(project, id)
  if (!feature) return []
  const stored = hasStoredOutline(feature) ? [feature.sketch.profile] : outlinesOfText(project, id)
  return stored.filter((profile) => profile.closed)
}

function outlinesOfText(project: Project, id: string): SketchProfile[] {
  const plain = reshapeFeatures(project, [id], (profile) => profile)
  return resolveFeatureInstances(plain.project, plain.ids).map((feature) => feature.sketch.profile)
}

/** The shapes again, as rows of their own beside the originals. */
export function copyShapes(project: Project, ids: readonly string[]): { project: Project; ids: string[] } {
  const copies = new Map<string, string>()
  const features = project.features.flatMap((feature) => {
    if (!ids.includes(feature.id)) return [feature]
    const id = nextUniqueGeneratedId(project, 'f')
    copies.set(feature.id, id)
    return [feature, { ...feature, id, constraints: [] }]
  })
  const featureTree = project.featureTree.flatMap((entry) => {
    const copy = entry.type === 'feature' ? copies.get(entry.featureId) : undefined
    return copy ? [entry, { type: 'feature' as const, featureId: copy }] : [entry]
  })
  return { project: syncFeatureTreeProject({ ...project, features, featureTree }), ids: ids.flatMap((id) => copies.get(id) ?? []) }
}

export type AlignEdge = 'left' | 'center' | 'right' | 'top' | 'middle' | 'bottom'
export type AlignTo = 'material' | 'last' | 'selection'

function union(boxes: readonly Bounds2D[]): Bounds2D {
  return {
    minX: Math.min(...boxes.map((box) => box.minX)), maxX: Math.max(...boxes.map((box) => box.maxX)),
    minY: Math.min(...boxes.map((box) => box.minY)), maxY: Math.max(...boxes.map((box) => box.maxY)),
  }
}

/** Moves shapes to an edge or the middle of the material, of the shape selected last, or of all of them. */
export function alignShapes(project: Project, ids: readonly string[], edges: readonly AlignEdge[], to: AlignTo, together: boolean): Project {
  const features = resolveFeatureInstances(project, [...ids])
  const boxes = new Map(features.map((feature) => [feature.id, getFeatureGeometryBounds(feature)]))
  const last = ids.at(-1)
  const anchor = to === 'last' && last !== undefined ? boxes.get(last) : undefined
  const target = to === 'material' ? getProfileBounds(project.stock.profile) : anchor ?? (boxes.size > 0 ? union([...boxes.values()]) : null)
  const moving = features.filter((feature) => !feature.locked && !(to === 'last' && feature.id === last))
  if (!target || moving.length === 0) return project
  const group = union(moving.map((feature) => boxes.get(feature.id)!))
  const offsets = new Map(moving.map((feature) => {
    const box = together ? group : boxes.get(feature.id)!
    let [dx, dy] = [0, 0]
    for (const edge of edges) {
      if (edge === 'left') dx = target.minX - box.minX
      if (edge === 'right') dx = target.maxX - box.maxX
      if (edge === 'center') dx = (target.minX + target.maxX - box.minX - box.maxX) / 2
      if (edge === 'top') dy = target.minY - box.minY
      if (edge === 'bottom') dy = target.maxY - box.maxY
      if (edge === 'middle') dy = (target.minY + target.maxY - box.minY - box.maxY) / 2
    }
    return [feature.id, { dx, dy }] as const
  }))
  if ([...offsets.values()].every(({ dx, dy }) => Math.abs(dx) < 1e-9 && Math.abs(dy) < 1e-9)) return project
  return { ...project, features: applyTranslatedFeatureOffsets(project, offsets) }
}
