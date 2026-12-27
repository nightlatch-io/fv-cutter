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
 * Own fonts, letter spacing, several lines and text boxes.
 *
 * Run with: npx tsx src/text/textBlock.test.ts
 */

import { readFileSync } from 'node:fs'
import { DOMParser } from 'linkedom'
import {
  getProfileBounds, newProject, profileVertices, rectProfile, type Project, type SketchFeature,
} from '../types/project'
import { normalizeProject, projectFormatVersion } from '../store/helpers/projectFormat'
import { resolveFeatureInstance } from '../store/helpers/resolveFeatures'
import { useProjectStore } from '../store/projectStore'
import { convertProjectUnits } from '../utils/units'
import { readFontFile, storedUserFont } from './fontFile'
import { normalizeTextFontData } from './fontGlyphs'
import {
  defaultTextToolConfig, generateTextShapes, resolveTextFeatureShapes, textLetterHeight,
  type GeneratedTextShape, type TextToolConfig,
} from './index'

;(globalThis as Record<string, unknown>).DOMParser ??= DOMParser

let checks = 0
function check(condition: unknown, message: string): asserts condition {
  if (!condition) throw new Error(`Assertion failed: ${message}`)
  checks += 1
}
const close = (left: number, right: number, tolerance = 1e-3) => Math.abs(left - right) <= tolerance

function boundsOf(shapes: GeneratedTextShape[]) {
  const all = shapes.map((shape) => getProfileBounds(shape.profile))
  return {
    minX: Math.min(...all.map((b) => b.minX)), maxX: Math.max(...all.map((b) => b.maxX)),
    minY: Math.min(...all.map((b) => b.minY)), maxY: Math.max(...all.map((b) => b.maxY)),
  }
}
const letter = (shapes: GeneratedTextShape[], index: number) => boundsOf(shapes.filter((shape) => shape.glyphIndex === index))
const draw = (config: TextToolConfig) => generateTextShapes(config, { x: 0, y: 0 })

const base: TextToolConfig = { ...defaultTextToolConfig('mm'), style: 'outline', fontId: 'helvetiker_bold' }
const liberation = new Uint8Array(readFileSync(new URL('../../node_modules/pdfjs-dist/standard_fonts/LiberationSans-Regular.ttf', import.meta.url)))
const [sans] = await readFontFile(liberation, 'LiberationSans-Regular.ttf')

// --- Font files ---
{
  check(sans.id === 'LiberationSans' && sans.name === 'Liberation Sans', `the font names itself (${sans.id}, ${sans.name})`)
  check(sans.style === 'outline', 'an ordinary font is an outline font')
  const font = sans.dataFor('AVo')!
  check(Object.keys(font.glyphs).sort().join('') === ' AVo', 'only the letters in use are kept')
  check(font.kerning.AV < 0, 'the pair AV is pulled together')
  const shapes = draw({ ...base, text: 'HAVo', font: sans.dataFor('HAVo') })
  check(close(letter(shapes, 1).maxY - letter(shapes, 1).minY, 10, 0.05), 'a capital is as tall as the height asked for')
  const loose = draw({ ...base, text: 'HAVo', font: { ...sans.dataFor('HAVo')!, key: 'unkerned', kerning: {} } })
  check(letter(shapes, 3).minX < letter(loose, 3).minX - 0.1, 'kerning moves the V towards the A')
  check(shapes.filter((shape) => shape.operation === 'add').length === 2, 'A and o keep their openings')
  check(!sans.has('\u2713') && sans.dataFor('\u2713') === null, 'a letter the font lacks is reported')
  check(draw({ ...base, text: 'A\u2713B', font: sans.dataFor('A\u2713B') }).every((shape) => shape.glyphChar !== '\u2713'), 'and is left out')

  let refused = false
  await readFontFile(new TextEncoder().encode('not a font at all'), 'notes.ttf').catch(() => { refused = true })
  check(refused, 'a file that is not a font is refused')
}

