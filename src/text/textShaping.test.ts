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


/** Run with: npx tsx src/text/textShaping.test.ts */

import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { envelopeMap, presetEnvelope } from '../sketch/distort'
import { normalizeProject, projectFormatVersion } from '../store/helpers/projectFormat'
import { isReshapedText, reshapeFeatures, undoTextReshape } from '../store/helpers/outlineEdits'
import { resolvedProjectFeatures, resolveFeatureInstance } from '../store/helpers/resolveFeatures'
import { mapProfile } from '../sketch/distort'
import { useProjectStore } from '../store/projectStore'
import { getProfileBounds, type Bounds2D, type Project, type SketchProfile } from '../types/project'
import { convertProjectUnits } from '../utils/units'
import { readFontFile } from './fontFile'
import { normalizeTextFontData } from './fontGlyphs'
import { defaultTextToolConfig, generateTextShapes, getFeatureGeometryBounds, resolveTextFeatureShapes, type TextToolConfig } from './index'
import { carryTextGaps, normalizeTextGaps } from './textSettings'

const near = (actual: number, expected: number, tolerance: number, message: string): void => (
  assert.ok(Math.abs(actual - expected) <= tolerance, `${message}: ${actual} is not ${expected}`)
)
const boundsOf = (profiles: readonly SketchProfile[]): Bounds2D => {
  const all = profiles.map(getProfileBounds)
  return {
    minX: Math.min(...all.map((b) => b.minX)), maxX: Math.max(...all.map((b) => b.maxX)),
    minY: Math.min(...all.map((b) => b.minY)), maxY: Math.max(...all.map((b) => b.maxY)),
  }
}
const base: TextToolConfig = { ...defaultTextToolConfig('mm'), style: 'outline', fontId: 'helvetiker_bold' }
const draw = (config: Partial<TextToolConfig>) => generateTextShapes({ ...base, ...config }, { x: 0, y: 0 })
const letter = (config: Partial<TextToolConfig>, index: number) => boundsOf(draw(config).filter((shape) => shape.glyphIndex === index).map((shape) => shape.profile))
const all = (config: Partial<TextToolConfig>) => boundsOf(draw(config).map((shape) => shape.profile))

// ── Joined letters ─────────────────────────────────────────
// Ten letters and the joined "fi" of DejaVu Sans (free to change and share), under another name as its license asks.
const file = new Uint8Array(readFileSync(new URL('./fixtures/joined-letters.ttf', import.meta.url)))
const [sans] = await readFontFile(file, 'joined-letters.ttf')
{
  const font = sans.dataFor('fit hat')!
  assert.deepEqual(Object.keys(font.words ?? {}), ['fit'], 'only the word with a joined pair is stored whole')
  assert.equal(font.words!.fit[0][0], 'fi', 'the pair is one shape')
  const shapes = draw({ text: 'fit', font })
  assert.equal(new Set(shapes.map((shape) => shape.glyphIndex)).size, 2)
  assert.equal(new Set(draw({ text: 'fit', font, plainLetters: true }).map((shape) => shape.glyphChar)).size, 3, 'unless letters are to stay apart')
  assert.equal(new Set(draw({ text: 'fit', font, letterSpacing: 20 }).map((shape) => shape.glyphChar)).size, 3, 'or are spaced')
  assert.equal(new Set(draw({ text: 'fit', font, gaps: { 0: 10 } }).map((shape) => shape.glyphChar)).size, 3)
  const saved = normalizeTextFontData(JSON.parse(JSON.stringify(font)))!
  assert.deepEqual(saved.words, font.words)
  assert.equal(saved.key, font.key)
  const damaged = normalizeTextFontData({ ...JSON.parse(JSON.stringify(font)), forms: {} })!
  assert.equal(damaged.words, undefined, 'words without their shapes are dropped, and the letters remain')
}

// ── Space between two letters ──────────────────────────────
{
  const plain = letter({ text: 'ABC', letterSpacing: 1 }, 3)
  near(letter({ text: 'ABC', letterSpacing: 1, gaps: { 0: 50 } }, 3).minX - plain.minX, 5, 1e-6, 'a gap moves what comes after it')
  near(letter({ text: 'ABC', letterSpacing: 1, gaps: { 0: 50 } }, 1).minX, letter({ text: 'ABC', letterSpacing: 1 }, 1).minX, 1e-6, 'and nothing before it')
  assert.deepEqual(carryTextGaps({ 1: 10, 4: 20 }, 'hello', 'hexllo'), { 1: 10, 5: 20 }, 'gaps follow their letters')
  assert.deepEqual(carryTextGaps({ 1: 10, 3: 20 }, 'hello', 'heo'), { 1: 10 }, 'and go with them')
  assert.equal(normalizeTextGaps({ 1: 0, x: 5, 2: 'a' }), undefined)
}

// ── Boxes and columns ──────────────────────────────────────
{
  const inBox = (box: object) => all({ text: 'TWO\nLINES', lines: { align: 'center', spacing: 100 }, box: { margin: 5, verticalAlign: 'middle', ...box }, boxSize: { width: 200, height: 100 } })
  const loose = inBox({})
  assert.ok(loose.maxX - loose.minX < 185 || loose.maxY - loose.minY < 85, 'something is left over')
  for (const stretch of ['letters', 'spacing'] as const) {
    const full = inBox({ stretchX: stretch, stretchY: stretch })
    near(full.minX, 5, 1e-3, `${stretch}: left margin`)
    near(full.maxX, 195, 1e-3, `${stretch}: right margin`)
    near(full.minY, 5, 1e-3, `${stretch}: top margin`)
    near(full.maxY, 95, 1e-3, `${stretch}: bottom margin`)
  }
  const column = all({ text: 'TALL', lines: { align: 'left', spacing: 100, vertical: true } })
  assert.ok(column.maxY - column.minY > 4 * 10 && column.maxX - column.minX < 12, 'letters stand under each other')
  const boxed = all({ text: 'TALL', lines: { align: 'left', spacing: 100, vertical: true }, box: { margin: 0, verticalAlign: 'middle' }, boxSize: { width: 30, height: 60 } })
  near(boxed.maxY - boxed.minY, 60, 1e-3, 'a column fills its box')
}

