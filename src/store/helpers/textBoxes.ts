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


/** Text boxes on a curve: a box has no baseline, so its text becomes lines of the size the box gave them. */

import type { Project, SketchProfile, TextFeatureData } from '../../types/project'
import { profileVertices } from '../../types/project'
import { getTextFrameProfile, textFrameSizeOf, textRunConfig, unboxedText } from '../../text'
import type { ResolvedSketchFeature } from './resolveFeatures'

/** The text a baseline can bend: the run's own, or the lines of its box. */
export function textForBaseline(project: Pick<Project, 'featureDefinitions'>, feature: ResolvedSketchFeature): TextFeatureData | null {
  if (!feature.text?.box) return feature.text ?? null
  const definition = project.featureDefinitions[feature.definitionId]
  const size = definition && textFrameSizeOf(definition.profile)
  return size ? unboxedText(feature.text, feature.operation, size) : null
}

/** The straight frame of text that has left its box, on the middle of the box. */
export function unboxedFrame(text: TextFeatureData, feature: ResolvedSketchFeature, box: SketchProfile): SketchProfile {
  const config = textRunConfig(text, feature.operation)
  const [a, , c] = profileVertices(getTextFrameProfile(config, { x: 0, y: 0 }))
  const [p, , q] = profileVertices(box)
  return getTextFrameProfile(config, { x: (p.x + q.x - a.x - c.x) / 2, y: (p.y + q.y - a.y - c.y) / 2 })
}