// --- Single-line fonts ---
{
  const svg = `<svg xmlns="http://www.w3.org/2000/svg"><defs><font id="Stick" horiz-adv-x="600">
    <font-face font-family="Stick Font" units-per-em="1000" cap-height="700"/>
    <glyph unicode="H" glyph-name="H" d="M100 0V700M500 0V700M100 350H500"/>
    <glyph unicode="T" glyph-name="T" horiz-adv-x="500" d="M50 700h400M250 700v-700"/>
    <glyph unicode="O" glyph-name="O" d="M300 0a200 350 0 0 1 0 700a200 350 0 0 1 0 -700z"/>
    <hkern g1="T" g2="O" k="80"/></font></defs></svg>`
  const [stick] = await readFontFile(new TextEncoder().encode(svg), 'stick.svg')
  check(stick.style === 'skeleton' && stick.name === 'Stick Font', 'an SVG font of strokes is a single-line font')
  const font = stick.dataFor('HTO')!
  check(font.kerning.TO === -80, 'its kerning is read')
  const shapes = draw({ ...base, style: 'skeleton', text: 'HTO', font })
  check(shapes.length === 6 && shapes.every((shape) => !shape.profile.closed), 'every stroke stays one open line')
  const ring = profileVertices(shapes[5].profile)
  check(Math.hypot(ring[0].x - ring.at(-1)!.x, ring[0].y - ring.at(-1)!.y) < 1e-3, 'a ring still meets itself')
}

// --- Letter spacing and joined letters ---
{
  const plain = draw({ ...base, text: 'HI' })
  const spaced = draw({ ...base, text: 'HI', letterSpacing: 50 })
  check(close(letter(spaced, 2).minX - letter(plain, 2).minX, 5, 0.01), 'letter spacing is a share of the height')
  check(close(letter(spaced, 1).maxX, letter(plain, 1).maxX, 0.01), 'and leaves the letters themselves alone')
  const tight = draw({ ...base, text: 'HH', letterSpacing: -45 })
  check(tight.length === 1 || tight.filter((shape) => shape.operation === 'subtract').length === 1, 'letters that overlap become one outline')
}

// --- Several lines ---
{
  const lines = { align: 'right', spacing: 100 } as const
  const shapes = draw({ ...base, text: 'HHHH\nH', lines })
  check(close(letter(shapes, 4).maxX, letter(shapes, 5).maxX, 1e-6), 'lines are flush on the chosen side')
  check(close(letter(shapes, 5).minY - letter(shapes, 1).minY, 16, 0.01), 'a line is 1.6 letter heights below the last')
  const wide = draw({ ...base, text: 'HHHH\nH', lines: { ...lines, spacing: 200 } })
  check(close(letter(wide, 5).minY - letter(wide, 1).minY, 32, 0.01), 'line spacing scales that distance')
  check(draw({ ...base, text: 'H\nH' }).length === draw({ ...base, text: 'H H' }).length
    && close(boundsOf(draw({ ...base, text: 'H\nH' })).maxY, boundsOf(draw({ ...base, text: 'H H' })).maxY),
  'without line settings a break is still a space, as in older files')
}

// --- Text boxes ---
const boxed: TextToolConfig = {
  ...base,
  text: 'THE OLD MILL HOUSE',
  font: sans.dataFor('THE OLD MILL HOUSE'),
  lines: { align: 'center', spacing: 100 },
  box: { margin: 4, verticalAlign: 'middle' },
}
for (const [width, height] of [[200, 20], [60, 60], [30, 120], [90, 45]]) {
  const bounds = boundsOf(draw({ ...boxed, boxSize: { width, height } }))
  check(bounds.minX >= 4 - 1e-3 && bounds.maxX <= width - 4 + 1e-3 && bounds.minY >= 4 - 1e-3 && bounds.maxY <= height - 4 + 1e-3,
    `text stays inside the margins of a ${width} x ${height} box`)
  check(close(bounds.maxX - bounds.minX, width - 8, 0.2) || close(bounds.maxY - bounds.minY, height - 8, 0.2) || width === 90,
    `and is as large as a ${width} x ${height} box allows`)
  check(close((bounds.minX + bounds.maxX) / 2, width / 2, 0.01) && close((bounds.minY + bounds.maxY) / 2, height / 2, 0.01), 'and centered')
}

{
  const typed = draw({ ...boxed, text: 'THE OLD MILL\nHOUSE', boxSize: { width: 40, height: 100 } })
  check(close(letter(typed, 1).maxY, letter(typed, 12).maxY, 0.5), 'line breaks that were typed are the only ones')
}

// --- In a project ---
function projectWithText(config: TextToolConfig): Project {
  useProjectStore.setState({ project: newProject('Text', 'mm') })
  useProjectStore.getState().startAddTextPlacement(config)
  useProjectStore.getState().placePendingTextAt({ x: 10, y: 20 })
  return useProjectStore.getState().project
}

