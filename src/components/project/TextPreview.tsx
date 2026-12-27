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

import { useDeferredValue, useMemo } from 'react'
import { profileVertices } from '../../types/project'
import { generateTextShapes, type TextToolConfig } from '../../text'

/** The run as it will be drawn, scaled to the panel, with its box when it has one. */
export function TextPreview({ config, label }: { config: TextToolConfig | null; label: string }) {
  const shown = useDeferredValue(config)
  const drawing = useMemo(() => {
    if (!shown) return null
    // Bridges are left out: their width is only right at the run's final size.
    const shapes = generateTextShapes({ ...shown, stencil: null }, { x: 0, y: 0 })
    const points = shapes.map((shape) => profileVertices(shape.profile))
    const box = shown.box ? shown.boxSize : null
    const all = points.flat()
    if (all.length === 0) return null
    const width = box?.width ?? all.reduce((most, point) => Math.max(most, point.x), 0)
    const height = box?.height ?? all.reduce((most, point) => Math.max(most, point.y), 0)
    const path = points.map((contour, index) => (
      `M${contour.map((point) => `${point.x} ${point.y}`).join('L')}${shapes[index].profile.closed ? 'Z' : ''}`
    )).join('')
    return { path, width, height, box }
  }, [shown])

  const pad = drawing ? Math.max(drawing.width, drawing.height) * 0.03 : 0
  return (
    <div className="text-preview" role="img" aria-label={label}>
      {drawing ? (
        <svg viewBox={`${-pad} ${-pad} ${drawing.width + pad * 2} ${drawing.height + pad * 2}`}>
          {drawing.box ? <rect className="text-preview__box" width={drawing.width} height={drawing.height} /> : null}
          <path className={`text-preview__${shown!.style}`} d={drawing.path} fillRule="evenodd" />
        </svg>
      ) : null}
    </div>
  )
}
