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

/** Small PDF and EPS files for the artwork import tests, so no real artwork is checked in. */

import { PDFDocument, PDFHexString, PDFName, StandardFonts } from 'pdf-lib'

/** Two pages of 200 by 100 points: layers "Cut" and "Engrave" with a hidden "Notes" on the first, text on the second. */
export async function layeredPdf(): Promise<Uint8Array> {
  const pdf = await PDFDocument.create()
  const page = pdf.addPage([200, 100])
  const { context } = pdf
  // pdf-lib turns plain strings into names; layer names have to be strings.
  const groups = ['Cut', 'Engrave', 'Notes'].map((name) => context.register(context.obj({ Type: 'OCG', Name: PDFHexString.fromText(name) })))
  pdf.catalog.set(PDFName.of('OCProperties'), context.obj({ OCGs: groups, D: { Order: groups, OFF: [groups[2]] } }))
  page.node.set(PDFName.of('Resources'), context.obj({ Properties: { L0: groups[0], L1: groups[1], L2: groups[2] } }))
  const content = context.stream([
    '1 g 0 0 200 100 re f',
    '/OC /L0 BDC 0 g 10 10 50 40 re f 20 20 10 10 re f EMC',
    '/OC /L1 BDC 0 G 100 50 m 120 90 140 90 160 50 c S EMC',
    '/OC /L2 BDC 0 G 5 5 m 195 5 l S EMC',
  ].join('\n'))
  page.node.set(PDFName.of('Contents'), context.register(content))
  const second = pdf.addPage([200, 100])
  second.drawText('OK', { x: 20, y: 20, size: 40, font: await pdf.embedFont(StandardFonts.HelveticaBold) })
  return pdf.save()
}

/** Encrypted with a password nobody knows. */
export function lockedPdf(): Uint8Array {
  const junk = 'ab'.repeat(32)
  const objects = [
    '<< /Type /Catalog /Pages 2 0 R >>',
    '<< /Type /Pages /Kids [3 0 R] /Count 1 >>',
    '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 10 10] >>',
    `<< /Filter /Standard /V 1 /R 2 /O <${junk}> /U <${junk}> /P -4 >>`,
  ]
  let text = '%PDF-1.4\n'
  const offsets = objects.map((body, i) => {
    const at = text.length
    text += `${i + 1} 0 obj\n${body}\nendobj\n`
    return at
  })
  const xref = text.length
  text += `xref\n0 5\n0000000000 65535 f \n${offsets.map((at) => `${String(at).padStart(10, '0')} 00000 n \n`).join('')}`
  text += `trailer\n<< /Size 5 /Root 1 0 R /Encrypt 4 0 R /ID [<01> <01>] >>\nstartxref\n${xref}\n%%EOF\n`
  return new TextEncoder().encode(text)
}

/** An EPS of 144 by 72 points around the given program. */
export function epsFile(program: string): Uint8Array {
  return new TextEncoder().encode(`%!PS-Adobe-3.0 EPSF-3.0\n%%BoundingBox: 100 100 244 172\n%%EndComments\n${program}\nshowpage\n%%EOF\n`)
}

/** A page with a color picture, red above blue, a mask with ink in its upper half, and the same as a black and white picture. */
export async function picturePdf(): Promise<Uint8Array> {
  const pdf = await PDFDocument.create()
  const page = pdf.addPage([200, 100])
  const { context } = pdf
  const color = Uint8Array.from({ length: 20 * 10 * 3 }, (_, i) => (i % 3 === (i < 20 * 5 * 3 ? 0 : 2) ? 255 : 0))
  const bits = Uint8Array.from({ length: 16 * 2 }, (_, i) => (i < 16 ? 0 : 255))
  const picture = { Type: 'XObject', Subtype: 'Image' }
  const add = (data: Uint8Array, dict: Record<string, string | number | boolean>) => context.register(context.stream(data, { ...picture, ...dict }))
  page.node.set(PDFName.of('Resources'), context.obj({
    XObject: {
      A: add(color, { Width: 20, Height: 10, BitsPerComponent: 8, ColorSpace: 'DeviceRGB' }),
      B: add(bits, { Width: 16, Height: 16, BitsPerComponent: 1, ImageMask: true }),
      C: add(bits, { Width: 16, Height: 16, BitsPerComponent: 1, ColorSpace: 'DeviceGray' }),
    },
  }))
  page.node.set(PDFName.of('Contents'), context.register(context.stream([
    'q 40 0 0 20 10 50 cm /A Do Q', 'q 0 g 30 0 0 30 60 50 cm /B Do Q', 'q 30 0 0 30 100 50 cm /C Do Q',
  ].join('\n'))))
  return pdf.save()
}
