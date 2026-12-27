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

import type { Project } from '../../types/project'
import type { CanvasFrame } from './canvasFrame'
import type { useCanvasWorkflowPanel } from '../canvas/useCanvasWorkflowPanel'

export interface DrawingPanelProps {
  project: Project
  sourceIds: readonly string[]
  frame: CanvasFrame | null
  panel: ReturnType<typeof useCanvasWorkflowPanel>
  onClose: () => void
}

/** The part of the workflow panel's props every drawing panel passes on. */
export function panelProps(panel: DrawingPanelProps['panel']) {
  return {
    position: panel.position,
    panelRef: panel.panelRef,
    handleProps: panel.handleProps,
    actionRowProps: panel.actionRowProps,
    pageLevel: true,
    className: 'canvas-workflow-panel--drawing',
  } as const
}
