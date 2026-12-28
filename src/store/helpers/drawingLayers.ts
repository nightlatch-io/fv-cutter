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

/** Pure edits of a project's drawing layers and guidelines. */

import { LAYER_COLORS } from '../../engine/designPrint/printPalette'
import type { DrawingLayer, Guideline, Point, Project } from '../../types/project'
import { nextUniqueGeneratedId } from './ids'

const NO_LAYERS: readonly DrawingLayer[] = []
export const drawingLayers = (project: Pick<Project, 'layers'>): readonly DrawingLayer[] => project.layers ?? NO_LAYERS

function freeId(project: Project, prefix: string): string {
  const used = new Set([...(project.layers ?? []), ...(project.guidelines ?? [])].map((entry) => entry.id))
  let id = nextUniqueGeneratedId(project, prefix)
  while (used.has(id)) id = nextUniqueGeneratedId(project, prefix)
  return id
}

export function layerForNewFeature(project: Pick<Project, 'layers' | 'activeLayerId'>, wanted?: string | null): string | undefined {
  const known = (id: string | null | undefined): string | undefined => drawingLayers(project).find((layer) => layer.id === id)?.id
  return known(wanted) ?? known(project.activeLayerId)
}

function uniqueLayerName(project: Project, name: string): string {
  const taken = new Set(drawingLayers(project).map((layer) => layer.name))
  if (!taken.has(name)) return name
  let suffix = 2
  while (taken.has(`${name} ${suffix}`)) suffix += 1
  return `${name} ${suffix}`
}

/** Adds a layer and makes it the one new features join. */
export function addLayer(project: Project, name: string): Project {
  const layers = drawingLayers(project)
  const used = new Set(layers.map((layer) => layer.color))
  const layer: DrawingLayer = {
    id: freeId(project, 'layer'),
    name: uniqueLayerName(project, name),
    color: LAYER_COLORS.find((color) => !used.has(color)) ?? LAYER_COLORS[layers.length % LAYER_COLORS.length],
    visible: true,
    locked: false,
  }
  return { ...project, layers: [...layers, layer], activeLayerId: layer.id }
}

export function updateLayer(project: Project, id: string, patch: Partial<Omit<DrawingLayer, 'id'>>): Project {
  const layer = drawingLayers(project).find((entry) => entry.id === id)
  if (!layer) return project
  const next = { ...layer, ...patch }
  const features = patch.visible === undefined && patch.locked === undefined ? project.features : project.features.map((feature) => (
    feature.layerId === id
      ? { ...feature, visible: patch.visible ?? feature.visible, locked: patch.locked ?? feature.locked }
      : feature
  ))
  return {
    ...project,
    features,
    layers: drawingLayers(project).map((entry) => (entry.id === id ? next : entry)),
    // Drawing on a layer that cannot be seen or changed would look like nothing happened.
    activeLayerId: project.activeLayerId === id && (!next.visible || next.locked) ? null : project.activeLayerId ?? null,
  }
}

/** Makes `id` the layer new features join, showing and unlocking it. */
export function activateLayer(project: Project, id: string | null): Project {
  if (id === null) return { ...project, activeLayerId: null }
  const layer = drawingLayers(project).find((entry) => entry.id === id)
  if (!layer) return project
  const usable = layer.visible && !layer.locked
    ? project
    : updateLayer(project, id, { ...(layer.visible ? {} : { visible: true }), ...(layer.locked ? { locked: false } : {}) })
  return { ...usable, activeLayerId: id }
}

/** Removes a layer; its features stay, on no layer and no longer hidden or locked by it. */
export function removeLayer(project: Project, id: string): Project {
  const layer = drawingLayers(project).find((entry) => entry.id === id)
  if (!layer) return project
  return {
    ...project,
    layers: drawingLayers(project).filter((entry) => entry.id !== id),
    activeLayerId: project.activeLayerId === id ? null : project.activeLayerId ?? null,
    features: project.features.map((feature) => {
      if (feature.layerId !== id) return feature
      const { layerId, ...rest } = feature
      void layerId
      return { ...rest, visible: layer.visible ? rest.visible : true, locked: layer.locked ? false : rest.locked }
    }),
  }
}

