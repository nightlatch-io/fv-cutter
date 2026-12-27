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

import test from 'node:test'
import assert from 'node:assert/strict'
import { projectWithFeatures } from '../../test/projectFixtures'
import { newProject, rectProfile, type Operation, type SketchFeature } from '../../types/project'
import { getOperationSafeZ } from './geometry'
import { selectedShapesProject } from './selectedShapes'

const shape = (id: string, operation: SketchFeature['operation'], z_top: number, z_bottom: number): SketchFeature => ({
  id, name: id, kind: operation === 'model' ? 'stl' : 'rect', folderId: null,
  sketch: { profile: rectProfile(10, 10, 20, 20), origin: { x: 0, y: 0 }, orientationAngle: 0, dimensions: [], constraints: [] },
  operation, z_top, z_bottom, visible: true, locked: false,
})

const base = newProject('Selected shapes', 'mm')
const project = projectWithFeatures({ ...base, stock: { ...base.stock, thickness: 20 } }, [
  shape('part', 'add', 20, 0), shape('pocket', 'subtract', 20, 15), shape('deeper', 'subtract', 20, 5), shape('relief', 'model', 26, 0),
])
const cut = (kind: Operation['kind'], target: string, selectedShapesOnly?: boolean): Operation => ({
  id: 'cut', kind, target: { source: 'features', featureIds: [target] }, setupId: project.setups[0].id, selectedShapesOnly,
} as unknown as Operation)
const seen = (operation: Operation) => selectedShapesProject(project, operation).project.features.map(({ id }) => id)

test('nothing is left out unless the operation asks for it', () => {
  assert.equal(selectedShapesProject(project, cut('pocket', 'pocket')).project, project)
  assert.equal(selectedShapesProject(project, cut('drilling', 'pocket', true)).project, project)
})

test('a flat cut keeps parts, a 3D cut keeps models', () => {
  assert.deepEqual(seen(cut('pocket', 'pocket', true)), ['part', 'pocket'])
  assert.deepEqual(seen(cut('edge_route_outside', 'part', true)), ['part'])
  assert.deepEqual(seen(cut('finish_surface', 'relief', true)), ['relief'])
})

test('travel still clears a model above the board', () => {
  const reduced = selectedShapesProject(project, cut('pocket', 'pocket', true))
  assert.equal(reduced.modelRise, 6)
  assert.equal(getOperationSafeZ(reduced.project), getOperationSafeZ(project))
})
