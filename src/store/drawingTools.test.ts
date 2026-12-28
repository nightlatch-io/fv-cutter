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

// Run with: npx tsx src/store/drawingTools.test.ts

import assert from 'node:assert/strict'
import { resolveSketchSnap } from '../components/canvas/snappingHelpers'
import { buildDesignSvgExport } from '../engine/designPrint/svg'
import { defaultDesignSvgExportOptions } from '../engine/designPrint/types'
import { mergeCamjFolders } from '../import/camj'
import { countForSpacing, planFeatureDistribution } from '../sketch/featureDistribution'
import { checkOutlines, repairOutlines } from '../sketch/outlineCheck'
import { getProfileBounds, newProject, polygonProfile, rectProfile, type Project } from '../types/project'
import { convertProjectUnits } from '../utils/units'
import { alignShapes, clipShapes, copyShapes, insertShapes, type NewShape } from './helpers/drawnShapes'
import { activateLayer, addGuideline, addLayer, changeGuideline, moveGuideline, moveToLayer, removeLayer, updateLayer } from './helpers/drawingLayers'
import { applyOutlineRepair, reshapeFeatures } from './helpers/outlineEdits'
import { resolvedProjectFeatures } from './helpers/resolveFeatures'
import { normalizeProject, useProjectStore } from './projectStore'

const store = () => useProjectStore.getState()
const project = (): Project => store().project
const edit = (change: (current: Project) => Project) => store().applyDrawingEdit(change)

store().createNewProject()
edit((current) => addLayer(current, 'Border'))
const border = project().activeLayerId!
store().addRectFeature('Frame', 10, 10, 80, 40, 5)
edit((current) => addLayer(current, 'Art'))
const art = project().activeLayerId!
store().addStarFeature('Star', 50, 30, { points: 5, size: 15, inner: 40, rotation: 0 }, 5)
const [frame, star] = project().features
assert.equal(frame.layerId, border, 'a new shape joins the active layer')
assert.equal(star.layerId, art)
store().startAddTextPlacement({ text: 'A', style: 'skeleton', fontId: 'simple_stroke', size: 5, operation: 'subtract', layout: null })
const [textId] = store().placePendingTextAt({ x: 20, y: 20 })
store().cancelPendingAdd()
assert.equal(project().features.find((feature) => feature.id === textId)!.layerId, art, 'text joins the active layer too')
store().deleteFeatures([textId])
assert.notEqual(project().layers![0].color, project().layers![1].color)

// Hiding and locking reach the shapes, and a hidden layer is not drawn on.
edit((current) => updateLayer(current, art, { visible: false }))
assert.equal(project().features[1].visible, false)
assert.equal(project().activeLayerId, null)
edit((current) => activateLayer(current, art))
assert.equal(project().features[1].visible, true)

// One edit is one undo step, and an edit that changes nothing is none.
const steps = store().history.past.length
edit((current) => current)
assert.equal(store().history.past.length, steps)
edit((current) => moveToLayer(current, [frame.id], art))
assert.equal(project().features[0].layerId, art)
store().undo()
assert.equal(project().features[0].layerId, border)

// Saved files keep layers and guidelines, and a unit change moves guidelines along.
edit((current) => addGuideline(current, 'x', 25.4))
const guide = project().guidelines![0]
const reopened = normalizeProject(JSON.parse(JSON.stringify(project())))
assert.deepEqual(reopened.layers, project().layers)
assert.deepEqual(reopened.guidelines, project().guidelines)
assert.equal(reopened.features[1].layerId, art)
const [other, moved] = project().meta.units === 'inch' ? ['mm' as const, 25.4 * 25.4] : ['inch' as const, 1]
assert.ok(Math.abs(convertProjectUnits(project(), other).guidelines![0].position - moved) < 1e-9)

// Drawing snaps to a guideline even with only the grid on, and keeps to grid steps along it.
const vt = { scale: 4, offsetX: 0, offsetY: 0 }
const snap = (x: number, y: number) => resolveSketchSnap({
  rawPoint: { x, y }, vt, project: project(), referencePoint: null,
  snapSettings: { enabled: true, modes: ['grid'], pixelRadius: 12 },
}).point
const step = project().grid.snapIncrement
const snapped = snap(25.9, step * 3.1)
assert.equal(snapped.x, 25.4)
assert.ok(Math.abs(snapped.y - step * 3) < 1e-9)
edit((current) => moveGuideline(current, guide.id, 60))
assert.notEqual(snap(25.9, step * 3.1).x, 25.4)

