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
 * Replaces the outlines of features in place: same row, same depth, same
 * layer, same operations. Generated shapes become plain outlines first, and so
 * does text unless the change can be kept with it.
 */

import type { FeatureDefinition, FeatureFolder, FeatureInstance, FeatureOperation, Project, SketchProfile, TextReshape } from '../../types/project'
import { inferFeatureKind, profileVertices } from '../../types/project'
import { isCannedFeature, cannedShapeIsModel, resolveCannedShapeShapes } from '../../cannedShapes'
import { resolveTextFeatureShapes } from '../../text'
import { reshapeFrame } from '../../text/textReshape'
import type { OutlineRepair } from '../../sketch/outlineCheck'
import { createFeatureInstance, gcOrphanedDefinitions } from './featureDefinitions'
import { sectionForOperation } from './featureRoles'
import { nextUniqueGeneratedId } from './ids'
import { syncFeatureTreeProject } from './normalize'
import { resolveFeatureInstance, type ResolvedSketchFeature } from './resolveFeatures'

interface OutlinePart {
  profile: SketchProfile
  operation: FeatureOperation
  name: string
}

/** Every outline a feature draws, with what it does there. */
export function featureOutlines(feature: ResolvedSketchFeature): OutlinePart[] {
  if (feature.kind === 'text') return resolveTextFeatureShapes(feature)
  if (isCannedFeature(feature)) {
    return resolveCannedShapeShapes(feature).slice().sort((a, b) => a.depth - b.depth)
      .map((shape, i) => ({ profile: shape.profile, operation: shape.operation, name: shape.name ?? (i === 0 ? feature.name : `${feature.name} ${i + 1}`) }))
  }
  return [{ profile: feature.sketch.profile, operation: feature.operation, name: feature.name }]
}

/** Models have a mesh, not an outline, and locked features are not to be touched. */
export function canReshape(feature: ResolvedSketchFeature): boolean {
  return !feature.locked && feature.kind !== 'stl' && feature.operation !== 'model' && !(feature.canned && cannedShapeIsModel(feature.canned))
}

/** Text and generated shapes hold no outline of their own. */
export function hasStoredOutline(feature: ResolvedSketchFeature): boolean {
  return feature.kind !== 'text' && feature.kind !== 'stl' && !isCannedFeature(feature)
}

function outlineDefinition(id: string, profile: SketchProfile, operation: FeatureOperation, source: ResolvedSketchFeature): FeatureDefinition {
  return {
    id,
    kind: inferFeatureKind(profile),
    profile,
    dimensions: [],
    text: null,
    stl: null,
    operation,
    ...(operation === 'region' ? { regionMaskMode: source.regionMaskMode ?? 'include' } : {}),
  }
}

/** Points operations at what replaced their features. */
function retarget(project: Project, replaced: ReadonlyMap<string, readonly string[]>): Project {
  if (replaced.size === 0) return project
  return {
    ...project,
    operations: project.operations.map((operation) => {
      if (operation.target.source !== 'features' || !operation.target.featureIds.some((id) => replaced.has(id))) return operation
      const featureIds = [...new Set(operation.target.featureIds.flatMap((id) => replaced.get(id) ?? [id]))]
      return { ...operation, target: { ...operation.target, featureIds } }
    }),
  }
}

/** Distances measured from an outline that has changed or gone no longer hold. */
function invalidateConstraints(features: FeatureInstance[], changed: ReadonlySet<string>): FeatureInstance[] {
  return features.map((feature) => (
    feature.constraints.some((entry) => changed.has(entry.reference_feature_id ?? entry.segment_ids[0] ?? ''))
      ? {
          ...feature,
          constraints: feature.constraints.map((entry) => (
            entry.type === 'fixed_distance' && changed.has(entry.reference_feature_id ?? entry.segment_ids[0] ?? '')
              ? { ...entry, is_invalid: true, error_message: 'Reference feature was changed' }
              : entry
          )),
        }
      : feature
  ))
}

function finish(project: Project): Project {
  return syncFeatureTreeProject({
    ...project,
    featureDefinitions: gcOrphanedDefinitions(
      project.features, project.featureDefinitions, project.stock.sourceFeature, project.stock.shaped?.side,
    ).definitions,
  })
}

/** A change that text can keep and go through again when it is retyped. */
export type KeptReshape = TextReshape extends infer T ? T extends TextReshape ? Omit<T, 'frame' | 'grown'> : never : never

/**
 * Sends every outline of the given features through `reshape`. Text that can
 * hold the same change as `kept` stays text. Returns the ids that now carry them.
 */
