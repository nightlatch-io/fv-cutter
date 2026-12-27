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


/** Creating an inlay and keeping its operations in step. Run with: npx tsx src/store/addInlay.test.ts */

import { computeOperationToolpath } from '../engine/toolpaths/generateOperation'
import { mergeCamjFolders } from '../import/camj'
import { captureCacheInputs, cacheInputsValid } from '../app/toolpathGeneration/cacheInputs'
import { convertProjectUnits } from '../utils/units'
import { assert, near, rect, shape, signOperation, signProject } from '../engine/toolpaths/signCuts/signCutTestKit'
import { getFeatureGeometryBounds } from '../text'
import { getStockBounds, type FeatureFolder, type Operation, type Project } from '../types/project'
import { resolveProject } from './helpers/resolveFeatures'
import { useProjectStore } from './projectStore'

const store = () => useProjectStore.getState()
const target = (...featureIds: string[]) => ({ source: 'features' as const, featureIds })

// An L, so a missing mirror shows.
const ELL = [{ x: 10, y: 10 }, { x: 40, y: 10 }, { x: 40, y: 22 }, { x: 22, y: 22 }, { x: 22, y: 50 }, { x: 10, y: 50 }]

function open(operation: 'line' | 'subtract' | 'add' = 'line', closed = true): Project {
  const project = signProject([shape('ell', ELL, operation, closed)])
  const sized = { ...project, stock: { ...project.stock, profile: { ...project.stock.profile, ...shape('s', rect(0, 0, 200, 100), 'add').sketch.profile } } }
  useProjectStore.setState((state) => ({ ...state, project: sized, history: { past: [], future: [], transactionStart: null } }))
  return sized
}

const inlayOf = (operation: Operation) => {
  assert(operation.inlay, `${operation.name} carries inlay settings`)
  return operation.inlay
}

{
  open()
  const id = store().addInlay(target('ell'), 'v_carve')
  const { project } = store()
  const { operations } = project
  assert(operations.length === 4 && operations[0].id === id, 'a V-carve inlay is four operations')
  const groups = new Set(operations.map((operation) => inlayOf(operation).groupId))
  assert(groups.size === 1, 'the operations share one group')
  const row = (operation: Operation) => `${inlayOf(operation).part}:${project.tools.find((t) => t.id === operation.toolRef)?.type}`
  assert(operations.map(row).join() === 'pocket:flat_endmill,pocket:v_bit,plug:flat_endmill,plug:v_bit', `parts and tools: ${operations.map(row).join()}`)
  assert(new Set(operations.map(({ name }) => name)).size === 4, 'names are unique')

  assert(project.features.length === 2, 'the plug gets its own copy of the artwork')
  const plugTarget = operations[2].target
  assert(plugTarget.source === 'features' && plugTarget.featureIds[0] === project.features[1].id, 'the plug cuts the copy')
  assert(project.features[0].definitionId === project.features[1].definitionId, 'the copy stays linked to the artwork')
  const [art, copy] = resolveProject(project).features
  const [a, b, stock] = [getFeatureGeometryBounds(art), getFeatureGeometryBounds(copy), getStockBounds(project.stock)]
  near(b.maxX - b.minX, a.maxX - a.minX, 1e-6, 'copy width')
  const margin = inlayOf(operations[0]).margin
  assert(b.minX >= a.maxX + margin && b.maxX <= stock.maxX, 'the copy lies beside the artwork, on the board')
  const start = copy.sketch.profile.start
  near(start.x - b.minX, a.maxX - ELL[0].x, 1e-6, 'the copy is mirrored')

  for (const operation of operations) {
    const { moves, warnings } = computeOperationToolpath(project, operation)!.result
    assert(moves.length > 0, `${operation.name} cuts: ${JSON.stringify(warnings)}`)
  }

  const offBoard = (board: Project) => board.operations.map((operation) => computeOperationToolpath(board, operation)!.result.warnings.some(({ code }) => code === 'inlayOffStock'))
  assert(!offBoard(project).some(Boolean), 'an inlay on the board has nothing to report')
  const narrow = { ...project, stock: { ...project.stock, profile: { ...project.stock.profile, ...shape('s', rect(0, 0, 60, 100), 'add').sketch.profile } } }
  assert(offBoard(narrow).join() === 'false,false,true,true', `only the plug cuts say that they miss the board: ${offBoard(narrow).join()}`)

  store().undo()
  assert(store().project.operations.length === 0 && store().project.features.length === 1, 'one undo removes the inlay')
}

{
  open('subtract')
  store().addInlay(target('ell'), 'straight')
  const { project } = store()
  assert(project.operations.length === 2, 'a straight inlay is two operations')
  assert(project.operations[0].toolRef === project.operations[1].toolRef, 'both parts use one end mill')
  const [art, copy] = resolveProject(project).features
  near(copy.sketch.profile.start.x - getFeatureGeometryBounds(copy).minX, ELL[0].x - getFeatureGeometryBounds(art).minX, 1e-6, 'a straight plug is not mirrored')
}

