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
import { readFileSync } from 'node:fs'
import { computeOperationToolpath } from '../../engine/toolpaths/generateOperation'
import { projectWithFeatures } from '../../test/projectFixtures'
import { newProject, polygonProfile, rectProfile, type Project, type SketchFeature } from '../../types/project'
import { CfbArchive, byteSliceSourceFromBytes } from './cfb'
import { addVectricOperations, planVectricToolpaths, type VectricToolpathPlan } from './toolpathOperations'
import { parseVectricToolpaths, type VectricSetting, type VectricToolpath, type VectricToolRecord } from './toolpaths'

const PROFILED_GUID = 'e20c66e139c6b54ebb843e6e1d30c076'

async function fixtureToolpathData(): Promise<Uint8Array> {
  const bytes = new Uint8Array(readFileSync(new URL('./__fixtures__/crv_test.crv', import.meta.url)))
  const archive = await CfbArchive.open(byteSliceSourceFromBytes(bytes))
  return archive.readStream('Toolpaths/ToolpathData')
}

const END_MILL: VectricToolRecord = {
  className: 'mcEndMillTool', shape: 'flat_endmill', name: 'End Mill', number: 1, inMm: false,
  diameter: 0.25, stepdown: 0.125, stepover: 0.1, feed: 40, plungeFeed: 20, rpm: 18000, vBitAngle: null,
}
const V_BIT: VectricToolRecord = {
  ...END_MILL, className: 'mcVBitTool', shape: 'v_bit', name: 'V-Bit', diameter: 0.5, stepdown: 0.1, stepover: 0.01, vBitAngle: 60,
}

function toolpath(name: string, type: string, settings: Record<string, VectricSetting>, guids: string[], tool: VectricToolRecord | null = END_MILL): VectricToolpath {
  return { name, type, settings: new Map(Object.entries(settings)), tool, extraTools: [], entityGuids: guids }
}

function square(id: string, x: number, y: number, size: number): SketchFeature {
  return {
    id, name: id, kind: 'rect', folderId: null, operation: 'line', visible: true, locked: false, z_top: 1, z_bottom: 0,
    sketch: { profile: rectProfile(x, y, size, size), origin: { x: 0, y: 0 }, orientationAngle: 90, dimensions: [], constraints: [] },
  }
}

/** Runs both steps on a 10 x 10 x 1 inch board; each shape's GUID equals its id. */
function convert(shapes: SketchFeature[], toolpaths: VectricToolpath[]): { plan: VectricToolpathPlan; project: Project } {
  const base = newProject('t', 'inch')
  const stock = { ...base.stock, profile: rectProfile(0, 0, 10, 10), thickness: 1 }
  const plan = planVectricToolpaths({
    toolpaths,
    features: shapes,
    featureIdsByEntity: new Map(shapes.map(({ id }) => [id, [id]])),
    stock,
    unitScale: 1,
    idCounters: { folderSeq: 0, featureSeq: 100 },
  })
  const project = { ...projectWithFeatures({ ...base, stock, tools: [], operations: [] }, plan.features), featureFolders: plan.folders }
  return { plan, project: addVectricOperations(project, plan) }
}

const codes = (plan: VectricToolpathPlan) => plan.findings.map(({ code }) => code)
const lowestZ = (project: Project, index: number): number => {
  const { result } = computeOperationToolpath(project, project.operations[index])!
  assert.ok(result.moves.length > 0, `no moves: ${JSON.stringify(result.warnings)}`)
  return Math.min(...result.moves.map(({ to }) => to.z))
}

test('reads the settings, tool and target of a real toolpath', async () => {
  const [profile, ...rest] = parseVectricToolpaths(await fixtureToolpathData(), (guid) => guid === PROFILED_GUID)
  assert.equal(rest.length, 0)
  assert.equal(profile.name, 'Profile 1')
  assert.equal(profile.type, 'Profile Outside')
  assert.deepEqual(profile.entityGuids, [PROFILED_GUID])
  assert.equal(profile.settings.get('_ppdCutDepth'), 0.75)
  assert.equal(profile.settings.get('_mctddNumPasses'), 3)
  assert.deepEqual(profile.tool, {
    className: 'mcEndMillTool', shape: 'flat_endmill', name: '', number: 1, inMm: false,
    diameter: 0.25, stepdown: 0.25, stepover: 0.1, feed: 260, plungeFeed: 260, rpm: 18000, vBitAngle: null,
  })
})

test('damaged toolpath data never throws', async () => {
  const bytes = await fixtureToolpathData()
  assert.deepEqual(parseVectricToolpaths(new Uint8Array(0), () => true), [])
  assert.deepEqual(parseVectricToolpaths(new Uint8Array(64).fill(0xff), () => true), [])
  for (let cut = 1; cut < 24; cut += 1) parseVectricToolpaths(bytes.slice(0, Math.floor((bytes.length * cut) / 24)), () => true)
})

