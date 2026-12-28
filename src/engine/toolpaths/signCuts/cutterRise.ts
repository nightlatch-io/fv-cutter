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

/** Height of any cutter's underside above its tip. */

import { bowlTraySurfaceOffset } from '../../../bowlTrayGeometry'
import { pointRoundoverSurfaceOffset } from '../../../pointRoundoverGeometry'
import { taperedBallSurfaceOffset } from '../../../taperedBallGeometry'
import type { NormalizedTool } from '../types'

/** `distance` from the cutter's axis; at most the cutter's radius. */
export function cutterRise(tool: NormalizedTool, distance: number): number {
  const d = Math.min(tool.radius, Math.max(0, distance))
  if (tool.taperedBall) return taperedBallSurfaceOffset(tool.taperedBall, d)
  if (tool.bowlTray) return bowlTraySurfaceOffset(tool.bowlTray, d)
  if (tool.type === 'ball_endmill') return tool.radius - Math.sqrt(Math.max(0, tool.radius * tool.radius - d * d))
  if (tool.type === 'v_bit' && tool.vBitAngle) return d / Math.tan((tool.vBitAngle * Math.PI) / 360)
  return tool.type === 'point_roundover' ? pointRoundoverSurfaceOffset(tool.radius, d) : 0
}

/** Radius of the flat under the cutter; 0 for one that touches at its tip only. */
export function flatRadius(tool: NormalizedTool): number {
  if (tool.type === 'flat_endmill') return tool.radius
  return tool.bowlTray?.flatRadius ?? 0
}