/** Moves features to a layer, or off every layer with null. They take on whether that layer is hidden or locked. */
export function moveToLayer(project: Project, featureIds: readonly string[], id: string | null): Project {
  const ids = new Set(featureIds)
  const layer = id === null ? null : drawingLayers(project).find((entry) => entry.id === id)
  if (layer === undefined) return project
  return {
    ...project,
    features: project.features.map((feature) => {
      if (!ids.has(feature.id)) return feature
      const { layerId, ...rest } = feature
      void layerId
      return layer
        ? { ...rest, layerId: layer.id, visible: rest.visible && layer.visible, locked: rest.locked || layer.locked }
        : rest
    }),
  }
}

/** Gives features read from a file the layers they were on there, reusing layers with the same name. */
export function layerByName(project: Project, name: string, color?: string): { project: Project; id: string } {
  const found = drawingLayers(project).find((layer) => layer.name === name)
  if (found) return { project, id: found.id }
  const added = addLayer(project, name)
  const id = added.activeLayerId!
  const next = color ? updateLayer(added, id, { color }) : added
  return { project: { ...next, activeLayerId: project.activeLayerId ?? null }, id }
}

export function addGuideline(project: Project, axis: Guideline['axis'], position: number): Project {
  return { ...project, guidelines: [...(project.guidelines ?? []), { id: freeId(project, 'guide'), axis, position }] }
}

export function moveGuideline(project: Project, id: string, position: number): Project {
  return { ...project, guidelines: (project.guidelines ?? []).map((guide) => (guide.id === id ? { ...guide, position } : guide)) }
}

export function changeGuideline(project: Project, id: string, change: Partial<Pick<Guideline, 'position' | 'tilt' | 'across' | 'locked'>>): Project {
  return { ...project, guidelines: (project.guidelines ?? []).map((guide) => (guide.id === id ? { ...guide, ...change } : guide)) }
}

/** A point on a guideline and the way it runs. */
export function guidelineRay({ axis, position, tilt = 0, across = 0 }: Omit<Guideline, 'id'>): { at: Point; direction: Point } {
  // Level lines run right and upright ones up; turning is counterclockwise with Y pointing down.
  const angle = ((axis === 'x' ? 90 : 0) + tilt) * (Math.PI / 180)
  return {
    at: axis === 'x' ? { x: position, y: across } : { x: across, y: position },
    direction: { x: Math.cos(angle), y: -Math.sin(angle) },
  }
}

export function removeGuideline(project: Project, id: string): Project {
  return { ...project, guidelines: (project.guidelines ?? []).filter((guide) => guide.id !== id) }
}

const isText = (value: unknown): value is string => typeof value === 'string' && value.length > 0

/** Drops malformed layers and guidelines from a file, and references to layers it does not have. */
export function normalizeDrawingAids(project: Project): Project {
  const next = { ...project }
  if (project.layers !== undefined) {
    const seen = new Set<string>()
    next.layers = (Array.isArray(project.layers) ? project.layers : []).filter((layer) => {
      if (!layer || !isText(layer.id) || !isText(layer.name) || seen.has(layer.id)) return false
      seen.add(layer.id)
      return true
    }).map((layer, index) => ({
      id: layer.id,
      name: layer.name,
      color: isText(layer.color) && /^#[0-9a-f]{6}$/i.test(layer.color) ? layer.color : LAYER_COLORS[index % LAYER_COLORS.length],
      visible: layer.visible !== false,
      locked: layer.locked === true,
    }))
  }
  if (project.activeLayerId !== undefined) next.activeLayerId = layerForNewFeature(next) ?? null
  if (project.guidelines !== undefined) {
    next.guidelines = (Array.isArray(project.guidelines) ? project.guidelines : []).filter((guide) => (
      guide && isText(guide.id) && (guide.axis === 'x' || guide.axis === 'y') && Number.isFinite(guide.position)
    )).map(({ id, axis, position, tilt, across, locked }) => ({
      id, axis, position,
      ...(Number.isFinite(tilt) && tilt !== 0 ? { tilt, across: Number.isFinite(across) ? across : 0 } : {}),
      ...(locked === true ? { locked } : {}),
    }))
  }
  const known = new Set(drawingLayers(next).map((layer) => layer.id))
  if (project.features.some((feature) => feature.layerId && !known.has(feature.layerId))) {
    next.features = project.features.map((feature) => {
      if (!feature.layerId || known.has(feature.layerId)) return feature
      const { layerId, ...rest } = feature
      void layerId
      return rest
    })
  }
  return next
}
