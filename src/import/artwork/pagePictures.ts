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


/** Traces the pictures of a PDF, AI or EPS page and puts the outlines where the picture is. */

import { transformProfile, type AffineMatrix2D } from '../normalize'
import { convertLength, type Units } from '../../utils/units'
import type { ClassifiedShape } from '../types'
import { heightImageFromPixels, heightImageLength, type HeightImage } from '../heightImage/heightImage'
import { suggestTrace, tracedShapes, type TracedOutline, type TraceUse } from '../trace/traceImage'
import { cropPicture, tracePicture, type CropArea } from '../trace/tracePicture'
import { clipArea, isClipped, type ArtworkPicture } from './artwork'
import { cutArea, cutLine } from '../../sketch/outlineArea'

/** The width a picture has on its page. */
export function pictureWidth({ matrix }: ArtworkPicture, units: Units): number {
  return convertLength(Math.hypot(matrix.a, matrix.b) / 72, 'inch', units)
}

export function pictureHeight({ matrix }: ArtworkPicture, units: Units): number {
  return convertLength(Math.hypot(matrix.c, matrix.d) / 72, 'inch', units)
}

/**
 * Outlines traced at `width` for the part `crop` of a picture, moved to the
 * picture's place on the page, turned like it and cut by its mask. A width
 * other than the page's makes them larger or smaller from the picture's corner.
 */
export function placeOnPage(
  outlines: readonly TracedOutline[],
  picture: ArtworkPicture,
  image: HeightImage,
  traced: { crop: CropArea | null; width: number },
  units: Units,
): TracedOutline[] {
  const crop = traced.crop ?? { x: 0, y: 0, width: 1, height: 1 }
  const height = heightImageLength(cropPicture(image, traced.crop), traced.width)
  const { a, b, c, d, e, f } = picture.matrix
  const [sx, sy] = [crop.width / traced.width, crop.height / height]
  const toPage: AffineMatrix2D = {
    a: a * sx, b: b * sx, c: c * sy, d: d * sy, e: e + a * crop.x + c * crop.y, f: f + b * crop.x + d * crop.y,
  }
  const point = convertLength(1 / 72, 'inch', units)
  const size = traced.width / (pictureWidth(picture, units) * crop.width)
  const scale = point * size
  const toProject: AffineMatrix2D = { a: scale, b: 0, c: 0, d: scale, e: e * (point - scale), f: f * (point - scale) }
  const mask = isClipped(picture) ? clipArea(picture.clip) : null
  return outlines.flatMap((outline) => {
    const placed = transformProfile(outline.profile, toPage)
    const pieces = !mask ? [placed]
      : placed.closed ? cutArea({ outlines: [placed], evenOdd: false }, mask) : cutLine(placed, mask)
    return pieces.map((piece) => ({ ...outline, profile: transformProfile(piece, toProject) }))
  })
}

/** A picture traced with the settings that suit it, ready to import. Empty when there is nothing to trace. */
export function tracePagePicture(picture: ArtworkPicture, options: { name: string; units: Units; use: TraceUse }): ClassifiedShape[] {
  const { units, use, name } = options
  const image = heightImageFromPixels(picture)
  const settings = {
    ...suggestTrace(image), mode: 'shapes', contrast: 0, crop: null, colors: null, skipped: null, smoothing: 2,
    smallest: convertLength(1, 'mm', units), width: pictureWidth(picture, units),
  } as const
  const traced = tracePicture(image, settings)
  if (!traced.ok) return []
  return tracedShapes(placeOnPage(traced.outlines, picture, image, settings, units), use, name, { x: 0, y: 0 })
}