{
  const store = () => useProjectStore.getState()
  const id = projectWithText({ ...boxed, boxSize: { width: 60, height: 30 } }).features[0].id
  const run = () => resolveFeatureInstance(store().project, id) as SketchFeature
  const frame = getProfileBounds(run().sketch.profile)
  check(close(frame.minX, 10) && close(frame.maxX, 70) && close(frame.minY, 20) && close(frame.maxY, 50), 'the frame is the box')

  const first = letter(resolveTextFeatureShapes(run()), 1)
  const resized = { ...run(), sketch: { ...run().sketch, profile: rectProfile(10, 20, 180, 30) } }
  const wider = letter(resolveTextFeatureShapes(resized), 1)
  check(close((wider.maxX - wider.minX) / (wider.maxY - wider.minY), (first.maxX - first.minX) / (first.maxY - first.minY), 0.02),
    'a stretched box lays the text out again instead of stretching the letters')
  check(textLetterHeight(resized) > 0 && !close(textLetterHeight(resized), textLetterHeight(run()), 0.01), 'at a new letter height')

  const text = run().text!
  store().updateFeature(id, { text: { ...text, text: 'NEW WORDS IN HERE', font: sans.dataFor('NEW WORDS IN HERE')! } })
  check(close(getProfileBounds(run().sketch.profile).maxX, 70), 'new words keep the box')

  const { box: _box, ...unboxed } = run().text!
  store().updateFeature(id, { text: { ...unboxed, size: 8, lines: { align: 'left', spacing: 100 } } })
  check(close(textLetterHeight(run()), 8, 0.01), 'leaving the box gives the letters their own height')
  const oneLine = getProfileBounds(run().sketch.profile)
  store().updateFeature(id, { text: { ...run().text!, text: 'NEW WORDS\nIN HERE' } })
  const twoLines = getProfileBounds(run().sketch.profile)
  check(twoLines.maxY - twoLines.minY > oneLine.maxY - oneLine.minY + 8 && close(textLetterHeight(run()), 8, 0.01),
    'a new line makes the frame taller, not the letters smaller')

  const project = store().project
  check(projectFormatVersion(project) === '3.9', 'a file using these gets the new format version')
  check(projectFormatVersion(newProject()) === '3.3', 'a file without them does not')
  const saved = JSON.parse(JSON.stringify(project)) as typeof project
  const loaded = normalizeProject(saved)
  const again = resolveFeatureInstance(loaded, id) as SketchFeature
  check(again.text?.text === 'NEW WORDS\nIN HERE', 'line breaks survive a reload')
  check(JSON.stringify(resolveTextFeatureShapes(again)) === JSON.stringify(resolveTextFeatureShapes(run())),
    'and the letters are drawn the same without the font file')

  const inches = convertProjectUnits(normalizeProject({
    ...project,
    featureDefinitions: Object.fromEntries(Object.entries(project.featureDefinitions).map(([key, definition]) => [
      key, { ...definition, text: { ...definition.text!, box: { margin: 25.4, verticalAlign: 'top' as const } } },
    ])),
  }), 'inch')
  check(close(Object.values(inches.featureDefinitions)[0].text!.box!.margin, 1), 'the margin follows a unit change')
}

// --- Damaged files ---
{
  const good = sans.dataFor('AB')!
  check(normalizeTextFontData({ ...good, glyphs: {} }) === undefined, 'a font without letters is dropped')
  check(normalizeTextFontData({ ...good, capHeight: 0 }) === undefined, 'as is one without a height')
  const partial = normalizeTextFontData({ ...good, glyphs: { ...good.glyphs, B: { advance: 1, path: '<script>' } } })!
  check(!('B' in partial.glyphs) && 'A' in partial.glyphs && partial.key !== good.key, 'a bad letter is dropped alone')
  const placed = projectWithText({ ...boxed, boxSize: { width: 60, height: 30 } })
  const damaged = JSON.parse(JSON.stringify(placed)) as { featureDefinitions: Record<string, { text: Record<string, unknown> }> }
  for (const definition of Object.values(damaged.featureDefinitions)) {
    Object.assign(definition.text, { letterSpacing: 'wide', lines: 'x', box: { margin: -3, verticalAlign: 'sideways' }, font: 7 })
  }
  const text = Object.values(normalizeProject(damaged as unknown as Project).featureDefinitions)[0].text!
  check(text.letterSpacing === undefined && text.lines === undefined && text.font === undefined, 'unusable settings are dropped')
  check(text.box?.margin === 0 && text.box.verticalAlign === 'middle', 'unusable box settings fall back')
  const kept = storedUserFont(good, 'outline')
  check(kept.has('A') && !kept.has('C'), 'without the font file only its stored letters can be typed')
}

console.log(`textBlock: ${checks} checks passed`)