// SVG export writes each layer once, in its color.
const svg = buildDesignSvgExport(project(), defaultDesignSvgExportOptions(project()))
assert.equal(svg.match(/inkscape:groupmode="layer"/g)?.length, 2)
assert.ok(svg.includes('inkscape:label="Border"') && svg.includes('xmlns:inkscape='))
assert.ok(svg.includes(project().layers![0].color))

// Reshaping a generated star leaves a plain outline in its row, on its layer.
const reshaped = reshapeFeatures(project(), [star.id], (profile) => profile)
assert.deepEqual(reshaped.ids, [star.id])
const plain = resolvedProjectFeatures(reshaped.project).find((feature) => feature.id === star.id)!
assert.equal(plain.canned ?? null, null)
assert.equal(plain.sketch.profile.segments.length, 10)
assert.equal(plain.layerId, art)
const lockedProject = updateLayer(project(), art, { locked: true })
assert.equal(reshapeFeatures(lockedProject, [star.id], (profile) => profile).project, lockedProject, 'locked shapes stay as they are')

// Removing a layer keeps its shapes.
const removed = removeLayer(project(), border)
assert.equal(removed.features.length, project().features.length)
assert.equal(removed.features[0].layerId, undefined)

// Folders brought in from another project bring their layers, joining one of the same name.
const inFolder: Project = {
  ...project(),
  featureFolders: [{ id: 'fold', name: 'Sign', collapsed: false }],
  features: project().features.map((feature) => ({ ...feature, folderId: 'fold' })),
}
store().createNewProject()
edit((current) => addLayer(current, 'Art'))
const merged = mergeCamjFolders({ currentProject: project(), sourceProject: inFolder, selectedFolderIds: ['fold'] }).project
assert.deepEqual(merged.layers!.map((layer) => layer.name), ['Art', 'Border'])
assert.deepEqual(
  merged.features.map((feature) => merged.layers!.find((layer) => layer.id === feature.layerId)?.name),
  ['Border', 'Art'],
)

// Repair joins two halves of an outline into one closed shape.
store().createNewProject()
const half = (points: { x: number; y: number }[]) => {
  const closed = polygonProfile(points)
  return { ...closed, closed: false, segments: closed.segments.slice(0, points.length - 1) }
}
const halves = [half([{ x: 0, y: 0 }, { x: 50, y: 0 }, { x: 50, y: 30 }]), half([{ x: 50, y: 30.2 }, { x: 0, y: 30 }, { x: 0, y: 0.1 }])]
store().addRectFeature('A', 0, 0, 10, 10, 5)
store().addRectFeature('B', 0, 0, 20, 10, 5)
let index = 0
const broken = reshapeFeatures(project(), project().features.map((feature) => feature.id), () => halves[index++]).project
const outlines = resolvedProjectFeatures(broken).map((feature) => ({ id: feature.id, profile: feature.sketch.profile, editable: true, role: feature.operation }))
const settings = { maxGap: 0.5, tolerance: 0.01 }
const issues = checkOutlines(outlines, settings)
assert.deepEqual(issues.map((issue) => issue.kind), ['gap', 'gap'])
const repaired = resolvedProjectFeatures(applyOutlineRepair(broken, repairOutlines(outlines, issues, settings)))
assert.equal(repaired.length, 1)
assert.equal(repaired[0].sketch.profile.closed, true)

// Copies along a path at a fixed distance.
assert.equal(countForSpacing(100, 25, false), 5)
assert.equal(countForSpacing(100, 25, true), 4)
assert.equal(countForSpacing(100, 30, false), 4)
assert.equal(countForSpacing(100, 0, false), 0)
const plan = planFeatureDistribution({
  spec: { mode: 'path', copyCount: 4, spacing: 20, startOffset: 0, endOffset: 0, orientation: 'fixed', startScale: 100, endScale: 100 },
  sourcePivot: { x: 0, y: 0 },
  sourceOrientationRadians: 0,
  guideProfile: rectProfile(0, 0, 40, 30),
})
assert.ok(plan.ok)
assert.equal(plan.placements.length + 1, 7)

// ── A drawn shape starts at the surface of the board, however thick it is ─
for (const [units, thickness] of [['mm', 18], ['mm', 40], ['inch', 1.5]] as const) {
  store().createNewProject()
  const blank = newProject('board', units)
  useProjectStore.setState({ project: { ...blank, stock: { ...blank.stock, thickness } } })
  store().startAddStarPlacement()
  store().setPendingAddAnchor({ x: 4, y: 4 })
  store().placePendingNgonAt({ x: 6, y: 4 })
  store().startAddRectPlacement()
  store().setPendingAddAnchor({ x: 1, y: 1 })
  store().placePendingAddAt({ x: 3, y: 3 })
  store().cancelPendingAdd()
  assert.deepEqual(project().features.map(({ z_top }) => z_top), [thickness, thickness], `${thickness} ${units}: from the surface down`)
}

