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

/** Tells PDF from PostScript by content: .ai files can be either, and so can files that were only renamed. */

import { ArtworkError, type Artwork } from './artwork'
import type { LoadArtworkFont } from './artworkFonts'
import { readEpsArtwork, withoutPreview } from './epsArtwork'
import { readPdfArtwork } from './pdfArtwork'

export async function readArtwork(bytes: Uint8Array, page: number, loadFont: LoadArtworkFont): Promise<Artwork> {
  const start = new TextDecoder('latin1').decode(withoutPreview(bytes).subarray(0, 1024))
  if (start.includes('%PDF-')) return readPdfArtwork(bytes, page, loadFont)
  if (start.includes('%!')) return readEpsArtwork(bytes, loadFont)
  throw new ArtworkError('unreadable')
}
