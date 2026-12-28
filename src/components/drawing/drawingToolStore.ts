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

import { create } from 'zustand'
import { useProjectStore } from '../../store/projectStore'

export type DrawingTool =
  | 'freehand' | 'trim' | 'clip' | 'corners' | 'boundary'
  | 'smooth' | 'distort' | 'texture' | 'align' | 'find'
  | 'check' | 'guides' | 'layers'

interface OpenDrawingTool {
  tool: DrawingTool
  /** The features selected when the tool opened: what distort, smooth and the checker work on. */
  sourceIds: readonly string[]
  /** Moves on every opening, so a panel always starts fresh. */
  session: number
  projectKey: number
}

interface DrawingToolState {
  open: OpenDrawingTool | null
  toggleTool: (tool: DrawingTool) => void
  closeTool: () => void
}

/** Which drawing tool panel is open. A view choice: it is not saved and not an undo step. */
export const useDrawingToolStore = create<DrawingToolState>((set) => ({
  open: null,
  toggleTool: (tool) => set((state) => {
    if (state.open?.tool === tool) return { open: null }
    const { selection, projectKey } = useProjectStore.getState()
    return { open: { tool, sourceIds: [...selection.selectedFeatureIds], session: (state.open?.session ?? 0) + 1, projectKey } }
  }),
  closeTool: () => set({ open: null }),
}))
