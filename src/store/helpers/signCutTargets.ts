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

/** Which features the chamfer, fluting and inlay operations accept. */

import { featureHasClosedGeometry } from '../../text'
import type { OperationKind, SketchFeature } from '../../types/project'
import { isMachinable } from './featureRoles'
import { isVCarveCompatibleFeature } from './vcarveTargets'

export function isSignCutCompatibleFeature(kind: OperationKind, feature: SketchFeature): boolean {
  if (kind === 'inlay') return isVCarveCompatibleFeature(feature)
  return isMachinable(feature) && feature.kind !== 'stl' && feature.operation !== 'model'
    && (kind !== 'chamfer' || featureHasClosedGeometry(feature))
}