export function reshapeFeatures(
  project: Project,
  ids: readonly string[],
  reshape: (profile: SketchProfile) => SketchProfile,
  kept?: KeptReshape,
): { project: Project; ids: string[] } {
  let next = project
  const replaced = new Map<string, string[]>()
  for (const id of ids) {
    const source = resolveFeatureInstance(next, id)
    if (!source || !canReshape(source)) continue
    const frame = kept && source.text ? reshapeFrame(profileVertices(source.sketch.profile)) : null
    if (frame && source.text) {
      // A definition of its own: linked copies of the text keep their shape.
      const definitionId = nextUniqueGeneratedId(next, 'def-')
      const definition = next.featureDefinitions[source.definitionId]
      const text = { ...source.text, reshape: [...(source.text.reshape ?? []), { ...kept, frame } as TextReshape] }
      replaced.set(id, [id])
      next = {
        ...next,
        featureDefinitions: { ...next.featureDefinitions, [definitionId]: { ...definition, id: definitionId, text } },
        features: next.features.map((feature) => (feature.id === id ? { ...feature, definitionId } : feature)),
      }
      continue
    }
    const parts = featureOutlines(source)
    if (parts.length === 0) continue
    const definitions = { ...next.featureDefinitions }
    const folders: FeatureFolder[] = [...next.featureFolders]
    const tree = [...next.featureTree]
    let folderId = source.folderId
    if (parts.length > 1 && folderId === null) {
      folderId = nextUniqueGeneratedId(next, 'fg')
      folders.push({ id: folderId, name: source.name, collapsed: true, grouped: true, section: sectionForOperation(source.operation) })
      const at = tree.findIndex((entry) => entry.type === 'feature' && entry.featureId === id)
      tree.splice(at < 0 ? tree.length : at, at < 0 ? 0 : 1, { type: 'folder', folderId })
    }
    const rows = parts.map((part, index): FeatureInstance => {
      const definitionId = nextUniqueGeneratedId(next, 'def-')
      definitions[definitionId] = outlineDefinition(definitionId, reshape(part.profile), part.operation, source)
      return createFeatureInstance({
        ...source,
        // The first outline keeps the row, so a single shape stays the same feature.
        id: index === 0 ? id : nextUniqueGeneratedId(next, 'f'),
        name: parts.length === 1 ? source.name : part.name,
        kind: 'composite',
        folderId,
        textLayout: null,
        sketch: { ...source.sketch, constraints: [] },
      }, definitionId)
    })
    replaced.set(id, rows.map((row) => row.id))
    next = {
      ...next,
      featureDefinitions: definitions,
      featureFolders: folders,
      featureTree: tree,
      features: next.features.flatMap((feature) => (feature.id === id ? rows : [feature])),
    }
  }
  if (replaced.size === 0) return { project, ids: [] }
  next = { ...next, features: invalidateConstraints(next.features, new Set(replaced.keys())) }
  return { project: finish(retarget(next, replaced)), ids: [...replaced.values()].flat() }
}

/** Whether a text holds distortions that can be taken back. */
export function isReshapedText(feature: ResolvedSketchFeature): boolean {
  return !feature.locked && !!feature.text?.reshape?.length
}

/** Takes the last distortion of every given text back. */
export function undoTextReshape(project: Project, ids: readonly string[]): Project {
  const definitions = { ...project.featureDefinitions }
  const features = project.features.map((feature) => {
    const source = ids.includes(feature.id) ? resolveFeatureInstance(project, feature.id) : null
    if (!source?.text || !isReshapedText(source)) return feature
    const definitionId = nextUniqueGeneratedId({ ...project, featureDefinitions: definitions }, 'def-')
    const { reshape, ...text } = source.text
    const rest = reshape!.slice(0, -1)
    definitions[definitionId] = { ...definitions[feature.definitionId], id: definitionId, text: { ...text, ...(rest.length > 0 ? { reshape: rest } : {}) } }
    return { ...feature, definitionId }
  })
  return finish({ ...project, featureDefinitions: definitions, features })
}

/** What an opening in a shape does; for lines and regions there is no such thing. */
function openingIn(operation: FeatureOperation): FeatureOperation {
  if (operation === 'add') return 'subtract'
  return operation === 'subtract' ? 'add' : operation
}

/** Writes back what `repairOutlines` changed and removed. */
export function applyOutlineRepair(project: Project, repair: OutlineRepair): Project {
  const definitions = { ...project.featureDefinitions }
  const extra = new Map<string, string[]>()
  const row = (source: ResolvedSketchFeature, profile: SketchProfile, operation: FeatureOperation, id: string, name: string): FeatureInstance => {
    const definitionId = nextUniqueGeneratedId({ ...project, featureDefinitions: definitions }, 'def-')
    definitions[definitionId] = outlineDefinition(definitionId, profile, operation, source)
    return createFeatureInstance({ ...source, id, name, textLayout: null, sketch: { ...source.sketch, constraints: [] } }, definitionId)
  }
  const features = project.features.flatMap((feature): FeatureInstance[] => {
    if (repair.removed.has(feature.id)) return []
    const profile = repair.changed.get(feature.id)
    const source = profile && resolveFeatureInstance(project, feature.id)
    if (!profile || !source) return [feature]
    const others = (repair.added.get(feature.id) ?? []).map((part, index) => (
      row(source, part.profile, part.hole ? openingIn(source.operation) : source.operation, nextUniqueGeneratedId(project, 'f'), `${source.name} ${index + 2}`)
    ))
    if (others.length > 0) extra.set(feature.id, others.map(({ id }) => id))
    return [row(source, profile, source.operation, feature.id, source.name), ...others]
  })
  const finalId = (id: string): string | null => {
    let at: string | null = id
    while (at !== null && repair.removed.has(at)) at = repair.removed.get(at) ?? null
    return at
  }
  const replaced = new Map([...repair.removed.keys(), ...extra.keys()].map((id) => {
    const kept = finalId(id)
    return [id, kept === null ? [] : [kept, ...(extra.get(kept) ?? [])]] as const
  }))
  const touched = new Set([...repair.changed.keys(), ...repair.removed.keys()])
  return finish(retarget({ ...project, featureDefinitions: definitions, features: invalidateConstraints(features, touched) }, replaced))
}
