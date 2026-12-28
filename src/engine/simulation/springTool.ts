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
 * A spring-loaded engraving bit gives way when it is pressed down, so its
 * program runs deeper than the line it marks. The simulation replays the depth
 * of the mark.
 */

import { findOperationTool } from '../../toolPolicy'
import type { Operation, Project } from '../../types/project'
import { setupFace } from '../setupOrientation'
import { normalizeToolForProject } from '../toolpaths/geometry'
import { engravedDepth } from '../toolpaths/signCuts/quickEngrave'
import type { ToolpathMove } from '../toolpaths/types'

/** The path, in stock coordinates, raised by how far the spring gives way. Other cuts are returned as they are. */
export function asMarked<T extends { moves: ToolpathMove[] }>(project: Project, operation: Operation, path: T): T {
  if (operation.kind !== 'quick_engrave' || !operation.engrave?.spring) return path
  const tool = findOperationTool(project, operation)
  if (!tool) return path
  const setup = project.setups.find(({ id }) => id === operation.setupId)
  const up = setup && setupFace(setup) === 'bottom' ? -1 : 1
  const lift = (operation.carveDepth - engravedDepth(operation, normalizeToolForProject(tool, project))) * up
  if (lift === 0) return path
  return {
    ...path,
    moves: path.moves.map((move) => ({ ...move, from: { ...move.from, z: move.from.z + lift }, to: { ...move.to, z: move.to.z + lift } })),
  }
}
