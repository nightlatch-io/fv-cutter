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
 * One undo step for the drawing tools: layers, guidelines, distort, smooth and
 * outline repair are pure project edits, so they share this action.
 */

import type { StateCreator } from 'zustand'
import { cloneProject } from '../helpers/normalize'
import type { ProjectStore } from '../types'
import { sanitizeSelection } from './selectionSlice'

export type DrawingSlice = Pick<ProjectStore, 'applyDrawingEdit'>

export function createDrawingSlice(
  set: Parameters<StateCreator<ProjectStore>>[0],
): DrawingSlice {
  return {
    applyDrawingEdit: (edit, selectIds) =>
      set((s) => {
        const next = edit(s.project)
        if (next === s.project) return {}
        const project = { ...next, meta: { ...next.meta, modified: new Date().toISOString() } }
        const primaryId = selectIds?.at(-1) ?? null
        const selection = selectIds
          ? {
              ...s.selection,
              selectedFeatureId: primaryId,
              selectedFeatureIds: [...selectIds],
              selectedNode: primaryId ? { type: 'feature' as const, featureId: primaryId } : null,
              groupFolderId: null,
              hoveredFeatureId: null,
              mode: 'feature' as const,
              activeControl: null,
            }
          : s.selection
        return {
          project,
          selection: sanitizeSelection(project, selection),
          history: {
            past: [...s.history.past, cloneProject(s.project)].slice(-100),
            future: [],
            transactionStart: null,
          },
        }
      }),
  }
}
