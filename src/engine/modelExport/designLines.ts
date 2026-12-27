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

/** The outlines of a design for programs that only read lines: no stock, dimensions, tabs or styling. */

import { flatFaceProject } from '../designPrint/layout'
import { getProfileBounds, getStockBounds, type Project, type SketchProfile } from '../../types/project'
import { resolvedProjectFeatures } from '../../store/helpers/resolveFeatures'
import { getFeatureGeometryProfiles } from '../../text'

export interface DesignLine {
  /** The drawing layer the feature is on, else its folder, else its own name. */
  layer: string
  /** In project units, y down. */
  profile: SketchProfile
}

export function designLines(project: Project): DesignLine[] {
  const scene = flatFaceProject(project)
  const folders = new Map(scene.featureFolders.map((folder) => [folder.id, folder.name]))
  const layers = new Map((scene.layers ?? []).map((layer) => [layer.id, layer.name]))
  return resolvedProjectFeatures(scene)
    .filter((feature) => feature.visible && feature.operation !== 'construction')
    .flatMap((feature) => {
      const layer = (feature.layerId === undefined ? undefined : layers.get(feature.layerId))
        ?? (feature.folderId === null ? undefined : folders.get(feature.folderId)) ?? feature.name
      const silhouettes = feature.kind === 'stl' ? feature.stl?.silhouettePaths ?? [] : []
      const profiles: SketchProfile[] = silhouettes.length > 0
        ? silhouettes.filter((path) => path.length > 1).map((path) => ({
            start: path[0], segments: path.slice(1).map((to) => ({ type: 'line', to })), closed: true,
          }))
        : getFeatureGeometryProfiles(feature)
      return profiles.map((profile) => ({ layer, profile }))
    })
}

export interface LineBounds {
  minX: number
  minY: number
  maxX: number
  maxY: number
}

export function designLinesBounds(lines: readonly DesignLine[]): LineBounds | null {
  if (lines.length === 0) return null
  const all = lines.map((line) => getProfileBounds(line.profile))
  return all.reduce((a, b) => ({
    minX: Math.min(a.minX, b.minX), minY: Math.min(a.minY, b.minY), maxX: Math.max(a.maxX, b.maxX), maxY: Math.max(a.maxY, b.maxY),
  }))
}

/** The front left corner of the stock, where drawings with y up start. */
export function designLinesOrigin(project: Project): { x: number; y: number } {
  const stock = getStockBounds(project.stock)
  return { x: stock.minX, y: stock.maxY }
}
