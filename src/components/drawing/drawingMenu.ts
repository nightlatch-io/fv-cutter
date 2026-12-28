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

import { canReshape } from '../../store/helpers/outlineEdits'
import { resolveFeatureInstance } from '../../store/helpers/resolveFeatures'
import { useProjectStore } from '../../store/projectStore'
import type { MessageKey } from '../../i18n/locales/en'
import type { DrawingTool } from './drawingToolStore'

interface DrawingMenuEntry {
  tool: DrawingTool
  icon: string
  labelKey: MessageKey
  needsShapes: boolean
}

export const DRAWING_MENU: readonly DrawingMenuEntry[] = [
  { tool: 'freehand', icon: 'freehand', labelKey: 'drawing.freehand.title', needsShapes: false },
  { tool: 'trim', icon: 'scissors', labelKey: 'drawing.trim.title', needsShapes: false },
  { tool: 'clip', icon: 'clip-outline', labelKey: 'drawing.clip.title', needsShapes: true },
  { tool: 'corners', icon: 'corners', labelKey: 'drawing.corners.title', needsShapes: true },
  { tool: 'boundary', icon: 'boundary', labelKey: 'drawing.boundary.title', needsShapes: true },
  { tool: 'smooth', icon: 'smooth', labelKey: 'drawing.smooth.title', needsShapes: true },
  { tool: 'distort', icon: 'distort', labelKey: 'drawing.distort.title', needsShapes: true },
  { tool: 'texture', icon: 'line-texture', labelKey: 'drawing.texture.title', needsShapes: true },
  { tool: 'align', icon: 'align-to', labelKey: 'drawing.align.title', needsShapes: true },
  { tool: 'find', icon: 'find-shapes', labelKey: 'drawing.find.title', needsShapes: false },
  { tool: 'check', icon: 'check-outline', labelKey: 'drawing.check.title', needsShapes: false },
  { tool: 'guides', icon: 'guidelines', labelKey: 'drawing.guides.title', needsShapes: false },
  { tool: 'layers', icon: 'layers', labelKey: 'drawing.layers.title', needsShapes: false },
]

/** Whether the selection holds an outline that distort and smooth can change. */
export function useCanReshapeSelection(): boolean {
  return useProjectStore((state) => state.selection.selectedFeatureIds.some((id) => {
    const feature = resolveFeatureInstance(state.project, id)
    return !!feature && canReshape(feature)
  }))
}
