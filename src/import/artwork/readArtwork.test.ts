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
 * PDF, Illustrator and EPS files read into outlines.
 * Run with: npx tsx src/import/artwork/readArtwork.test.ts
 */

import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { epsFile, layeredPdf, lockedPdf, picturePdf } from '../../test/artworkFixtures'
import { getProfileBounds } from '../../types/project'
import { ArtworkError, type Artwork, type ArtworkErrorCode, type ArtworkPath, type ArtworkPicture } from './artwork'
import { readArtwork } from './readArtwork'

const FONTS = new URL('../../../node_modules/pdfjs-dist/standard_fonts/', import.meta.url)
const loadFont = async (name: string): Promise<Uint8Array> => new Uint8Array(readFileSync(new URL(name.endsWith('.wasm') ? `../wasm/${name}` : name, FONTS)))
const read = (bytes: Uint8Array, page = 1): Promise<Artwork> => readArtwork(bytes, page, loadFont)
const eps = (program: string): Promise<Artwork> => read(epsFile(program))

/** Left, top, right, bottom on the page, to a tenth of a point. */
function box(path: ArtworkPath): number[] {
  const b = getProfileBounds(path.profile)
  return [b.minX, b.minY, b.maxX, b.maxY].map((n) => Math.round(n * 10) / 10 + 0)
}

function pixel({ rgba, width }: ArtworkPicture, x: number, y: number): number[] {
  return [...rgba.subarray((y * width + x) * 4, (y * width + x) * 4 + 4)]
}

async function fails(bytes: Uint8Array, code: ArtworkErrorCode): Promise<void> {
  await assert.rejects(read(bytes), (error) => error instanceof ArtworkError && error.code === code)
}

async function pdfTests(): Promise<void> {
  const file = await layeredPdf()
  const first = await read(file)
  assert.deepEqual([first.width, first.height, first.page, first.pageCount], [200, 100, 1, 2])
  assert.deepEqual(first.layers, [{ name: 'Cut', visible: true }, { name: 'Engrave', visible: true }, { name: 'Notes', visible: false }])
  assert.deepEqual(first.paths.map((p) => [p.layer, p.profile.closed, p.hasFill, p.hasStroke]), [
    ['Cut', true, true, false], ['Cut', true, true, false], ['Engrave', false, false, true], ['Notes', false, false, true],
  ])
  assert.deepEqual(box(first.paths[0]), [10, 50, 60, 90])
  assert.equal(first.paths[2].profile.segments[0].type, 'bezier', 'curves stay curves')

  // O with its hole, and K, from a font the file does not carry.
  const second = await read(file, 2)
  assert.equal(second.page, 2)
  assert.deepEqual(second.paths.map((p) => p.name), ['text', 'text', 'text'])
  assert.ok(second.paths.every((p) => p.profile.closed))
  const [, top, , bottom] = box(second.paths[2])
  assert.ok(Math.abs(bottom - 80) < 1 && Math.abs(bottom - top - 28.8) < 1.5, 'letters at the size and place they are written')

  // Three pictures, one of them a mask: placed, with the first line on top.
  const { pictures, notes } = await read(await picturePdf())
  assert.deepEqual(notes, [])
  assert.deepEqual(pictures.map((p) => [p.width, p.height, pixel(p, 0, 0), pixel(p, 0, p.height - 1)]), [
    [20, 10, [255, 0, 0, 255], [0, 0, 255, 255]], [16, 16, [0, 0, 0, 255], [0, 0, 0, 0]], [16, 16, [0, 0, 0, 255], [255, 255, 255, 255]],
  ])
  assert.deepEqual(pictures[0].matrix, { a: 40, b: 0, c: 0, d: 20, e: 10, f: 30 })

  assert.equal((await read(file, 99)).page, 2, 'past the end is the last page')
  await fails(lockedPdf(), 'password')
  await fails(new TextEncoder().encode('%PDF-1.4\nnothing'), 'unreadable')
  await fails(new TextEncoder().encode('hello'), 'unreadable')
}

