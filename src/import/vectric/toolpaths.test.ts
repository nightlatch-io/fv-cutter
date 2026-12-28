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
import { selectedShapesProject } from '../../engine/toolpaths/selectedShapes'
import { projectWithFeatures } from '../../test/projectFixtures'
import { circleProfile, newProject, polygonProfile, rectProfile, type FeatureFolder, type Point, type Project, type SketchFeature } from '../../types/project'
import { syncFeatureTreeProject } from '../../store/helpers/normalize'
import { CfbArchive, byteSliceSourceFromBytes } from './cfb'
import { addVectricOperations, planVectricToolpaths, type VectricToolpathPlan } from './toolpathOperations'
import { isToolpath, namedLineWidth, parseVectricToolpaths, taperedTip, toolpathName, type VectricSetting, type VectricToolpath, type VectricToolRecord } from './toolpaths'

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

function openShape(id: string, points: Point[]): SketchFeature {
  const shape = square(id, 0, 0, 1)
  return { ...shape, kind: 'polygon', sketch: { ...shape.sketch, profile: { start: points[0], segments: points.slice(1).map((to) => ({ type: 'line', to })), closed: false } } }
}

/** Runs both steps on a 10 x 10 x 1 inch board; each shape's GUID equals its id. */
function convert(shapes: SketchFeature[], toolpaths: VectricToolpath[], models: SketchFeature[] = [], folders: FeatureFolder[] = []): { plan: VectricToolpathPlan; project: Project } {
  const base = newProject('t', 'inch')
  const stock = { ...base.stock, profile: rectProfile(0, 0, 10, 10), thickness: 1 }
  const plan = planVectricToolpaths({
    toolpaths,
    features: shapes,
    featureIdsByEntity: new Map(shapes.map(({ id }) => [id, [id]])),
    models,
    stock,
    unitScale: 1,
    idCounters: { folderSeq: 0, featureSeq: 100 },
  })
  const project = { ...projectWithFeatures({ ...base, stock, tools: [], operations: [] }, [...models, ...plan.features]), featureFolders: [...plan.folders, ...folders] }
  return { plan, project: addVectricOperations(syncFeatureTreeProject(project), plan) }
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

test('a further pass of a toolpath is not a toolpath of its own', () => {
  assert.equal(isToolpath(new Map([['EditingDialog', '?']])), false)
  assert.equal(isToolpath(new Map([['EditingDialog', 'uiVCarvingForm']])), true)
  assert.equal(isToolpath(new Map([['EditingDialog', '?'], ['ToolpathType', 'Profile Outside']])), true)
})

test('a pocket made with the newer dialog keeps its name', () => {
  assert.equal(toolpathName(new Map([['_mtpkpdBaseName', 'Location holes']])), 'Location holes')
  assert.equal(toolpathName(new Map([['mcBaseToolpathName', 'Inlay 1'], ['_vcpdToolpathName', 'Inlay 1 [Clear 1]']])), 'Inlay 1 [Clear 1]')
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

/** The four toolpaths Aspire makes for a V-carve inlay, 0.44 deep with 0.04 of glue and 0.05 between the boards. */
function inlayToolpaths(plugGuids: string[]): VectricToolpath[] {
  return ([['Inlay 1 - Plug', 2, plugGuids], ['Inlay 1', 1, ['art']]] as const).flatMap(([base, part, guids]) => {
    const settings = {
      mcBaseToolpathName: base, VInlayType: part, VInlayPocketDepth: 0.44, VInlayGlueGap: 0.04, VInlaySurfaceClearance: 0.05,
      _vcpdStartDepth: 0, _vcpdDoFlatBottom: true, _vcpdFlatDepth: 0.44, _pkpdCutDepth: 0.44, _pkpdDoRaster: true, _pkpdRasterAngle: 30,
    }
    return [
      toolpath(`${base} [Clear 1]`, 'AreaClearToolpath', settings, [...guids]),
      toolpath(base, 'VCarveToolpath', settings, [...guids], { ...V_BIT, diameter: 1 }),
    ]
  })
}

test('a V-carve inlay keeps its pocket, plug and sizes together', () => {
  const { plan, project } = convert([square('art', 1, 1, 2), square('copy', 6, 6, 2), square('edge', 5, 5, 4)], inlayToolpaths(['copy', 'edge']))
  assert.deepEqual(codes(plan), ['toolpaths-converted'])
  assert.deepEqual(project.operations.map(({ kind }) => kind), ['inlay', 'inlay', 'inlay', 'inlay'])
  assert.deepEqual(project.operations.map(({ inlay }) => inlay?.part), ['plug', 'plug', 'pocket', 'pocket'])
  assert.equal(new Set(project.operations.map(({ inlay }) => inlay?.groupId)).size, 1)
  const { pocketDepth, plugDepth, surfaceGap, plugBorder, style } = project.operations[0].inlay!
  assert.deepEqual({ pocketDepth, plugDepth, surfaceGap, plugBorder, style }, { pocketDepth: 0.44, plugDepth: 0.4, surfaceGap: 0.05, plugBorder: 'drawn', style: 'v_carve' })
  assert.equal(project.operations[0].pocketPattern, 'parallel')
  for (const [index, z] of [0.55, 0.55, 0.56, 0.56].entries()) {
    assert.ok(Math.abs(lowestZ(project, index) - z) < 1e-6, `cut ${index} reaches ${lowestZ(project, index)}`)
  }
})

test('separate inlays, and a plug alone on its sheet, stay separate', () => {
  const [clear, walls] = inlayToolpaths(['copy', 'edge'])
  const { project } = convert([square('copy', 6, 6, 2), square('edge', 5, 5, 4)], [clear, walls])
  assert.deepEqual(project.operations.map(({ inlay }) => inlay?.part), ['plug', 'plug'])
  assert.ok(lowestZ(project, 1) < 1)
  const other = inlayToolpaths(['copy', 'edge']).slice(2).map((item) => ({
    ...item, name: item.name.replace('Inlay 1', 'Inlay 2'), settings: new Map([...item.settings, ['mcBaseToolpathName', 'Inlay 2']]),
  }))
  const both = convert([square('art', 1, 1, 2), square('copy', 6, 6, 2), square('edge', 5, 5, 4)], [...inlayToolpaths(['copy', 'edge']), ...other]).project
  assert.equal(new Set(both.operations.map(({ inlay }) => inlay?.groupId)).size, 2)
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

test('a fluting toolpath keeps its ramp', () => {
  const flute = (settings: Record<string, VectricSetting>) => {
    const { plan, project } = convert([square('a', 2, 2, 4)], [
      toolpath('Flutes', 'Fluting', { _mcfpdStartDepth: 0.1, _mcfpdCutDepth: 0.18, _mcfpdUseRampRatio: true, _mcfpdRampRatio: 0.4, _mcfpdRampLength: 1, ...settings }, ['a'], V_BIT),
    ])
    assert.deepEqual(codes(plan), ['toolpaths-converted'])
    assert.ok(Math.abs(lowestZ(project, 0) - 0.72) < 1e-6)
    return project.operations[0]
  }
  const full = flute({ _mcfpdFluteType: 0, _mcfpdRampType: 0 })
  assert.deepEqual([full.kind, full.carveDepth, full.fluteRamp, full.fluteRampShape], ['fluting', 0.18, 'full', 'linear'])
  const start = flute({ _mcfpdFluteType: 1, _mcfpdRampType: 1 })
  assert.deepEqual([start.fluteRamp, start.fluteRampShape, start.fluteRampPercent, start.fluteRampDistance], ['start', 'smooth', 40, undefined])
  const both = flute({ _mcfpdFluteType: 2, _mcfpdRampType: 1, _mcfpdUseRampRatio: false })
  assert.deepEqual([both.fluteRamp, both.fluteRampDistance], ['start_end', 1])
  assert.equal(flute({ _mcfpdFluteType: 1, _vcgfInMM: true, _mcfpdCutDepth: 4.572, _mcfpdStartDepth: 2.54 }).carveDepth, 0.18)
})

test('a chamfer lies on the side its downhill direction and its edge give', () => {
  const side = (inside: boolean, atTop: boolean) => {
    const settings = { _chpdStartDepth: 0, _chpdAngle: 30, _chpdChamferDepth: 0.4, _chpdInside: inside, _chpdVectorsAtTop: atTop }
    return convert([square('a', 2, 2, 4)], [toolpath('Chamfer', 'uiChamferDialog', settings, ['a'], V_BIT)]).project.operations[0].chamferSide
  }
  // Around a part, falling outwards to the line; around a hole, falling inwards to it.
  assert.deepEqual([side(false, false), side(true, false)], ['inside', 'outside'])
  assert.deepEqual([side(true, true), side(false, true)], ['inside', 'outside'])
})

test('a chamfer keeps its size, side and edge', () => {
  const { plan, project } = convert([square('a', 2, 2, 4)], [
    toolpath('Chamfer', 'uiChamferDialog', {
      EditingDialog: 'uiChamferDialog', _chpdStartDepth: 0.2, _chpdAngle: 30, _chpdChamferDepth: 0.4, _chpdInside: true, _chpdVectorsAtTop: true, _chpdOvercut: 0,
    }, ['a'], V_BIT),
    // The passes Vectric calculated for it.
    toolpath('Chamfer', 'Profile Outside', { _ppdCutDepth: 0.4 }, [], V_BIT),
  ])
  assert.deepEqual(codes(plan), ['toolpaths-converted'])
  const [chamfer] = project.operations
  assert.deepEqual([chamfer.kind, chamfer.chamferSide, chamfer.chamferLineEdge], ['chamfer', 'inside', 'top'])
  assert.ok(Math.abs(chamfer.chamferWidth! - 0.4 * Math.tan(Math.PI / 6)) < 1e-6)
  assert.ok(Math.abs(lowestZ(project, 0) - 0.4) < 1e-6)
})

test('a texture keeps its sizes and shares', () => {
  const texture = (settings: Record<string, VectricSetting>, shapes = [square('a', 2, 2, 4)]) => convert(shapes, [toolpath('Texture', 'TextureForm', {
    EditingDialog: 'TextureForm', _tpdInMM: true, _tpdStartDepth: 2.54, _tpdLength_Value: 50.8, _tpdLength_MinRatio: 0.52, _tpdDepth_Value: 5.08, _tpdDepth_MinRatio: 0.25,
    _tpdStepover_Value: 2.54, _tpdStepover_MaxRatio: 0.2, _tpdOverlap_Value: 0.1, _tpdOverlap_MinRatio: 0.5, _tpdAngle_Value: 30, _tpdBoundaryOffsetDist: 0, ...settings,
  }, shapes.map(({ id }) => id), { ...END_MILL, className: 'mcBallNoseTool', shape: 'ball_endmill' })])
  const { plan, project } = texture({})
  assert.deepEqual(codes(plan), ['toolpaths-converted'])
  const [operation] = project.operations
  assert.deepEqual([operation.kind, operation.carveDepth, operation.stepdown], ['texture', 0.2, 0.2])
  assert.deepEqual(operation.texture, {
    seed: 1, pattern: false, rampEnds: false, minDepth: 0.25, length: 2, minLength: 0.52, overlap: 0.1, overlapVariation: 0.5, rowSpacing: 0.1, wander: 0.2, angle: 30, boundaryOffset: 0,
  })
  const lowest = lowestZ(project, 0)
  assert.ok(lowest >= 0.7 - 1e-6 && lowest < 0.8, `starts at the start depth: ${lowest}`)

  const lines = texture({ _tpdSelectionIsPattern: true, _tpdRampAlong: true }, [openShape('a', [{ x: 1, y: 1 }, { x: 4, y: 2 }])])
  assert.deepEqual(codes(lines.plan), ['toolpaths-converted'])
  assert.deepEqual([lines.project.operations[0].texture!.pattern, lines.project.operations[0].texture!.rampEnds], [true, true])
})

test('the clearing cut and the finish of a moulding stay together', () => {
  const settings = {
    EditingDialog: 'uiExtrudedToolpathForm', _spdInMM: false, _spdStartDepth: 0.1, _spdCutDepth: 0, _spdUseClearance: true, _spdUseSharp: true, _spdDoRamping: true, _spdRampDistance: 0.5,
    _spdVaryStepover: true, _spdCutFlatRegions: true, _spdSkipFlatRegion: false, _spdRoughingAllowance: 0.04, _spdBoundaryOffset: 0.13, _spdAutoBoundaryOffset: false,
  }
  const ball: VectricToolRecord = { ...END_MILL, className: 'mcBallNoseTool', shape: 'ball_endmill' }
  // Aspire runs along an open rail with the moulding on the right: here down the board, so to the left.
  const rail = openShape('rail', [{ x: 5, y: 1 }, { x: 5, y: 9 }])
  const section = openShape('section', [{ x: 8, y: 2 }, { x: 9, y: 2.5 }])
  const pair = (name: string) => [
    toolpath(name, 'RoughingToolpath', settings, ['rail', 'section']),
    // The finish of some files names other shapes; its clearing cut has the right ones.
    toolpath(name, 'FinishingToolpath', settings, ['section'], ball),
  ]
  const { plan, project } = convert([rail, section], [...pair('Moulding'), ...pair('Moulding')])
  assert.deepEqual(codes(plan), ['toolpaths-converted'])
  assert.deepEqual(project.operations.map(({ pass, moulding }) => [pass, moulding!.groupId]), [
    ['rough', 'moulding'], ['finish', 'moulding'], ['rough', 'moulding 2'], ['finish', 'moulding 2'],
  ])
  const { moulding } = project.operations[1]
  assert.deepEqual([moulding!.sharpCorners, moulding!.rampDistance, moulding!.allowance, moulding!.boundaryOffset, moulding!.skipFlatRegions], [true, 0.5, 0.04, 0.13, false])
  assert.ok(Math.abs(lowestZ(project, 1) - 0.4) < 1e-3, `${lowestZ(project, 1)}`)
  const cuts = computeOperationToolpath(project, project.operations[1])!.result.moves.filter(({ kind }) => kind === 'cut').map(({ to }) => to.x)
  assert.ok(Math.min(...cuts) < 4 && Math.max(...cuts) < 5.2, 'on the right of the rail')

  assert.deepEqual(codes(convert([square('a', 1, 1, 3), square('b', 5, 5, 3)], [toolpath('Moulding', 'FinishingToolpath', settings, ['a', 'b'])]).plan), ['toolpath-no-shapes'])
})

test('a quick engrave keeps its lines and its spring-loaded tool', () => {
  const drag: VectricToolRecord = { ...V_BIT, className: 'mcDiamondDragTool', vBitAngle: 90, lineWidth: 0.002 }
  const engrave = (type: string, settings: Record<string, VectricSetting>, tool = drag) => convert([square('a', 2, 2, 4)], [toolpath('Engrave', type, settings, ['a'], tool)])
  const outline = engrave('Profile On', { _ppdInMM: false, _ppdCutDepth: 0.04, _ppdDoEngraving: true, _ppdEngravingStepover: 0.01, _ppdUseNoseCone: true, _ppdNumNoseConePasses: 3 })
  assert.deepEqual(codes(outline.plan), ['toolpaths-converted'])
  const [operation] = outline.project.operations
  assert.equal(operation.kind, 'quick_engrave')
  assert.deepEqual(operation.engrave, { strategy: 'outline', angle: 0, spacing: 0.01, outlinePass: 'none', passes: 3, spring: true, lineWidth: 0.002 })
  assert.ok(Math.abs(lowestZ(outline.project, 0) - 0.96) < 1e-6)

  const fill = { _pkpdInMM: false, _pkpdCutDepth: 0.04, _pkpdDoEngraving: true, _pkpdEngravingStepover: 0.02, _pkpdRasterAngle: 45, _pkpdProfilePassType: 2 }
  const strategy = (settings: Record<string, VectricSetting>) => engrave('Pocket', { ...fill, ...settings }, V_BIT).project.operations[0].engrave!
  assert.equal(strategy({ _pkpdDoRaster: false }).strategy, 'offset')
  assert.deepEqual([strategy({ _pkpdDoRaster: true }).strategy, strategy({ _pkpdDoRaster: true }).spring], ['lines', false])
  assert.equal(strategy({ _pkpdDoRaster: true, _pkpdDo2ndRaster: true }).strategy, 'crosshatch')
})

test('a prism is reported, not mistaken for a V-carve', () => {
  const { plan, project } = convert([square('a', 2, 2, 4)], [toolpath('Prism', 'uiPrismForm', { EditingDialog: 'uiPrismForm', _vcpdStartDepth: 0, _vcpdFlatDepth: 0.5 }, ['a'], V_BIT)])
  assert.deepEqual(codes(plan), ['toolpath-unsupported'])
  assert.equal(project.operations.length, 0)
})

test('a spring-loaded tool gives its line width in its name', () => {
  assert.equal(namedLineWidth('Diamond Drag (90.0° - 1/8" - 0.002" Line Width)', false), 0.002)
  assert.ok(Math.abs(namedLineWidth('Diamond Drag (0.05 mm Line Width)', false)! - 0.05 / 25.4) < 1e-9)
  assert.equal(namedLineWidth('Diamond Drag', false), null)
})

test('a tapered ball nose gets its tip from its name', () => {
  const tip = (name: string, radius: number, cone: number) => {
    const found = taperedTip(name, radius, cone)
    return found && [found.tipRadius, Math.round(found.angle * 10) / 10]
  }
  assert.deepEqual(tip('Tapered Ball Nose (5.4°, Tip 0.03125 - 1/4")', 0.125, 1.0253), [0.03125, 5.4])
  assert.deepEqual(tip('Tapered Ball Nose (15.3°, Tip 1.5 - 6 mm)', 3, 6.8011), [1.5, 15.3])
  assert.deepEqual(tip('Tapered Ball Nose - 3.6 Deg Tip 0.0625, 0.25 inches', 0.125, 1.0539), [0.0625, 3.6])
  assert.deepEqual(tip('Tapered Ball Nose 1/8"        77-102', 0.125, 3.5812), [0.0625, 1])
  assert.equal(tip('Tapered Ball Nose', 0.125, 1), null)
  assert.equal(tip('Tapered Ball Nose (5.4°, Tip 0.03125)', 0.125, 0.3), null)
})

test('a chamfer deeper than the board loses only the part below it', () => {
  const settings = { _chpdStartDepth: 0, _chpdAngle: 45, _chpdChamferDepth: 1.25, _chpdInside: true, _chpdVectorsAtTop: true }
  const { project } = convert([square('a', 3, 3, 4)], [toolpath('Chamfer', 'uiChamferDialog', settings, ['a'], { ...V_BIT, vBitAngle: 90 })])
  const [operation] = project.operations
  assert.ok(Math.abs(operation.chamferWidth! - project.stock.thickness) < 1e-6)
  const { result } = computeOperationToolpath(project, operation)!
  assert.ok(result.moves.length > 0)
  assert.ok(Math.min(...result.moves.map(({ to }) => to.z)) > -1e-6)
})

test('a pocket with a tapered tool keeps its stepover distance', () => {
  const tapered: VectricToolRecord = { ...END_MILL, shape: 'tapered_ball_endmill', stepover: 0.02, taper: { tipRadius: 0.03125, angle: 5.4, length: 1 } }
  const settings = { _pkpdCutDepth: 0.25, _pkpdStartDepth: 0, _pkpdCutDirection: 1, _mctddNumPasses: 2 }
  const [operation] = convert([square('a', 2, 2, 4)], [toolpath('Pocket', 'Pocket', settings, ['a'], tapered)]).project.operations
  assert.ok(Math.abs(operation.stepover * 0.25 - 0.02) < 1e-4)
})

test('allowances below zero cut past the line', () => {
  const { plan, project } = convert([square('hole', 2, 2, 4), square('part', 7, 7, 2)], [
    toolpath('Slot', 'Pocket', { _pkpdCutDepth: 0.25, _pkpdAllowance: -0.05, _mctddNumPasses: 1 }, ['hole']),
    toolpath('Tongue', 'Profile Outside', { _ppdCutDepth: 0.5, _ppdAllowance: -0.02, _mctddNumPasses: 1 }, ['part']),
  ])
  assert.ok(!codes(plan).includes('toolpath-settings-omitted'))
  assert.deepEqual(project.operations.map(({ stockToLeaveRadial }) => stockToLeaveRadial), [-0.05, -0.02])
})

test('leads are set only when Aspire cuts them', () => {
  // Checked against the saved moves: a lead-out box ticked under a cleared lead box cuts nothing.
  const lead = { _mcldLeadType: 0, _mcldLeadLength: 0.5, _mcldLinearAngle: 45, _mcldCircularRadius: 2, _mcldOvercutDistance: 0.1 }
  const { plan, project } = convert([square('a', 2, 2, 3), square('b', 6, 6, 3)], [
    toolpath('With', 'Profile Outside', { _ppdCutDepth: 0.5, _mctddNumPasses: 1, ...lead, _mcldDoRamping: true, _mcldDoLeadOut: false }, ['a']),
    toolpath('Without', 'Profile Outside', { _ppdCutDepth: 0.5, _mctddNumPasses: 1, ...lead, _mcldDoRamping: false, _mcldDoLeadOut: true }, ['b']),
  ])
  assert.ok(!codes(plan).includes('toolpath-settings-omitted'))
  assert.deepEqual(project.operations[0].setLead, { shape: 'line', in: true, out: false, length: 0.5, angle: 45, radius: 2, overcut: 0.1 })
  assert.equal(project.operations[0].xyLeadStrategy, 'set')
  assert.equal(project.operations[1].setLead, undefined)
  const { result } = computeOperationToolpath(project, project.operations[0])!
  assert.equal(result.moves.filter(({ kind }) => kind === 'lead_in').length, 1)
})

test('a pocket cut with two tools clears with the first and finishes with the second', () => {
  const settings = { _mtpkpdCutDepth: 0.25, _mtpkpdStartDepth: 0, _mctddNumPasses: 1 }
  const { plan, project } = convert([square('a', 2, 2, 4)], [
    toolpath('Flat', 'AreaClearToolpath', { ...settings, ToolpathIndex: 0 }, ['a'], { ...END_MILL, diameter: 0.5 }),
    toolpath('Flat', 'Pocket', { ...settings, ToolpathIndex: 1 }, ['a'], { ...END_MILL, diameter: 0.125 }),
  ])
  assert.ok(!codes(plan).some((code) => code === 'toolpath-settings-omitted' || code === 'toolpath-unsupported'))
  const [first, second] = project.operations
  assert.equal(second.chainLink?.rootId, first.id)
  assert.equal(second.chainLink?.role, 'rest')
  const length = (index: number) => computeOperationToolpath(project, project.operations[index])!.result.moves
    .filter(({ kind }) => kind === 'cut').reduce((sum, { from, to }) => sum + Math.hypot(to.x - from.x, to.y - from.y), 0)
  assert.ok(length(1) > 0 && length(1) < length(0), 'the small tool only cuts the corners')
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

test('a pocket cuts when its shapes come in on their own layers', () => {
  // Layers become folders, and the tree applies them in folder order.
  const folders: FeatureFolder[] = ['pockets', 'cutout'].map((id) => ({ id, name: id, section: 'features', collapsed: true, grouped: false }))
  const { project } = convert([{ ...square('hole', 4, 4, 2), folderId: 'pockets' }, { ...square('board', 1, 1, 8), folderId: 'cutout' }], [
    toolpath('Pocket', 'Pocket', { _pkpdCutDepth: 0.25, _mctddNumPasses: 1 }, ['hole']),
    toolpath('Cut out', 'Profile Outside', { _ppdCutDepth: 1, _mctddNumPasses: 4 }, ['board']),
  ], [], folders)
  assert.ok(Math.abs(lowestZ(project, 0) - 0.75) < 1e-6)
})

test('an outline inside a cut-out part is cut on its inner side', () => {
  const { plan, project } = convert([square('window', 4, 4, 2), square('board', 1, 1, 8)], [
    toolpath('Cut out', 'Profile Outside', { _ppdCutDepth: 0.5, _mctddNumPasses: 1 }, ['board', 'window']),
  ])
  assert.deepEqual(codes(plan), ['toolpaths-converted'])
  assert.deepEqual(project.operations.map(({ kind }) => kind), ['edge_route_inside', 'edge_route_outside'], 'the window goes first, while the part is still held')
  const xs = computeOperationToolpath(project, project.operations[0])!.result.moves.filter(({ kind }) => kind === 'cut').map(({ to }) => to.x)
  assert.ok(Math.min(...xs) >= 4.125 - 1e-3 && Math.max(...xs) <= 5.875 + 1e-3)
})

test('drills circles and reports the other shapes', () => {
  const hole: SketchFeature = { ...square('hole', 0, 0, 1), kind: 'circle' }
  hole.sketch = { ...hole.sketch, profile: circleProfile(3, 3, 0.125) }
  const { plan, project } = convert([hole, square('a', 5, 5, 1)], [
    toolpath('Drill', 'DrillingToolpath', { _dpdStartDepth: 0, _dpdCutDepth: 0.5, _dpdPeckDrill: true }, ['hole', 'a']),
  ])
  assert.deepEqual(codes(plan), ['toolpaths-converted', 'toolpath-open-shapes'])
  const [operation] = project.operations
  assert.equal(operation.kind, 'drilling')
  assert.equal(operation.drillType, 'peck')
  assert.equal(operation.peckDepth, 0.125)
  assert.equal(lowestZ(project, 0), 0.5)
})

test('reads the pocket settings of Aspire 11 and later', () => {
  const settings = { ToolpathIndex: 0, _mtpkpdCutDepth: 0.25, _mtpkpdAllowance: 0.01, _mtpkpdDoRaster: true, _mtpkpdRasterAngle: 45, _mtpkptpdCutDirection: 1, _mctddNumPasses_Tool_1: 2 }
  const { plan, project } = convert([square('a', 2, 2, 4)], [
    toolpath('Pocket', 'Pocket', settings, ['a']),
    toolpath('Pocket [2]', 'Pocket', { ...settings, ToolpathIndex: 1 }, ['a']),
  ])
  assert.deepEqual(plan.findings.map(({ code, params }) => [code, params?.name]), [['toolpaths-converted', undefined], ['toolpath-settings-omitted', 'Pocket [2]']])
  const [operation] = project.operations
  assert.equal(operation.stepdown, 0.125)
  assert.equal(operation.stockToLeaveRadial, 0.01)
  assert.equal(operation.pocketPattern, 'parallel')
  assert.equal(operation.pocketAngle, 45)
  assert.equal(operation.cutDirection, 'conventional')
})

test('the end mill that clears a V-carve stays clear of the sloped wall', () => {
  const settings = { mcBaseToolpathName: 'Sign', _vcpdDoFlatBottom: true, _vcpdFlatDepth: 0.2 }
  const { plan, project } = convert([square('a', 2, 2, 4)], [
    toolpath('Sign', 'VCarveToolpath', settings, ['a'], V_BIT),
    toolpath('Sign [Clear 1]', 'AreaClearToolpath', settings, ['a']),
  ])
  assert.deepEqual(codes(plan), ['toolpaths-converted'])
  assert.deepEqual(project.operations.map(({ kind }) => kind), ['v_carve_medial', 'pocket'])
  assert.equal(project.operations[1].stockToLeaveRadial, 0.11547)
  const alone = convert([square('a', 2, 2, 4)], [toolpath('Sign [Clear 1]', 'AreaClearToolpath', settings, ['a'])])
  assert.deepEqual(codes(alone.plan), ['toolpath-unsupported'], 'without the V-bit the slope is unknown')
})

const RELIEF: SketchFeature = { ...square('relief', 1.99, 2, 4), kind: 'stl', operation: 'model', z_top: 1, z_bottom: 0.4 }
RELIEF.stl = { scale: 1, axisSwap: 'none', silhouettePaths: [[{ x: 1.99, y: 2 }, { x: 6, y: 2 }, { x: 6, y: 6 }, { x: 1.99, y: 6 }]] }

test('3D roughing and finishing target the relief inside their boundary', () => {
  const relief = structuredClone(RELIEF)
  const { plan, project } = convert([square('board', 2, 2, 4)], [
    toolpath('Rough', 'RoughMachine', { _pkpdDoZLevelRoughing: true, _pkpdZLevelStrategy: 0, _pkpdRoughingAllowance: 0.02, _pkpdAllowance: 0.25 }, ['board']),
    toolpath('Finish', 'FinishMachine', { _pkpdDoRaster: true, _pkpdRasterAngle: 90, _pkpdAllowance: 0.1 }, ['board'], { ...END_MILL, className: 'mcBallNoseTool', shape: 'ball_endmill' }),
    toolpath('Cut out', 'Profile Outside', { _ppdCutDepth: 1, _mctddNumPasses: 4 }, ['board']),
  ], [relief])
  assert.deepEqual(codes(plan), ['toolpaths-converted'])
  const [rough, finish] = project.operations
  assert.equal(rough.kind, 'rough_surface')
  assert.equal(rough.stockToLeaveRadial, 0.02)
  assert.equal(rough.stockToLeaveAxial, 0.02)
  assert.equal(finish.kind, 'finish_surface')
  assert.equal(finish.pocketAngle, 90)
  assert.ok(rough.target.source === 'features' && rough.target.featureIds[0] === 'relief')
  const area = plan.features.find(({ name }) => name === '3D area')
  assert.equal(area?.operation, 'subtract')
  assert.equal(area?.z_bottom, 0.4)
  const edge = Math.min(...relief.stl!.silhouettePaths!.flat().map(({ x }) => x))
  assert.ok(edge >= 2 && edge < 2.01, 'the rim of the relief outside the part is trimmed')
})

test('raster roughing rides over the relief', () => {
  const { plan, project } = convert([square('board', 2, 2, 4)], [
    toolpath('Rough', 'RoughMachine', { _pkpdDoZLevelRoughing: false, _pkpdZLevelStrategy: 0, _pkpdRoughingRasterAngle: 90, _pkpdRoughingAllowance: 0.02 }, ['board']),
  ], [structuredClone(RELIEF)])
  assert.deepEqual(codes(plan), ['toolpaths-converted'])
  const [rough] = project.operations
  assert.equal(rough.followModelSurface, true)
  assert.equal(rough.pocketPattern, 'parallel')
  assert.equal(rough.pocketAngle, 90)
  assert.equal(rough.stockToLeaveAxial, 0.02)
})

test('3D roughing and finishing stop the same distance outside their boundary', () => {
  const relief: SketchFeature = { ...structuredClone(RELIEF), sketch: square('relief', 1, 1, 8).sketch }
  relief.stl = { scale: 1, axisSwap: 'none', silhouettePaths: [[{ x: 1, y: 1 }, { x: 9, y: 1 }, { x: 9, y: 9 }, { x: 1, y: 9 }]] }
  const { plan } = convert([square('area', 3, 3, 3)], [
    toolpath('Rough', 'RoughMachine', { _pkpdDoZLevelRoughing: true, _pkpdRoughingAllowance: 0.02, _pkpdAllowance: 0.25 }, ['area']),
    toolpath('Finish', 'FinishMachine', { _pkpdDoRaster: true, _pkpdAllowance: 0.25 }, ['area'], { ...END_MILL, className: 'mcBallNoseTool', shape: 'ball_endmill' }),
  ], [relief])
  const left = (name: string) => Math.min(...plan.features.find((feature) => feature.name === `${name} boundary`)!.sketch.profile.segments.map((segment) => ('to' in segment ? segment.to.x : Infinity)))
  assert.ok(Math.abs(left('Rough') - 2.75) < 1e-3, 'a rough keeps the tool centre inside its region')
  assert.ok(Math.abs(left('Finish') - (2.75 + END_MILL.diameter / 2)) < 1e-3, 'a finish passes its region by the tool radius')
})

test('flat cuts keep to their own shapes and depth under a relief', () => {
  const { project } = convert([square('board', 2, 2, 4), square('hole', 3, 3, 1)], [
    toolpath('Finish', 'FinishMachine', { _pkpdDoRaster: true }, ['board'], { ...END_MILL, className: 'mcBallNoseTool', shape: 'ball_endmill' }),
    toolpath('Hole', 'Pocket', { _pkpdCutDepth: 0.25, _mctddNumPasses: 1 }, ['hole']),
    toolpath('Cut out', 'Profile Outside', { _ppdCutDepth: 1, _mctddNumPasses: 4 }, ['board']),
  ], [structuredClone(RELIEF)])
  const hole = project.operations.find(({ kind }) => kind === 'pocket')!
  const lowest = (operation: typeof hole) => {
    const { moves } = computeOperationToolpath(project, operation)!.result
    assert.ok(moves.length > 0, `${operation.name} cuts`)
    return Math.min(...moves.map(({ to }) => to.z))
  }
  assert.equal(hole.selectedShapesOnly, true)
  assert.ok(Math.abs(lowest(hole) - 0.75) < 1e-6, 'the hole stops at its own depth')
  assert.ok(Math.abs(lowest(project.operations.find(({ kind }) => kind === 'edge_route_outside')!)) < 1e-6)
  const stopped = computeOperationToolpath(project, { ...hole, selectedShapesOnly: false })!.result
  assert.ok(stopped.moves.every(({ to }) => Math.abs(to.z - 0.75) > 1e-6), 'without the option the relief and its recess change the cut')
})

test('a 3D finish covers a relief larger than the part under it', () => {
  const part = square('part', 3, 3, 2)
  const { project } = convert([part], [
    toolpath('Finish', 'FinishMachine', { _pkpdDoRaster: true }, ['part'], { ...END_MILL, className: 'mcBallNoseTool', shape: 'ball_endmill' }),
    toolpath('Cut out', 'Profile Outside', { _ppdStartDepth: 0.8, _ppdCutDepth: 0.2, _mctddNumPasses: 1 }, ['part']),
  ], [structuredClone(RELIEF)])
  const [finish] = project.operations
  assert.equal(finish.selectedShapesOnly, true)
  const seen = selectedShapesProject(project, finish).project.features.map(({ definitionId }) => project.featureDefinitions[definitionId].operation)
  assert.ok(seen.includes('model') && seen.includes('region'))
  assert.ok(!seen.includes('add') && !seen.includes('subtract'), 'the part would mask the relief above it')
})

test('a cut that follows a 3D surface is reported, not cut flat', () => {
  const settings = { _vcpdProjectToolpath: true, _vcpdDoFlatBottom: true, _vcpdFlatDepth: 0.1 }
  const cut = [toolpath('Text', 'VCarveToolpath', settings, ['a'], V_BIT)]
  assert.deepEqual(codes(convert([square('a', 2, 2, 1)], cut, [structuredClone(RELIEF)]).plan), ['toolpath-unsupported'])
  assert.deepEqual(codes(convert([square('a', 2, 2, 1)], cut).plan), ['toolpaths-converted'])
})

test('what cannot be converted is reported, not guessed', () => {
  const open: SketchFeature = { ...square('open', 7, 7, 1) }
  const outline = polygonProfile([{ x: 7, y: 7 }, { x: 8, y: 7 }, { x: 8, y: 8 }])
  open.sketch = { ...open.sketch, profile: { ...outline, segments: outline.segments.slice(0, 2), closed: false } }
  const { plan, project } = convert([square('a', 2, 2, 4), open], [
    toolpath('Engraving', 'QuickEngraveToolpath', { _qedCutDepth: 1 }, ['a']),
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