{
  open()
  store().addInlay(target('ell'), 'v_carve')
  store().addInlay(target('ell'), 'v_carve')
  const { operations } = store().project
  assert(new Set(operations.map((operation) => inlayOf(operation).groupId)).size === 2, 'a second inlay is its own group')
  assert(new Set(operations.map(({ name }) => name)).size === 8, 'names stay unique')
  const [first] = operations
  store().updateOperation(first.id, { inlay: { ...inlayOf(first), pocketDepth: 7, part: 'pocket' } })
  const after = store().project.operations
  assert(after.slice(0, 4).every((operation) => inlayOf(operation).pocketDepth === 7), 'an edit reaches the whole inlay')
  assert(after.slice(4).every((operation) => inlayOf(operation).pocketDepth !== 7), 'an edit leaves the other inlay alone')
  assert(after.slice(0, 4).map((operation) => inlayOf(operation).part).join() === 'pocket,pocket,plug,plug', 'each operation keeps its part')
  const plugShape = after[2].target
  store().updateOperation(first.id, { target: after[4].target.source === 'features' ? target('ell', ...(after[6].target as { featureIds: string[] }).featureIds) : first.target })
  const moved = store().project.operations
  assert(JSON.stringify(moved[0].target) === JSON.stringify(moved[1].target) && JSON.stringify(moved[0].target) !== JSON.stringify(first.target), 'both cuts of a part keep one target')
  assert(JSON.stringify(moved[2].target) === JSON.stringify(plugShape), 'the plug keeps its own target')
}

{
  open()
  assert(store().addOperation('inlay', 'rough', target('ell')) !== null && store().project.operations.length === 4, 'adding by kind makes the whole inlay')
  const id = store().addOperation('chamfer', 'finish', target('ell'))
  const chamfer = store().project.operations.find((operation) => operation.id === id)
  assert(chamfer && (chamfer.chamferWidth ?? 0) > 0 && chamfer.name === 'Chamfer', 'a chamfer starts with a width and a plain name')
  store().updateOperation(chamfer.id, { kind: 'inlay' })
  assert(store().project.operations.find((operation) => operation.id === id)?.kind === 'chamfer', 'an operation cannot turn into half an inlay')
}

{
  const sized = open()
  const crowded = signProject([shape('ell', ELL, 'line'), shape('post', rect(82, 0, 4, 100), 'line')])
  useProjectStore.setState({ project: { ...crowded, stock: sized.stock } })
  store().addInlay(target('ell'), 'v_carve')
  const { features, operations } = resolveProject(store().project)
  const [post, plug] = [features[1], features[2]].map(getFeatureGeometryBounds)
  const { margin } = inlayOf(operations[0])
  near(plug.minX, post.maxX + 2 * margin, 1e-6, 'the plug takes the nearest free spot')
  assert(plug.minX - post.maxX >= margin || post.minX - plug.maxX >= margin, 'the area cleared around the plug keeps off other shapes')
}

for (const [operation, closed] of [['add', true], ['line', false]] as const) {
  open(operation, closed)
  assert(store().addInlay(target('ell'), 'v_carve') === null, `an inlay refuses ${closed ? 'closed' : 'open'} ${operation} shapes`)
  assert(store().project.operations.length === 0 && store().project.features.length === 1, 'a refused inlay changes nothing')
  assert((store().addOperation('chamfer', 'finish', target('ell')) !== null) === closed, 'a chamfer needs a closed outline')
  assert(store().addOperation('fluting', 'finish', target('ell')) !== null, 'flutes follow any line')
}

{
  const before = open()
  store().addInlay(target('ell'), 'v_carve')
  const { project } = store()
  const inches = convertProjectUnits(project, 'inch')
  near(inlayOf(inches.operations[0]).pocketDepth, inlayOf(project.operations[0]).pocketDepth / 25.4, 1e-9, 'inlay sizes convert')
  const chamfer = signOperation(before, 'chamfer', ['ell'], 'v90', { chamferWidth: 25.4, chamferOvercut: 2.54 })
  const converted = convertProjectUnits({ ...before, operations: [chamfer] }, 'inch').operations[0]
  near(converted.chamferWidth ?? 0, 1, 1e-9, 'chamfer width converts')
  near(converted.chamferOvercut ?? 0, 0.1, 1e-9, 'chamfer overcut converts')

  const [clearing, walls] = project.operations
  const inputs = captureCacheInputs(project, clearing)
  assert(cacheInputsValid(inputs, clearing, project), 'an untouched inlay cut stays cached')
  const swapped = { ...project, operations: project.operations.map((operation) => operation.id === walls.id ? { ...operation, toolRef: operation.toolRef === 'v90' ? 'v60' : 'v90' } : operation) }
  assert(!cacheInputsValid(inputs, clearing, swapped), 'another V-bit reshapes the clearing cut')

  const folder: FeatureFolder = { id: 'fold', name: 'Sign', collapsed: false }
  const source: Project = structuredClone({
    ...project, featureFolders: [folder], featureTree: [{ type: 'folder', folderId: 'fold' }],
    features: project.features.map((feature) => ({ ...feature, folderId: 'fold' })),
  })
  const merged = mergeCamjFolders({ currentProject: project, sourceProject: source, selectedFolderIds: ['fold'] })
  const groups = merged.project.operations.map((operation) => inlayOf(operation).groupId)
  assert(groups.length === 8 && new Set(groups.slice(0, 4)).size === 1 && new Set(groups.slice(4)).size === 1 && groups[0] !== groups[4], `an imported inlay keeps its own group: ${groups.join()}`)
}

console.log('addInlay tests passed')
