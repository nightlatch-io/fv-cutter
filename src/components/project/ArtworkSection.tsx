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

import type { Artwork, ArtworkNote } from '../../import/artwork/artwork'
import { dialogsEn } from '../../i18n/locales/en/dialogs'
import type { MessageParams } from '../../i18n/catalog'
import { useI18n } from '../../i18n/i18nContext'
import { convertLength, formatLength, type Units } from '../../utils/units'

type DialogKey = keyof typeof dialogsEn

const NOTES: Record<ArtworkNote, DialogKey> = {
  pictures: 'dialogs.importGeometry.artwork.pictures',
  masks: 'dialogs.importGeometry.artwork.masks',
  'text-missing': 'dialogs.importGeometry.artwork.textMissing',
  'font-replaced': 'dialogs.importGeometry.artwork.fontReplaced',
  'unknown-commands': 'dialogs.importGeometry.artwork.unknownCommands',
}

interface ArtworkSectionProps {
  artwork: Artwork
  units: Units
  reading: boolean
  onPage: (page: number) => void
}

/** Page choice, page size and what the import leaves out, for PDF, AI and EPS files. */
export function ArtworkSection({ artwork, units, reading, onPage }: ArtworkSectionProps) {
  const { t } = useI18n()
  const td = (key: DialogKey, params?: MessageParams): string => t(key, params)
  const size = (points: number): string => formatLength(convertLength(points / 72, 'inch', units), units)

  return (
    <>
      {artwork.pageCount > 1 ? (
        <label className="import-dialog__info-row">
          <span>{td('dialogs.importGeometry.artwork.page', { count: artwork.pageCount })}</span>
          <input
            type="number"
            min="1"
            max={artwork.pageCount}
            step="1"
            key={artwork.page}
            defaultValue={artwork.page}
            disabled={reading}
            onChange={(event) => {
              const page = Number(event.target.value)
              if (Number.isInteger(page) && page >= 1 && page <= artwork.pageCount && page !== artwork.page) onPage(page)
            }}
            data-testid="import-artwork-page"
          />
        </label>
      ) : null}
      <div className="import-dialog__info-row" data-testid="import-artwork-size">
        <span>{td('dialogs.importGeometry.artwork.pageSize')}</span>
        <strong>{`${size(artwork.width)} × ${size(artwork.height)} ${units === 'inch' ? 'in' : 'mm'}`}</strong>
      </div>
      {artwork.notes.length > 0 || artwork.paths.length === 0 ? (
        <div className="export-warning-list" data-testid="import-artwork-notes">
          {artwork.paths.length === 0 ? <div className="export-warning">{td('dialogs.importGeometry.artwork.nothing')}</div> : null}
          {artwork.notes.map((note) => <div key={note} className="export-warning">{td(NOTES[note])}</div>)}
        </div>
      ) : null}
    </>
  )
}
