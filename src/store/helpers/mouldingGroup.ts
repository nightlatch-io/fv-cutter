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

/** The cuts of one moulding: a clearing cut and a finish that share their settings and target. */

import { selectToolForOperation } from '../../engine/operations/toolSelection'
import { targetAllowedInSetup } from '../../engine/setupTargets'
import { uniqueName } from '../../import'
import { featureHasClosedGeometry } from '../../text'
import type { ToolLibraryEntry } from '../../toolLibrary'
import { defaultTool } from '../../types/project'
import type { MouldingSettings, Operation, OperationPass, OperationTarget, Project, Tool, ToolType } from '../../types/project'
import { defaultMouldingSettings } from './decorativeDefaults'
import { nextUniqueGeneratedId } from './ids'
import { defaultOperationForTarget, isOperationTargetValid } from './operationDefaults'
import { projectType } from './projectType'
import { resolvedProjectFeatures } from './resolveFeatures'

/** A moulding's clearing cut and finish, or null when the target has no open cross-section. */
export function buildMoulding(
  project: Project,
  target: OperationTarget,
  libraryTools: ToolLibraryEntry[],
): { project: Project; operationId: string } | null {
  if (projectType(project) === 'plasma' || target.source !== 'features'
    || !isOperationTargetValid(project, 'moulding', target)
    || !targetAllowedInSetup(project, target, project.activeSetupId, 'moulding')) return null
  const next: Project = { ...project, tools: [...project.tools], operations: [...project.operations] }
  const pickTool = (types: ToolType[]): { tool: Tool; toolRef: string | null } => {
    for (const type of types) {
      const fits = (tool: { type: ToolType }) => tool.type === type
      const selection = selectToolForOperation({ ...next, tools: next.tools.filter(fits) }, 'moulding', target, libraryTools.filter(fits))
      const existing = selection?.source === 'existing' ? next.tools.find(({ id }) => id === selection.toolId) : undefined
      if (existing) return { tool: existing, toolRef: existing.id }
      if (selection?.source === 'import') {
        const tool: Tool = { ...selection.tool, id: nextUniqueGeneratedId(next, 't') }
        next.tools.push(tool)
        return { tool, toolRef: tool.id }
      }
    }
    return { tool: defaultTool(project.meta.units, 1), toolRef: null }
  }
  const features = new Map(resolvedProjectFeatures(project).map((feature) => [feature.id, feature]))
  const profileId = target.featureIds.filter((id) => {
    const feature = features.get(id)
    return feature !== undefined && !featureHasClosedGeometry(feature)
  }).at(-1)
  const settings: MouldingSettings = {
    ...defaultMouldingSettings(project, uniqueName('moulding', project.operations.flatMap(({ moulding }) => (moulding ? [moulding.groupId] : [])))),
    ...(profileId === undefined ? {} : { profileId }),
  }
  const names = project.operations.map(({ name }) => name)
  const add = (pass: OperationPass, label: string, types: ToolType[]): string => {
    const picked = pickTool(types)
    const defaults = defaultOperationForTarget(next, 'moulding', pass, target, next.operations.length, picked)
    const name = uniqueName(label, names)
    names.push(name)
    const operation: Operation = {
      ...defaults,
      id: nextUniqueGeneratedId(next, 'op'),
      name,
      // The finish decides how smooth the moulding is; a clearing stepover would leave ridges.
      ...(pass === 'finish' ? { stepover: Math.min(defaults.stepover, 0.1) } : {}),
      moulding: settings,
    }
    next.operations.push(operation)
    return operation.id
  }
  add('rough', 'Moulding clearing', ['flat_endmill', 'ball_endmill'])
  const operationId = add('finish', 'Moulding finish', ['ball_endmill', 'flat_endmill', 'v_bit'])
  return { project: next, operationId }
}

/** Copies an edit of one moulding cut to the other cuts of the same moulding. */
export function withMouldingInStep(operations: Operation[], before: Operation, after: Operation): Operation[] {
  const { moulding } = after
  if (after.kind !== 'moulding' || !moulding || (moulding === before.moulding && after.target === before.target)) return operations
  return operations.map((operation) => (
    operation.id === after.id || operation.kind !== 'moulding' || operation.moulding?.groupId !== moulding.groupId
      ? operation : { ...operation, moulding, target: after.target }
  ))
}