test('a V-carve with a flat depth clears its wide areas', () => {
  const { plan, project } = convert([square('a', 2, 2, 4)], [
    toolpath('Sign', 'VCarveToolpath', { _vcpdStartDepth: 0, _vcpdDoFlatBottom: true, _vcpdFlatDepth: 0.2, _pkpdCutDepth: 1 }, ['a'], V_BIT),
  ])
  assert.deepEqual(codes(plan), ['toolpaths-converted'])
  const [operation] = project.operations
  assert.equal(operation.kind, 'v_carve_medial')
  assert.equal(operation.maxCarveDepth, 0.2)
  assert.equal(operation.clearFlatAreas, true)
  assert.equal(operation.feed, 40)
  assert.equal(operation.plungeFeed, 20)
  assert.equal(project.tools[0].vBitAngle, 60)
  assert.ok(Math.abs(lowestZ(project, 0) - 0.8) < 1e-6)
})

test('one shape used by two toolpaths is copied when they need different cuts', () => {
  const { plan, project } = convert([square('a', 2, 2, 4)], [
    toolpath('Edge', 'Profile On', { _ppdCutDepth: 0.18, _ppdStartDepth: 0, _mctddNumPasses: 3 }, ['a'], V_BIT),
    toolpath('Cut out', 'Profile Outside', { _ppdCutDepth: 1.01, _ppdStartDepth: 0, _ppdCutDirection: 0, _mctddNumPasses: 4, _mcrdDoRamping: true, _mcrdRampingConstraint: 0, _mcrdRampingDistance: 1 }, ['a']),
  ])
  assert.deepEqual(codes(plan), ['toolpaths-converted'])
  const [edge, cutOut] = project.operations
  assert.equal(edge.kind, 'follow_line')
  assert.equal(edge.stepdown, 0.06)
  assert.equal(cutOut.kind, 'edge_route_outside')
  assert.equal(cutOut.cutDirection, 'climb')
  assert.equal(cutOut.entryStrategy, 'ramp')
  assert.equal(cutOut.entryRampAngle, 14.17)
  assert.notDeepEqual(edge.target, cutOut.target)
  assert.equal(plan.folders.length, 1)
  assert.deepEqual(project.tools.map(({ number }) => number), [1, 2], 'both tools were number 1')
  assert.ok(Math.abs(lowestZ(project, 0) - 0.82) < 1e-6)
  assert.ok(Math.abs(lowestZ(project, 1) + 0.01) < 1e-6, 'the through cut keeps its 0.01 in into the spoilboard')
})

test('nested pocket shapes keep their islands', () => {
  // Island first and a cut-out last: neither order may change what is left standing.
  const { plan, project } = convert([square('island', 4, 4, 2), square('outer', 1, 1, 8), square('board', 0.5, 0.5, 9)], [
    toolpath('Pocket', 'Pocket', { _pkpdCutDepth: 0.25, _pkpdStartDepth: 0, _pkpdCutDirection: 1, _mctddNumPasses: 2 }, ['outer', 'island']),
    toolpath('Cut out', 'Profile Outside', { _ppdCutDepth: 1, _ppdStartDepth: 0, _mctddNumPasses: 4 }, ['board']),
  ])
  const byId = new Map(plan.features.map((feature) => [feature.id, feature.operation]))
  assert.equal(byId.get('outer'), 'subtract')
  assert.equal(byId.get('island'), 'add')
  assert.deepEqual(plan.features.map(({ id }) => id), ['board', 'outer', 'island'])
  assert.equal(project.operations[0].kind, 'pocket')
  const { result } = computeOperationToolpath(project, project.operations[0])!
  const cuts = result.moves.filter(({ kind, to }) => kind === 'cut' && to.z < 1)
  assert.ok(cuts.length > 0)
  assert.ok(cuts.every(({ to }) => !(to.x > 4 && to.x < 6 && to.y > 4 && to.y < 6)), 'the island must stay standing')
})

test('what cannot be converted is reported, not guessed', () => {
  const open: SketchFeature = { ...square('open', 7, 7, 1) }
  const outline = polygonProfile([{ x: 7, y: 7 }, { x: 8, y: 7 }, { x: 8, y: 8 }])
  open.sketch = { ...open.sketch, profile: { ...outline, segments: outline.segments.slice(0, 2), closed: false } }
  const { plan, project } = convert([square('a', 2, 2, 4), open], [
    toolpath('Holes', 'DrillingToolpath', { _dpdCutDepth: 1 }, ['a']),
    toolpath('Open', 'Profile Outside', { _ppdCutDepth: 0.5 }, ['open']),
    toolpath('No tool', 'Profile Inside', { _ppdCutDepth: 0.5, _mctddNumPasses: 1 }, ['a'], { ...END_MILL, shape: null }),
    toolpath('Too deep', 'Profile Outside', { _ppdCutDepth: 3, _mctddNumPasses: 4 }, ['a']),
    toolpath('Other sheet', 'Profile Outside', { _ppdCutDepth: 0.5 }, ['elsewhere']),
  ])
  assert.deepEqual(codes(plan).sort(), [
    'toolpath-depth-limited', 'toolpath-no-shapes', 'toolpath-tool-missing', 'toolpath-unsupported', 'toolpaths-converted',
  ])
  assert.deepEqual(project.operations.map(({ name }) => name), ['No tool', 'Too deep'])
  assert.equal(project.operations[0].toolRef, null)
  assert.ok(lowestZ(project, 1) >= 0, 'an implausible depth stops at the bottom of the board')
})