async function epsTests(): Promise<void> {
  // The page starts at the bounding box corner, y down.
  const square = await eps('100 100 moveto 72 0 rlineto 0 36 rlineto -72 0 rlineto closepath fill')
  assert.deepEqual([square.width, square.height], [144, 72])
  assert.deepEqual(square.paths.map(box), [[0, 36, 72, 72]])
  assert.deepEqual(square.notes, [])

  // Transformations, loops, procedures, dictionaries and save levels.
  const loop = await eps(`/unit 10 def /sq { gsave translate newpath 0 0 unit unit rectfill grestore } bind def
    gsave 100 100 translate 2 2 scale 0 1 2 { dup 20 mul 0 sq pop } for grestore 100 160 sq`)
  assert.deepEqual(loop.paths.map(box), [[0, 52, 20, 72], [40, 52, 60, 72], [80, 52, 100, 72], [0, 2, 10, 12]])

  const circle = await eps('newpath 172 136 20 0 360 arc closepath stroke')
  assert.deepEqual(circle.paths.map(box), [[52, 16, 92, 56]])
  assert.ok(circle.paths[0].profile.closed)

  // A rounded corner by tangents: stays inside the corner and turns the short way.
  const rounded = await eps('100 100 moveto 160 100 160 160 10 arcto 4 {pop} repeat 160 160 lineto stroke')
  assert.deepEqual(rounded.paths.map(box), [[0, 12, 60, 72]])

  // Letters: a font from the program itself is not there, so a stand-in is used.
  const text = await eps('/Helvetica findfont 36 scalefont setfont 110 110 moveto (L) show')
  assert.deepEqual(text.paths.map((p) => p.name), ['text'])
  assert.ok(Math.abs(box(text.paths[0])[3] - 62) < 0.5)

  // Compressed drawing data.
  const hex = await eps('currentfile /ASCIIHexDecode filter cvx exec\n31303020313030203130203130207265637466696c6c>\n')
  assert.deepEqual(hex.paths.map(box), [[0, 62, 10, 72]])

  const picture = await eps('gsave 100 100 translate 50 50 scale 1 1 8 [1 0 0 1 0 0] {<00>} image grestore 100 100 10 10 rectfill')
  assert.deepEqual([picture.paths.length, picture.pictures.length, picture.notes], [1, 0, []], 'a single dot is no picture')

  // Eight lines of gray from black, first line at the bottom; then a palette; then a mask.
  const line = (value: string): string => value.repeat(8)
  const gray = Array.from({ length: 8 }, (_, i) => line((i * 32).toString(16).padStart(2, '0'))).join('')
  const pictures = await eps(`gsave 100 100 translate 40 40 scale 8 8 8 [8 0 0 8 0 0] {<${gray}>} image grestore
    gsave 150 100 translate 40 20 scale [/Indexed /DeviceRGB 1 <ff000000ff00>] setcolorspace
    << /ImageType 1 /Width 8 /Height 8 /BitsPerComponent 1 /Decode [0 1] /ImageMatrix [8 0 0 -8 0 8] /DataSource <0f0f0f0f0f0f0f0f> >> image grestore
    gsave 200 100 translate 40 40 scale 8 8 true [8 0 0 8 0 0] {<8000000000000000>} imagemask grestore`)
  assert.deepEqual(pictures.notes, [])
  const [shades, palette, mask] = pictures.pictures
  assert.deepEqual([pixel(shades, 0, 0), pixel(shades, 0, 7)], [[0, 0, 0, 255], [224, 224, 224, 255]])
  assert.deepEqual(shades.matrix, { a: 40, b: 0, c: 0, d: -40, e: 0, f: 72 })
  assert.deepEqual([pixel(palette, 0, 0), pixel(palette, 7, 0)], [[255, 0, 0, 255], [0, 255, 0, 255]])
  assert.deepEqual(palette.matrix, { a: 40, b: 0, c: 0, d: 20, e: 50, f: 52 })
  assert.deepEqual([pixel(mask, 0, 0)[3], pixel(mask, 1, 0)[3]], [255, 0])

  // One bad command costs only itself; a program that never ends is stopped.
  const broken = await eps('100 100 10 10 rectfill nosuchcommand 120 100 10 10 rectfill')
  assert.deepEqual([broken.paths.length, broken.notes], [2, ['unknown-commands']])
  await fails(epsFile('{ } loop'), 'too-complex')

  // Illustrator's own old format, drawn with commands its header would define.
  const layers = await eps(`%AI5_BeginLayer
1 1 1 1 0 0 0 79 128 255 Lb
(Outline) Ln
0 0 0 1 k
110 110 m 150 110 L 150 150 L 110 150 L 110 110 L f
LB
%AI5_EndLayer--
%AI5_BeginLayer
1 1 1 1 0 0 0 79 128 255 Lb
(Lines) Ln
0 0 0 1 K
200 110 m 230 150 L S
LB
%AI5_EndLayer--`)
  assert.deepEqual(layers.paths.map((p) => [p.layer, p.profile.closed]), [['Outline', true], ['Lines', false]])

  // The preview picture some programs put in front is passed over.
  const body = epsFile('100 100 10 10 rectfill')
  const withPreview = new Uint8Array(30 + body.length + 8)
  const view = new DataView(withPreview.buffer)
  view.setUint32(0, 0xc5d0d3c6)
  view.setUint32(4, 30, true)
  view.setUint32(8, body.length, true)
  withPreview.set(body, 30)
  assert.equal((await read(withPreview)).paths.length, 1)
}

async function main(): Promise<void> {
  await pdfTests()
  await epsTests()
  console.log('readArtwork tests passed')
}

void main()
