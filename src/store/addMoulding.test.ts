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

/** Creating the decorative cuts and keeping a moulding's cuts in step. Run with: npx tsx src/store/addMoulding.test.ts */

import { computeOperationToolpath } from '../engine/toolpaths/generateOperation'
import { assert, near, rect, shape, signProject } from '../engine/toolpaths/signCuts/signCutTestKit'
import { mergeCamjFolders } from '../import/camj'
import type { FeatureFolder, Operation, Project } from '../types/project'
import { convertProjectUnits } from '../utils/units'
import { useProjectStore } from './projectStore'

const store = () => useProjectStore.getState()
const target = (...featureIds: string[]) => ({ source: 'features' as const, featureIds })

function open(): void {
  const project = signProject([
    shape('frame', rect(20, 20, 60, 40), 'line'),
    shape('section', [{ x: 100, y: 0 }, { x: 108, y: 5 }], 'line', false),
  ])
  useProjectStore.setState((state) => ({ ...state, project, history: { past: [], future: [], transactionStart: null } }))
}

const settings = (operation: Operation) => {
  assert(operation.moulding, `${operation.name} carries moulding settings`)
  return operation.moulding
}

{
  open()
  const id = store().addOperation('moulding', 'rough', target('frame', 'section'))
  const { operations } = store().project
  assert(operations.map(({ pass }) => pass).join() === 'rough,finish' && operations[1].id === id, 'a moulding is a clearing cut and a finish')
  assert(operations.every((operation) => settings(operation).groupId === settings(operations[0]).groupId && settings(operation).profileId === 'section'), 'they share their settings')
  for (const operation of operations) {
    const { result } = computeOperationToolpath(store().project, operation)!
    assert(result.moves.length > 0, `${operation.name} cuts: ${JSON.stringify(result.warnings)}`)
  }

  store().addMoulding(target('frame', 'section'))
  const [first, finish, other] = store().project.operations
  assert(settings(other).groupId !== settings(first).groupId, 'a second moulding is its own group')
  store().updateOperation(first.id, { moulding: { ...settings(first), sharpCorners: true } })
  const after = store().project.operations
  assert(after.map((operation) => settings(operation).sharpCorners).join() === 'true,true,false,false', 'an edit reaches the cuts of the same moulding only')
  store().updateOperation(finish.id, { target: target('section', 'frame') })
  assert(JSON.stringify(store().project.operations[0].target) === JSON.stringify(target('section', 'frame')), 'and so does another choice of shapes')

  store().undo()
  store().undo()
  store().undo()
  assert(store().project.operations.length === 2, 'one undo removes a moulding')
  store().undo()
  assert(store().project.operations.length === 0, 'and the next removes the other')
  assert(store().addMoulding(target('frame')) === null, 'a moulding needs a cross-section')
}

{
  open()
  store().addMoulding(target('frame', 'section'))
  const { project } = store()
  const inches = convertProjectUnits(project, 'inch').operations[0]
  near(settings(inches).allowance, settings(project.operations[0]).allowance / 25.4, 1e-9, 'moulding sizes convert')

  const texture = store().addOperation('texture', 'rough', { source: 'stock' })
  const engrave = store().addOperation('quick_engrave', 'rough', target('frame'))
  const prism = store().addOperation('prism', 'rough', target('frame'))
  assert(texture && engrave && prism, 'the other decorative cuts can be added')
  const byId = (from: Project, id: string) => from.operations.find((operation) => operation.id === id)!
  const converted = convertProjectUnits(store().project, 'inch')
  near(byId(converted, texture).texture!.length, byId(store().project, texture).texture!.length / 25.4, 1e-9, 'groove lengths convert')
  near(byId(converted, engrave).engrave!.spacing, byId(store().project, engrave).engrave!.spacing / 25.4, 1e-9, 'line spacing converts')

  const folder: FeatureFolder = { id: 'fold', name: 'Frame', collapsed: false }
  const source: Project = structuredClone({
    ...project, featureFolders: [folder], featureTree: [{ type: 'folder', folderId: 'fold' }],
    features: project.features.map((feature) => ({ ...feature, folderId: 'fold' })),
  })
  const merged = mergeCamjFolders({ currentProject: project, sourceProject: source, selectedFolderIds: ['fold'] }).project
  const copies = merged.operations.slice(project.operations.length)
  assert(copies.length === 2 && settings(copies[0]).groupId === settings(copies[1]).groupId, 'both cuts come along')
  assert(settings(copies[0]).groupId !== settings(project.operations[0]).groupId, 'as a moulding of their own')
  const [copy] = copies
  assert(copy.target.source === 'features' && copy.target.featureIds.includes(settings(copy).profileId ?? ''), 'with their own cross-section')
}

console.log('addMoulding tests passed')
