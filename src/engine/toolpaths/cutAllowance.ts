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

import type { Operation } from '../../types/project'
import type { Units } from '../../utils/units'
import { DEFAULT_CLIPPER_SCALE, offsetKeepOutPaths } from './geometry'
import type { ClipperPath } from './types'

/**
 * How far a pocket or edge route cuts PAST its drawn line, in project units.
 *
 * `stockToLeaveRadial` above zero leaves material on the wall. Below zero it is
 * an overcut: the wall ends up on the far side of the line, which is how a slot
 * is given play for the part that goes into it. The generators read the leave
 * as `max(0, stockToLeaveRadial)`, so an overcut is applied to the outline
 * itself, before any inset, and everything downstream (rest regions, corner
 * relief, leads, entries) sees one consistent wall.
 */
export function radialOvercut(operation: Pick<Operation, 'kind' | 'stockToLeaveRadial'>): number {
  if (operation.kind !== 'pocket' && operation.kind !== 'edge_route_inside' && operation.kind !== 'edge_route_outside') return 0
  return Math.max(0, -(operation.stockToLeaveRadial ?? 0))
}

/** The area a pocket or inside route clears, widened by the operation's overcut. Holes in it (islands) narrow. */
export function growClearedArea(paths: ClipperPath[], operation: Operation, units: Units): ClipperPath[] {
  const overcut = radialOvercut(operation)
  return overcut > 0 && paths.length > 0 ? offsetKeepOutPaths(paths, overcut * DEFAULT_CLIPPER_SCALE, units) : paths
}

/** The part an outside route goes around, narrowed by the operation's overcut. */
export function shrinkRoutedPart(paths: ClipperPath[], operation: Operation, units: Units): ClipperPath[] {
  const overcut = radialOvercut(operation)
  return overcut > 0 && paths.length > 0 ? offsetKeepOutPaths(paths, -overcut * DEFAULT_CLIPPER_SCALE, units) : paths
}
