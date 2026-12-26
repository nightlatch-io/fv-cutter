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

/**
 * DXF and EPS export, checked by reading the files back with the app's importers.
 * Run with: npx tsx src/engine/modelExport/lines.test.ts
 */

import assert from 'node:assert/strict'
import { importDxfString, inspectDxfString } from '../../import/dxf'
import { readArtwork } from '../../import/artwork/readArtwork'
import { artworkShapes } from '../../import/artwork/artwork'
import { replaceProjectFeatures } from '../../test/projectFixtures'
import {
  circleProfile, getProfileBounds, newProject, rectProfile, sampleProfilePoints, type Project, type SketchFeature, type SketchProfile,
} from '../../types/project'
import { buildDesignDxf } from './dxf'
import { buildDesignEps } from './eps'
import { designLines, designLinesOrigin } from './designLines'

function feature(id: string, profile: SketchProfile, overrides: Partial<SketchFeature> = {}): SketchFeature {
  return {
    id, name: id, kind: 'composite', folderId: null,
    sketch: { profile, origin: { x: 0, y: 0 }, orientationAngle: 0, dimensions: [], constraints: [] },
    operation: 'subtract', z_top: 0, z_bottom: -5, visible: true, locked: false,
    ...overrides,
  }
}

/** A tab: straight sides, a half circle bulging away on the right, a curve along the bottom. */
const TAB: SketchProfile = {
  start: { x: 20, y: 20 }, closed: true,
  segments: [
    { type: 'line', to: { x: 40, y: 20 } },
    { type: 'arc', to: { x: 40, y: 30 }, center: { x: 40, y: 25 }, clockwise: false },
    { type: 'bezier', control1: { x: 35, y: 36 }, control2: { x: 25, y: 36 }, to: { x: 20, y: 30 } },
    { type: 'line', to: { x: 20, y: 20 } },
  ],
}

function design(units: 'mm' | 'inch'): Project {
  const project = newProject('Export', units)
  project.featureFolders = [{ id: 'f1', name: 'Logo größe', collapsed: false }]
  replaceProjectFeatures(project, [
    feature('box', rectProfile(5, 5, 10, 8), { kind: 'rect' }),
    feature('disc', circleProfile(60, 20, 7), { kind: 'circle', folderId: 'f1' }),
    feature('tab', TAB, { folderId: 'f1' }),
    feature('guide', rectProfile(0, 0, 90, 90), { operation: 'construction' }),
    feature('off', rectProfile(0, 0, 90, 90), { visible: false }),
  ])
  return project
}

function size(profile: SketchProfile): number[] {
  const b = getProfileBounds(profile)
  return [b.minX, b.minY, b.maxX, b.maxY]
}

function close(actual: number[], expected: number[], within: number, message: string): void {
  assert.ok(actual.every((n, i) => Math.abs(n - expected[i]) <= within), `${message}: ${actual.join()} for ${expected.join()}`)
}

async function main(): Promise<void> {
  for (const units of ['mm', 'inch'] as const) {
    const project = design(units)
    const lines = designLines(project)
    assert.deepEqual(lines.map((line) => line.layer), ['Logo größe', 'Logo größe', 'box'])

    const dxf = buildDesignDxf(project)
    const inspected = inspectDxfString(dxf)
    assert.equal(inspected.detectedUnits, units)
    assert.ok(inspected.layers.includes('Logo_gro_e'), inspected.layers.join())
    const origin = designLinesOrigin(project)
    const back = importDxfString(dxf, { fileName: 'x.dxf', targetUnits: units, sourceUnits: units }).shapes
    assert.equal(back.length, 3)
    back.forEach(({ profile }, i) => {
      assert.ok(profile.closed)
      // The importer turns y down again around its own zero.
      const want = getProfileBounds(lines[i].profile)
      const got = getProfileBounds(profile)
      close([got.minX, got.maxX, got.maxY - got.minY], [want.minX - origin.x, want.maxX - origin.x, want.maxY - want.minY], 0.011, `dxf ${units} ${i}`)
    })
    assert.ok(dxf.includes('\n42\n'), 'arcs stay arcs')

    const art = await readArtwork(new TextEncoder().encode(buildDesignEps(project)), 1, () => Promise.reject(new Error('no fonts needed')))
    const shapes = artworkShapes(art, { name: 'x', sourceType: 'eps', units, layers: null })
    assert.equal(shapes.length, 3)
    assert.deepEqual(art.notes, [])
    const [left, top] = [5, 5]
    const margin = 0.25 / 72 * (units === 'mm' ? 25.4 : 1)
    shapes.forEach(({ profile }, i) => {
      assert.ok(profile.closed)
      const want = size(lines[i].profile)
      close(size(profile), [want[0] - left + margin, want[1] - top + margin, want[2] - left + margin, want[3] - top + margin], 0.03, `eps ${units} ${i}`)
    })
    // The half circle bulges the same way after both trips.
    const reach = Math.max(...sampleProfilePoints(shapes[1].profile).map((p) => p.x))
    assert.ok(Math.abs(reach - (45 - left + margin)) < 0.05)
  }

  assert.equal(designLines(newProject('Empty', 'mm')).length, 0)
  console.log('DXF and EPS export tests passed')
}

void main()