// ── Text that stays text ───────────────────────────────────
const store = () => useProjectStore.getState()
const project = (): Project => store().project
const place = (config: Partial<TextToolConfig>): string => {
  store().createNewProject()
  store().startAddTextPlacement({ ...base, operation: 'subtract', ...config })
  const [id] = store().placePendingTextAt({ x: 20, y: 30 })
  store().cancelPendingAdd()
  return id
}
const outlines = (id: string, from = project()) => resolveTextFeatureShapes(resolveFeatureInstance(from, id)!).map((shape) => shape.profile)
{
  const id = place({ text: 'BEND' })
  const flat = outlines(id)
  const box = boundsOf(flat)
  const envelope = presetEnvelope(box, 'arch', 60)
  const map = envelopeMap(box, envelope)
  const bend = (profile: SketchProfile) => mapProfile(profile, map, 0.01)
  const result = reshapeFeatures(project(), [id], bend, { kind: 'envelope', box, envelope, tolerance: 0.01 })
  assert.deepEqual(result.ids, [id])
  store().applyDrawingEdit(() => result.project)
  const bent = outlines(id)
  const [drawn, shown] = [boundsOf(bent), boundsOf(flat.map(bend))]
  for (const side of ['minX', 'maxX', 'minY', 'maxY'] as const) near(drawn[side], shown[side], 1e-6, `the text looks as the preview did, ${side}`)
  assert.equal(projectFormatVersion(project()), '3.10', 'older builds are told')
  assert.equal(resolvedProjectFeatures(normalizeProject(JSON.parse(JSON.stringify(project()))))[0].text!.reshape!.length, 1, 'and it survives saving')

  // Moved and resized text keeps its bend.
  const feature = project().features.find((entry) => entry.id === id)!
  const moved: Project = { ...project(), features: [{ ...feature, transform: { ...feature.transform, a: 2, d: 2, e: 7, f: -3 } }] }
  const [was, now] = [boundsOf(bent), boundsOf(outlines(id, moved))]
  near(now.maxX - now.minX, 2 * (was.maxX - was.minX), 0.05, 'twice as wide')
  near(now.minY, was.minY * 2 - 3, 0.05, 'and moved')

  // Retyped text takes the whole arch.
  store().updateFeature(id, { text: { ...resolveFeatureInstance(project(), id)!.text!, text: 'BENDING' } })
  const longer = boundsOf(outlines(id))
  assert.ok(longer.maxX - longer.minX > 1.3 * (was.maxX - was.minX), 'longer text is longer')
  near(longer.maxY - longer.minY, was.maxY - was.minY, 0.6, 'with the same bend')

  assert.equal(project().meta.units, 'inch')
  const millimetres = convertProjectUnits(project(), 'mm')
  near(boundsOf(outlines(id, millimetres)).maxX / 25.4, longer.maxX, 0.02, 'in millimetres too')

  store().applyDrawingEdit((current) => undoTextReshape(current, [id]))
  assert.equal(isReshapedText(resolveFeatureInstance(project(), id)!), false, 'and it can be straightened again')
}
{
  // On a drawn line, longer text is set closer and stays on the line.
  const id = place({ text: 'LINE' })
  const box = boundsOf(outlines(id))
  const line: SketchProfile = { start: { x: 0, y: 80 }, segments: [{ type: 'line', to: { x: 100, y: 80 } }], closed: false }
  const { project: next } = reshapeFeatures(project(), [id], (profile) => profile, { kind: 'lines', box, lines: [line], tolerance: 0.01 })
  store().applyDrawingEdit(() => next)
  for (const text of ['LINE', 'LONGER LINE']) {
    store().updateFeature(id, { text: { ...resolveFeatureInstance(project(), id)!.text!, text } })
    const now = boundsOf(outlines(id))
    near(now.minX, 0, 0.5, `${text}: from the start of the line`)
    near(now.maxX, 100, 0.5, `${text}: to its end`)
    near(now.maxY, 80, 0.3, `${text}: standing on it`)
  }
}
{
  // A text box laid on a circle becomes lines of the size it had.
  const id = place({ text: 'ROUND THE WORLD', lines: { align: 'center', spacing: 100 }, box: { margin: 0, verticalAlign: 'middle' }, boxSize: { width: 60, height: 40 } })
  const flat = getFeatureGeometryBounds(resolveFeatureInstance(project(), id)!)
  store().selectFeature(id)
  store().startTextLayout('arc')
  assert.ok(store().pendingTextLayout, 'the layout tool opens on a box')
  store().setTextLayoutCenter({ x: 50, y: 150 })
  assert.deepEqual(store().completeTextLayout(), [id])
  const curved = resolveFeatureInstance(project(), id)!
  assert.ok(!curved.text!.box && curved.text!.text.includes('\n'), 'its line breaks are kept')
  assert.equal(curved.text!.text.replace(/\n/g, ' '), 'ROUND THE WORLD')
  const round = getFeatureGeometryBounds(curved)
  assert.ok(round.maxY - round.minY > flat.maxY - flat.minY, 'and the lines are bent')
  assert.ok(Math.abs(round.maxY - 150) < 200 && Number.isFinite(round.minX))
}

console.log('textShaping: OK')
