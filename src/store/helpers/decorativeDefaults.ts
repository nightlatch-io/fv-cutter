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

/** Starting settings of the texture, prism, moulding and quick engrave operations. */

import { fullPrismDepth } from '../../engine/toolpaths/signCuts/prism'
import type { MouldingSettings, Operation, Project, QuickEngraveSettings, TextureSettings, Tool } from '../../types/project'
import { convertLength } from '../../utils/units'

/** A round size in the project's units, at most three digits after the point. */
function size(project: Project, mm: number): number {
  return Number(convertLength(mm, 'mm', project.meta.units).toFixed(3))
}

export function defaultTextureSettings(project: Project, tool: Tool): TextureSettings {
  const diameter = convertLength(tool.diameter, tool.units, 'mm')
  return {
    seed: project.operations.filter(({ kind }) => kind === 'texture').length + 1,
    pattern: false,
    rampEnds: true,
    minDepth: 0.5,
    length: size(project, 25),
    minLength: 0.5,
    overlap: 0.2,
    overlapVariation: 0.5,
    rowSpacing: size(project, Math.min(6, Math.max(1, diameter / 2))),
    wander: 0.1,
    angle: 0,
    boundaryOffset: 0,
  }
}

export function defaultMouldingSettings(project: Project, groupId: string): MouldingSettings {
  return {
    groupId,
    flipRail: false,
    reverseProfile: false,
    varyStepover: true,
    cutFlatRegions: true,
    skipFlatRegions: true,
    sharpCorners: false,
    boundaryOffset: 0,
    autoBoundaryOffset: true,
    rampDistance: 0,
    allowance: size(project, 0.5),
  }
}

export function defaultEngraveSettings(project: Project): QuickEngraveSettings {
  return {
    strategy: 'outline',
    angle: 45,
    spacing: size(project, 0.3),
    outlinePass: 'none',
    passes: 1,
    spring: false,
    lineWidth: size(project, 0.05),
  }
}

/** Adds what a decorative cut needs to a new operation. */
export function withDecorativeDefaults(project: Project, operation: Operation, tool: Tool): Operation {
  switch (operation.kind) {
    case 'texture':
      return { ...operation, carveDepth: size(project, 1.5), texture: defaultTextureSettings(project, tool) }
    case 'quick_engrave':
      return { ...operation, carveDepth: size(project, 0.2), engrave: defaultEngraveSettings(project) }
    case 'moulding':
      return { ...operation, moulding: defaultMouldingSettings(project, 'moulding') }
    case 'prism': {
      // The full ridge, unless the board or the V-bit is too small for it.
      const full = fullPrismDepth({ ...project, tools: [...project.tools.filter(({ id }) => id !== tool.id), tool] }, { ...operation, toolRef: tool.id })
      const deepest = Math.min(full ?? Infinity, project.stock.thickness * 0.75, ...(tool.maxCutDepth > 0 ? [convertLength(tool.maxCutDepth, tool.units, project.meta.units)] : []))
      return Number.isFinite(deepest) && deepest > 0 ? { ...operation, carveDepth: Number(deepest.toFixed(4)) } : operation
    }
    default:
      return operation
  }
}
