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

/** Keeps the font files the user added, in this app's own storage on this computer. */

export interface StoredFontFile {
  /** Name of the first face, so adding the same font again replaces it. */
  key: string
  fileName: string
  bytes: Uint8Array
}

const DATABASE = 'fv-cutter-fonts'
const FILES = 'files'

function finished<T>(request: IDBRequest<T>): Promise<T> {
  return new Promise((resolve, reject) => {
    request.onsuccess = () => resolve(request.result)
    request.onerror = () => reject(request.error ?? new Error('Font storage failed'))
  })
}

async function withFiles<T>(mode: IDBTransactionMode, work: (files: IDBObjectStore) => IDBRequest<T>): Promise<T> {
  const opening = indexedDB.open(DATABASE, 1)
  opening.onupgradeneeded = () => opening.result.createObjectStore(FILES, { keyPath: 'key' })
  const database = await finished(opening)
  try {
    const transaction = database.transaction(FILES, mode)
    const committed = new Promise<void>((resolve, reject) => {
      transaction.oncomplete = () => resolve()
      transaction.onabort = () => reject(transaction.error ?? new Error('Font storage failed'))
    })
    const [result] = await Promise.all([finished(work(transaction.objectStore(FILES))), committed])
    return result
  } finally {
    database.close()
  }
}

export function storedFontFiles(): Promise<StoredFontFile[]> {
  return withFiles('readonly', (files) => files.getAll() as IDBRequest<StoredFontFile[]>)
}

export async function storeFontFile(file: StoredFontFile): Promise<void> {
  await withFiles('readwrite', (files) => files.put(file))
}

export async function removeStoredFontFile(key: string): Promise<void> {
  await withFiles('readwrite', (files) => files.delete(key))
}
