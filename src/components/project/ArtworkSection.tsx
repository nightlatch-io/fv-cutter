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

import type { Artwork, ArtworkNote, ArtworkPicture } from '../../import/artwork/artwork'
import { pictureHeight, pictureWidth } from '../../import/artwork/pagePictures'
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
  tracePictures: boolean
  onTracePictures: (trace: boolean) => void
  onOpenPicture: (picture: ArtworkPicture) => void
  onPage: (page: number) => void
}

/** Page choice, page size and what the import leaves out, for PDF, AI and EPS files. */
export function ArtworkSection({ artwork, units, reading, tracePictures, onTracePictures, onOpenPicture, onPage }: ArtworkSectionProps) {
  const { t } = useI18n()
  const td = (key: DialogKey, params?: MessageParams): string => t(key, params)
  const length = (value: number): string => formatLength(value, units)
  const size = (points: number): string => length(convertLength(points / 72, 'inch', units))
  const nothing = artwork.paths.length === 0 && artwork.pictures.length === 0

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
      {artwork.pictures.length > 0 ? (
        <label className="import-dialog__toggle-row">
          <span className="import-dialog__toggle-label">{td('dialogs.importGeometry.artwork.tracePictures', { count: artwork.pictures.length })}</span>
          <input
            className="import-dialog__toggle-input"
            type="checkbox"
            checked={tracePictures}
            onChange={(event) => onTracePictures(event.target.checked)}
            data-testid="import-artwork-trace-pictures"
          />
        </label>
      ) : null}
      {artwork.pictures.map((picture, i) => (
        <div className="import-dialog__info-row" key={i}>
          <span>
            {td('dialogs.importGeometry.artwork.picture', {
              number: i + 1,
              size: `${length(pictureWidth(picture, units))} × ${length(pictureHeight(picture, units))} ${units === 'inch' ? 'in' : 'mm'}`,
            })}
          </span>
          <button type="button" className="btn-secondary" onClick={() => onOpenPicture(picture)} data-testid={`import-artwork-picture-${i + 1}`}>
            {td('dialogs.importGeometry.artwork.openPicture')}
          </button>
        </div>
      ))}
      {artwork.notes.length > 0 || nothing ? (
        <div className="export-warning-list" data-testid="import-artwork-notes">
          {nothing ? <div className="export-warning">{td('dialogs.importGeometry.artwork.nothing')}</div> : null}
          {artwork.notes.map((note) => <div key={note} className="export-warning">{td(NOTES[note])}</div>)}
        </div>
      ) : null}
    </>
  )
}
