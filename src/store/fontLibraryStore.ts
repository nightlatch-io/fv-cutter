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
 * The fonts the text tool offers besides the built-in ones: files the user added
 * and, in the desktop app, fonts installed on the computer. Not part of a
 * project: a run stores the letters it uses (`TextFontData`).
 */

import { create } from 'zustand'
import { platform, type InstalledFont } from '../platform'
import { FONT_FILE_EXTENSIONS, readFontFile, type UserFont } from '../text/fontFile'
import { removeStoredFontFile, storeFontFile, storedFontFiles } from '../text/fontStorage'

interface AddedFont {
  /** The stored file this face came from; a collection holds several. */
  key: string
  font: UserFont
}

interface FontLibraryState {
  added: AddedFont[]
  installed: InstalledFont[]
  /** Read the stored files and the installed fonts, once per session. */
  load: () => Promise<void>
  /** Ask for font files. `failed` names the ones that could not be read or kept. */
  addFiles: () => Promise<{ fonts: UserFont[]; failed: string[] }>
  remove: (id: string) => Promise<void>
  /** The font with this PostScript name, or null when this computer has none. */
  open: (id: string) => Promise<UserFont | null>
}

let loading: Promise<void> | null = null
const openedInstalled = new Map<string, Promise<UserFont | null>>()

function byName(left: AddedFont, right: AddedFont): number {
  return left.font.name.localeCompare(right.font.name)
}

export const useFontLibraryStore = create<FontLibraryState>((set, get) => {
  const addFaces = (key: string, fonts: UserFont[]) => set((state) => {
    const ids = new Set(fonts.map((font) => font.id))
    return {
      added: [
        ...state.added.filter((entry) => entry.key !== key && !ids.has(entry.font.id)),
        ...fonts.map((font) => ({ key, font })),
      ].sort(byName),
    }
  })

  async function loadAll(): Promise<void> {
    const stored = async () => {
      // A browser may block storage; the built-in fonts still work without it.
      const files = await storedFontFiles().catch(() => [])
      for (const { key, fileName, bytes } of files) {
        await readFontFile(bytes, fileName).then((fonts) => addFaces(key, fonts), () => undefined)
      }
    }
    const installed = async () => {
      set({ installed: await platform.listInstalledFonts().catch(() => []) })
    }
    await Promise.all([stored(), installed()])
  }

  return {
    added: [],
    installed: [],

    load: () => (loading ??= loadAll()),

    addFiles: async () => {
      const files = await platform.pickFontFiles(FONT_FILE_EXTENSIONS)
      const fonts: UserFont[] = []
      const failed: string[] = []
      for (const file of files) {
        try {
          const bytes = new Uint8Array(await file.arrayBuffer())
          const faces = await readFontFile(bytes, file.name)
          const key = faces[0].id
          addFaces(key, faces)
          fonts.push(...faces)
          await storeFontFile({ key, fileName: file.name, bytes })
        } catch {
          failed.push(file.name)
        }
      }
      return { fonts, failed }
    },

    remove: async (id) => {
      const key = get().added.find((entry) => entry.font.id === id)?.key
      if (key === undefined) return
      set((state) => ({ added: state.added.filter((entry) => entry.key !== key) }))
      await removeStoredFontFile(key).catch(() => undefined)
    },

    open: async (id) => {
      await get().load()
      const added = get().added.find((entry) => entry.font.id === id)
      if (added) return added.font
      const entry = get().installed.find((font) => font.id === id)
      if (!entry) return null
      let opened = openedInstalled.get(id)
      if (!opened) {
        opened = platform.readInstalledFont(entry.path)
          .then((bytes) => readFontFile(bytes, entry.name))
          .then((fonts) => fonts.find((font) => font.id === id) ?? fonts[0], () => null)
        openedInstalled.set(id, opened)
      }
      return opened
    },
  }
})