// ── New shapes, cuts and alignment ─────────────────────────
{
  store().createNewProject()
  const lines = Array.from({ length: 5 }, (_, i): NewShape => ({ profile: { start: { x: 0, y: i }, segments: [{ type: 'line', to: { x: 10, y: i } }], closed: false }, name: `Row ${i}` }))
  const added = insertShapes(project(), lines, 'Rows')
  assert.equal(added.ids.length, 5)
  assert.ok(added.project.features.every((feature) => feature.folderId === added.project.featureFolders[0].id), 'many shapes share a folder')
  assert.ok(resolvedProjectFeatures(added.project).every((feature) => feature.operation === 'line'))

  store().addRectFeature('Plate', 0, 0, 100, 60, 5)
  store().addRectFeature('Square', 10, 10, 20, 20, 5)
  store().addRectFeature('Cutter', 20, 0, 30, 60, 5)
  const [plate, square, cutter] = project().features.map(({ id }) => id)
  const inside = clipShapes(project(), [square, cutter], cutter, 'inside', 1)
  const boxOf = (from: Project, id: string) => getProfileBounds(resolvedProjectFeatures(from).find((feature) => feature.id === id)!.sketch.profile)
  assert.equal(boxOf(inside.project, square).minX, 20, 'the part inside the cutting shape is kept')
  const outside = clipShapes(project(), [square, cutter], cutter, 'outside', 1)
  assert.equal(boxOf(outside.project, square).maxX, 20)
  assert.deepEqual(boxOf(outside.project, cutter), boxOf(project(), cutter), 'the cutting shape stays')
  const gone = clipShapes(project(), [square, plate], square, 'outside', 1)
  assert.equal(gone.project.features.length, 4, 'an opening is a row of its own')
  assert.equal(resolvedProjectFeatures(gone.project)[1].operation, 'subtract', 'that takes material away')

  const material = getProfileBounds(project().stock.profile)
  const right = alignShapes(project(), [square, cutter], ['right'], 'material', true)
  assert.equal(boxOf(right, cutter).maxX, material.maxX, 'moved to the edge of the material')
  assert.equal(boxOf(right, cutter).minX - boxOf(right, square).minX, 10, 'as one')
  const last = alignShapes(project(), [square, cutter], ['center', 'middle'], 'last', false)
  assert.deepEqual([boxOf(last, square).minX, boxOf(last, square).minY], [25, 20], 'centered on the shape selected last')
  assert.deepEqual(boxOf(last, cutter), boxOf(project(), cutter))

  const copied = copyShapes(project(), [square])
  assert.equal(copied.project.features.length, 4)
  assert.deepEqual(boxOf(copied.project, copied.ids[0]), boxOf(project(), square))

  // A bow tie comes apart into two shapes, and its cuts follow both.
  store().createNewProject()
  store().addPolygonFeature('Bow', [{ x: 0, y: 0 }, { x: 20, y: 20 }, { x: 20, y: 0 }, { x: 0, y: 20 }], 5)
  const [bow] = project().features
  const checked = [{ id: bow.id, profile: resolvedProjectFeatures(project())[0].sketch.profile, editable: true, role: 'add' }]
  const mended = applyOutlineRepair(project(), repairOutlines(checked, checkOutlines(checked, settings), settings))
  assert.equal(mended.features.length, 2)
  assert.ok(resolvedProjectFeatures(mended).every((feature) => feature.operation === 'add' && feature.sketch.profile.closed))
}

// ── Leaning guidelines ─────────────────────────────────────
{
  store().createNewProject()
  edit((current) => addGuideline(current, 'y', 50))
  edit((current) => changeGuideline(current, current.guidelines![0].id, { tilt: 45, across: 50, locked: true }))
  const snapped = resolveSketchSnap({
    rawPoint: { x: 60.5, y: 40 }, vt: { scale: 10, offsetX: 0, offsetY: 0 }, snapSettings: { enabled: true, modes: ['center'], pixelRadius: 12 }, project: project(), referencePoint: null,
  })
  assert.ok(Math.abs(snapped.point.x + snapped.point.y - 100) < 1e-9, 'a guideline at 45 degrees rises to the right and is snapped to')
  const loaded = normalizeProject(JSON.parse(JSON.stringify(project())))
  assert.deepEqual(loaded.guidelines, project().guidelines, 'tilt and lock are saved')
}

console.log('drawingTools: OK')
