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

/** Reads a PDF, Illustrator or EPS file off the main thread; one worker per file. */

import { ArtworkError, type Artwork, type ArtworkErrorCode } from './artwork'
import { readArtwork } from './readArtwork'

export interface ArtworkRequest {
  bytes: ArrayBuffer
  page: number
}

export type ArtworkResponse = { artwork: Artwork } | { error: ArtworkErrorCode; detail: string }

const FONT_URLS = import.meta.glob<string>('/node_modules/pdfjs-dist/standard_fonts/*.{pfb,ttf}', { query: '?url', import: 'default', eager: true })
const DECODER_URLS = import.meta.glob<string>('/node_modules/pdfjs-dist/wasm/{jbig2,openjpeg}.wasm', { query: '?url', import: 'default', eager: true })

async function loadFont(fileName: string): Promise<Uint8Array> {
  const url = FONT_URLS[`/node_modules/pdfjs-dist/standard_fonts/${fileName}`] ?? DECODER_URLS[`/node_modules/pdfjs-dist/wasm/${fileName}`]
  if (!url) throw new Error(`No font ${fileName}`)
  const response = await fetch(url)
  if (!response.ok) throw new Error(`No font ${fileName}`)
  return new Uint8Array(await response.arrayBuffer())
}

self.onmessage = async ({ data }: MessageEvent<ArtworkRequest>) => {
  // pdf.js talks to itself through this port as well; only our own requests carry a page.
  if (!(data?.bytes instanceof ArrayBuffer)) return
  let response: ArtworkResponse
  try {
    response = { artwork: await readArtwork(new Uint8Array(data.bytes), data.page, loadFont) }
  } catch (error) {
    response = {
      error: error instanceof ArtworkError ? error.code : 'unreadable',
      detail: error instanceof Error ? error.message : String(error),
    }
  }
  self.postMessage(response)
}
