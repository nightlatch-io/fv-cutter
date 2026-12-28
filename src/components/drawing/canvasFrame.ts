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

import { useEffect, useMemo, useState, type RefObject } from 'react'
import type { Point, Project, SketchProfile } from '../../types/project'
import { sampleSegmentPolyline } from '../canvas/draftGeometry'
import { anchorPointForIndex } from '../canvas/profilePrimitives'
import { canvasToWorld, computeSketchViewTransform, worldToCanvas, type SketchViewState, type ViewTransform } from '../canvas/viewTransform'

interface CanvasSize {
  width: number
  height: number
  left: number
  top: number
  cssWidth: number
  cssHeight: number
}

/** Where the drawing sits on the page, for an SVG laid over the canvas. */
export interface CanvasFrame {
  size: CanvasSize
  vt: ViewTransform
  /** Canvas pixels per CSS pixel. */
  ratio: number
  toWorld: (event: { clientX: number; clientY: number }) => Point
  /** Hands a wheel turn on to the canvas underneath, which zooms and pans. */
  passWheel: (event: WheelEvent) => void
}

export function useCanvasFrame(
  canvasRef: RefObject<HTMLCanvasElement | null>,
  project: Project,
  viewState: SketchViewState,
): CanvasFrame | null {
  const [size, setSize] = useState<CanvasSize | null>(null)
  useEffect(() => {
    const canvas = canvasRef.current
    if (!canvas) return
    const measure = () => setSize({
      width: canvas.width, height: canvas.height,
      left: canvas.offsetLeft, top: canvas.offsetTop,
      cssWidth: canvas.clientWidth, cssHeight: canvas.clientHeight,
    })
    // SketchCanvas resizes the canvas from its own observer; measure a frame
    // later so the pixel size and the page size belong together.
    let frame = 0
    const observer = new ResizeObserver(() => {
      cancelAnimationFrame(frame)
      frame = requestAnimationFrame(measure)
    })
    observer.observe(canvas)
    return () => {
      observer.disconnect()
      cancelAnimationFrame(frame)
    }
  }, [canvasRef])

  return useMemo(() => {
    if (!size || size.width === 0 || size.cssWidth === 0) return null
    const vt = computeSketchViewTransform(project, size.width, size.height, viewState)
    return {
      size,
      vt,
      ratio: size.width / size.cssWidth,
      passWheel: (event) => { canvasRef.current?.dispatchEvent(new WheelEvent(event.type, event)) },
      toWorld: ({ clientX, clientY }) => {
        const rect = canvasRef.current!.getBoundingClientRect()
        return canvasToWorld(((clientX - rect.left) * size.width) / rect.width, ((clientY - rect.top) * size.height) / rect.height, vt)
      },
    }
  }, [canvasRef, project, size, viewState])
}

/** SVG path data for profiles in canvas pixels. */
export function profilesPath(profiles: readonly SketchProfile[], vt: ViewTransform): string {
  const at = (point: Point) => {
    const { cx, cy } = worldToCanvas(point, vt)
    return `${cx.toFixed(1)} ${cy.toFixed(1)}`
  }
  return profiles.map((profile) => {
    const points = profile.segments.flatMap((segment, index) => (
      sampleSegmentPolyline(anchorPointForIndex(profile, index), segment).slice(1)
    ))
    return `M${[profile.start, ...points].map(at).join('L')}${profile.closed ? 'Z' : ''}`
  }).join('')
}
