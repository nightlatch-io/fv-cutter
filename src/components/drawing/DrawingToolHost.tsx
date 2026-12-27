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

import { useEffect, type RefObject } from 'react'
import { useProjectStore } from '../../store/projectStore'
import type { SketchViewState } from '../canvas/viewTransform'
import { useCanvasWorkflowPanel } from '../canvas/useCanvasWorkflowPanel'
import { useCanvasFrame } from './canvasFrame'
import { CheckPanel } from './CheckPanel'
import { DistortPanel } from './DistortPanel'
import { useDrawingToolStore, type DrawingTool } from './drawingToolStore'
import { GuidelineLayer, GuidelinesPanel } from './GuidelinesPanel'
import { LayersPanel } from './LayersPanel'
import type { DrawingPanelProps } from './panelTypes'
import { SmoothPanel } from './SmoothPanel'

const PANELS: Record<DrawingTool, (props: DrawingPanelProps) => React.ReactNode> = {
  layers: LayersPanel,
  guides: GuidelinesPanel,
  distort: DistortPanel,
  smooth: SmoothPanel,
  check: CheckPanel,
}

/** These hold a pending change to the shapes, so Esc drops it. */
const MODAL_TOOLS: ReadonlySet<DrawingTool> = new Set(['distort', 'smooth'])

/** The guidelines on the canvas, and the open drawing tool's panel with its marks. */
export function DrawingToolHost({ containerRef, canvasRef, viewState, clearTransientCanvasState }: {
  containerRef: RefObject<HTMLDivElement | null>
  canvasRef: RefObject<HTMLCanvasElement | null>
  viewState: SketchViewState
  clearTransientCanvasState: () => void
}) {
  const project = useProjectStore((state) => state.project)
  const projectKey = useProjectStore((state) => state.projectKey)
  const open = useDrawingToolStore((state) => state.open)
  const closeTool = useDrawingToolStore((state) => state.closeTool)
  const frame = useCanvasFrame(canvasRef, project, viewState)
  const panel = useCanvasWorkflowPanel({
    open: open !== null,
    phaseKey: open ? `drawing:${open.session}` : null,
    containerRef,
    canvasRef,
    clearTransientCanvasState,
    pageLevel: true,
  })

  const modal = open !== null && MODAL_TOOLS.has(open.tool)
  const stale = open !== null && (
    open.projectKey !== projectKey
    // Undo, or a delete, can take the shapes away under an open tool.
    || (modal && open.sourceIds.some((id) => !project.features.some((feature) => feature.id === id)))
  )
  useEffect(() => {
    if (stale) closeTool()
  }, [stale, closeTool])
  useEffect(() => closeTool, [closeTool])
  useEffect(() => {
    if (!modal) return
    const onKey = (event: KeyboardEvent) => {
      if (event.key !== 'Escape') return
      event.preventDefault()
      event.stopPropagation()
      closeTool()
    }
    window.addEventListener('keydown', onKey, true)
    return () => window.removeEventListener('keydown', onKey, true)
  }, [modal, closeTool])

  const Panel = open && !stale ? PANELS[open.tool] : null
  return (
    <>
      {frame && <GuidelineLayer project={project} frame={frame} movable={open?.tool === 'guides'} />}
      {Panel && open && (
        <Panel key={open.session} project={project} sourceIds={open.sourceIds} frame={frame} panel={panel} onClose={closeTool} />
      )}
    </>
  )
}
