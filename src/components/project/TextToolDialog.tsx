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

import { useEffect, useMemo, useState } from 'react'
import type { FeatureOperation, Point, TextAlign, TextBoxSettings, TextFontId, TextFontStyle, TextStretch } from '../../types/project'
import { useRestoreCanvasFocus } from '../../utils/useRestoreCanvasFocus'
import {
  defaultFontIdForStyle, defaultStencilBridgeWidth, defaultTextToolConfig, getTextFontOptions, stencilApplies,
  type TextToolConfig,
} from '../../text'
import { storedUserFont, type UserFont } from '../../text/fontFile'
import {
  carryTextGaps, DEFAULT_TEXT_LINES, LETTER_GAP_RANGE, LETTER_SPACING_RANGE, LINE_SPACING_RANGE, normalizeTextGaps, normalizeTextString, textBlockKey,
} from '../../text/textSettings'
import { useFontLibraryStore } from '../../store/fontLibraryStore'
import { useProjectStore } from '../../store/projectStore'
import { TextPreview } from './TextPreview'
import { selectedShapeBounds } from './selectedShapeBounds'
import { Select } from '../Select'
import { formHasChanges } from '../common/formDraft'
import { dialogsEn } from '../../i18n/locales/en/dialogs'
import type { MessageParams } from '../../i18n/catalog'
import { useI18n } from '../../i18n/i18nContext'

interface TextToolDialogProps {
  onClose: () => void
  /** `placeAt` is the top left corner when the run fills a selected shape, so nobody has to click. */
  onConfirm: (config: TextToolConfig, placeAt?: Point) => void
  /**
   * Current values when Properties reopens the dialog to edit an existing run
   * (issue #1112). Absent for creation, which starts from the defaults.
   */
  initial?: TextToolConfig
  mode?: 'create' | 'edit'
  /** Height an existing run's letters are drawn at, which its frame can scale away from `initial.size`. */
  letterHeight?: number
  /** The run follows a curve, which a text box cannot. */
  curved?: boolean
}

/** What sets the size of the letters: their own height, or a box they fill. */
type TextFit = 'height' | 'box' | 'shape'

const USER_FONT = 'user:'

function inRange(value: number, { min, max }: { min: number; max: number }): boolean {
  return Number.isFinite(value) && value >= min && value <= max
}

export function TextToolDialog({ onClose, onConfirm, initial, mode = 'create', letterHeight, curved = false }: TextToolDialogProps) {
  useRestoreCanvasFocus()
  const units = useProjectStore((state) => state.project.meta.units)
  const defaults = initial ?? defaultTextToolConfig(units)
  const [text, setText] = useState(defaults.text)
  const [style, setStyle] = useState<TextFontStyle>(defaults.style)
  const [fontId, setFontId] = useState(defaults.fontId)
  const [size, setSize] = useState(String(defaults.size))
  const [operation, setOperation] = useState<FeatureOperation>(defaults.operation)
  const [stencilOn, setStencilOn] = useState(!!defaults.stencil)
  // Null until typed, so the suggested width follows the height being entered.
  const [bridgeWidth, setBridgeWidth] = useState(defaults.stencil ? String(defaults.stencil.bridgeWidth) : null)
  const [bridgesPerCounter, setBridgesPerCounter] = useState<1 | 2>(defaults.stencil?.bridgesPerCounter ?? 2)
  const { t } = useI18n()
  const isEdit = mode === 'edit'

  const [userFont, setUserFont] = useState<UserFont | null>(() => (
    defaults.font ? storedUserFont(defaults.font, defaults.style) : null
  ))
  const [fontProblem, setFontProblem] = useState<string | null>(null)
  const { added, installed, load: loadFonts, addFiles, remove: removeFont, open: openFont } = useFontLibraryStore()

  const [spacing, setSpacing] = useState(String(defaults.letterSpacing ?? 0))
  const [align, setAlign] = useState<TextAlign>(defaults.lines?.align ?? DEFAULT_TEXT_LINES.align)
  const [lineSpacing, setLineSpacing] = useState(String(defaults.lines?.spacing ?? DEFAULT_TEXT_LINES.spacing))

  // The shape selected when the dialog opened: a plaque the text can fill.
  const [shape] = useState(() => (isEdit ? null : selectedShapeBounds(useProjectStore.getState())))
  const [fit, setFit] = useState<TextFit>(defaults.box ? 'box' : 'height')
  const [boxWidth, setBoxWidth] = useState(String(shape?.width ?? (units === 'inch' ? 4 : 100)))
  const [boxHeight, setBoxHeight] = useState(String(shape?.height ?? (units === 'inch' ? 2 : 50)))
  const [margin, setMargin] = useState(String(defaults.box?.margin ?? (units === 'inch' ? 0.2 : 5)))
  const [stretchX, setStretchX] = useState<TextStretch | 'none'>(defaults.box?.stretchX ?? 'none')
  const [stretchY, setStretchY] = useState<TextStretch | 'none'>(defaults.box?.stretchY ?? 'none')
  const [vertical, setVertical] = useState(!!defaults.lines?.vertical)
  const [plainLetters, setPlainLetters] = useState(!!defaults.plainLetters)
  // Kept with the text they were set on, so editing the text carries them along.
  const [gapState, setGapState] = useState({ gaps: defaults.gaps ?? {}, text: defaults.text })
  const [gapPlace, setGapPlace] = useState(0)
  const [gapText, setGapText] = useState<string | null>(null)
  const [verticalAlign, setVerticalAlign] = useState<TextBoxSettings['verticalAlign']>(defaults.box?.verticalAlign ?? 'middle')

  // What this save would store, compared with the run the dialog opened on
  // (issue #1112 F4). Reopening an existing run and applying without an edit
  // used to rewrite identical text as an empty undo step; the button says so
  // instead. Both sides are normalised the way a save stores them, so a height
  // typed as "12.0" or a line break between the same words is not an edit.
  // Only the fields this dialog edits are compared; a run's layout is not one.
  const parsedSize = Number(size)
  const drawnHeight = letterHeight ?? parsedSize
  const suggestedWidth = defaultStencilBridgeWidth(drawnHeight > 0 ? drawnHeight : defaults.size)
  const bridgeWidthText = bridgeWidth ?? String(suggestedWidth)
  const parsedBridgeWidth = Number(bridgeWidthText)
  // A new box only finds its letter height once placed, so there is no limit to check yet.
  const bridgeWidthValid = parsedBridgeWidth > 0
    && (parsedBridgeWidth < drawnHeight / 4 || (fit !== 'height' && letterHeight === undefined))
  const showStencil = stencilApplies({ style, operation })
  // Hidden settings are kept for when the run is switched back, so only a width
  // the user can see may block the form.
  const stencil = stencilOn
    ? {
      bridgeWidth: bridgeWidthValid || showStencil ? parsedBridgeWidth : suggestedWidth,
      bridgesPerCounter,
    }
    : null
  const hasBox = fit !== 'height'
  const hasLines = hasBox || vertical || normalizeTextString(text, true).includes('\n')
  const boxSize = fit === 'shape' && shape
    ? { width: shape.width, height: shape.height }
    : isEdit ? defaults.boxSize ?? null : { width: Number(boxWidth), height: Number(boxHeight) }
  const spacingValid = inRange(Number(spacing), LETTER_SPACING_RANGE)
  const lineSpacingValid = inRange(Number(lineSpacing), LINE_SPACING_RANGE)
  const marginValid = margin.trim() !== '' && Number(margin) >= 0
  const boxValid = !!boxSize && boxSize.width > 0 && boxSize.height > 0
  const textValue = normalizeTextString(text, hasLines)
  const font = useMemo(() => userFont?.dataFor(textValue) ?? null, [userFont, textValue])
  const missingLetters = userFont
    ? [...new Set(textValue.replace(/\s/g, ''))].filter((char) => !userFont.has(char))
    : []
  // Leaving a box, a run needs a height again; otherwise a placed run's frame sets its size.
  const asksHeight = !hasBox && (!isEdit || !!defaults.box)
  const letterList = [...textValue]
  const gaps = carryTextGaps(gapState.gaps, gapState.text, textValue)
  const pairs = letterList.slice(0, -1).flatMap((char, place) => (
    char === '\n' || letterList[place + 1] === '\n' ? [] : [{ value: String(place), label: `${char === ' ' ? '␣' : char}${letterList[place + 1] === ' ' ? '␣' : letterList[place + 1]}  (${place + 1})` }]
  ))
  const shownPair = pairs.some(({ value }) => value === String(gapPlace)) ? String(gapPlace) : pairs[0]?.value
  const gapValueText = gapText ?? String(gaps[shownPair ?? ''] ?? 0)
  const gapValid = inRange(Number(gapValueText), LETTER_GAP_RANGE) && gapValueText.trim() !== ''
  const valid = textValue !== '' && parsedSize > 0 && Number.isFinite(parsedSize)
    && (!stencilOn || !showStencil || bridgeWidthValid)
    && gapValid && spacingValid && (!hasLines || lineSpacingValid) && (!hasBox || (marginValid && boxValid))
    && (!userFont || !!font)
  const block = {
    font,
    letterSpacing: Number(spacing) || undefined,
    gaps: normalizeTextGaps(gaps) ?? null,
    plainLetters: plainLetters ? true as const : undefined,
    lines: hasLines ? { align, spacing: Number(lineSpacing), ...(vertical ? { vertical: true as const } : {}) } : null,
    box: hasBox
      ? {
        margin: Number(margin),
        verticalAlign,
        ...(stretchX === 'none' ? {} : { stretchX }),
        ...(stretchY === 'none' ? {} : { stretchY }),
      }
      : null,
  }
  const config: TextToolConfig = {
    text: textValue,
    style,
    fontId,
    size: parsedSize,
    operation,
    stencil,
    ...block,
    ...(hasBox ? { boxSize } : {}),
  }
  const draft = {
    text: textValue, style, fontId, size: parsedSize, operation, stencil, block: textBlockKey(block),
  }
  const saved = {
    text: defaults.text,
    style: defaults.style,
    fontId: defaults.fontId,
    size: defaults.size,
    operation: defaults.operation,
    stencil: defaults.stencil ?? null,
    block: textBlockKey(defaults),
  }
  const canApply = valid && (!isEdit || formHasChanges(saved, draft))

  function setGap(value: string) {
    setGapText(value)
    const size = Number(value)
    if (!shownPair || value.trim() === '' || !inRange(size, LETTER_GAP_RANGE)) return
    setGapState({ gaps: { ...gaps, [shownPair]: size }, text: textValue })
  }

  const stretchOptions = (['none', 'spacing', 'letters'] as const).map((value) => ({ value: value as TextStretch | 'none', label: td(`dialogs.textTool.stretch.${value}`) }))

  function td(key: keyof typeof dialogsEn, params?: MessageParams): string {
    return t(key, params)
  }

  const fontOptions = [
    ...added.filter((entry) => entry.font.style === style)
      .map((entry) => ({ value: USER_FONT + entry.font.id, label: entry.font.name, group: td('dialogs.textTool.fontGroup.added') })),
    ...getTextFontOptions(style)
      .map((option) => ({ value: option.id as string, label: option.label, group: td('dialogs.textTool.fontGroup.builtIn') })),
    // Whether an installed font is single-line shows only once it is opened, and hardly any is.
    ...(style === 'outline' ? installed : [])
      .map((entry) => ({ value: USER_FONT + entry.id, label: entry.name, group: td('dialogs.textTool.fontGroup.installed') })),
  ]
  const fontValue = userFont ? USER_FONT + userFont.id : fontId
  if (userFont && !fontOptions.some((option) => option.value === fontValue)) {
    // A project from another computer: the run still holds its letters.
    fontOptions.unshift({ value: fontValue, label: userFont.name, group: td('dialogs.textTool.fontGroup.project') })
  }

  function chooseStyle(next: TextFontStyle) {
    if (next === style) return
    setStyle(next)
    setUserFont(null)
    setFontId(defaultFontIdForStyle(next))
    setFontProblem(null)
  }

  function applyFont(next: UserFont) {
    setUserFont(next)
    setStyle(next.style)
    setFontId(defaultFontIdForStyle(next.style))
    setFontProblem(null)
  }

  async function chooseFont(value: string) {
    if (!value.startsWith(USER_FONT)) {
      setUserFont(null)
      setFontId(value as TextFontId)
      setFontProblem(null)
      return
    }
    const id = value.slice(USER_FONT.length)
    if (id === userFont?.id) return
    const opened = await openFont(id)
    if (opened) applyFont(opened)
    else setFontProblem(td('dialogs.textTool.fontUnreadable', { name: fontOptions.find((option) => option.value === value)?.label ?? id }))
  }

  async function addFonts() {
    const { fonts, failed } = await addFiles()
    if (fonts.length > 0) applyFont(fonts[0])
    if (failed.length > 0) setFontProblem(td('dialogs.textTool.fontUnreadable', { name: failed.join(', ') }))
  }

  // A run stores only the letters it uses. When this computer has the font, use
  // that instead, so new letters can be typed.
  const storedFontId = defaults.font?.id
  useEffect(() => {
    let current = true
    void loadFonts()
    if (storedFontId !== undefined) {
      void openFont(storedFontId).then((opened) => {
        if (current && opened) setUserFont((shown) => (shown?.id === opened.id ? opened : shown))
      })
    }
    return () => { current = false }
  }, [loadFonts, openFont, storedFontId])

  useEffect(() => {
    function handleKeyDown(event: KeyboardEvent) {
      if (event.key === 'Escape') {
        onClose()
      }
    }

    window.addEventListener('keydown', handleKeyDown)
    return () => window.removeEventListener('keydown', handleKeyDown)
  }, [onClose])

  function handleCreate() {
    if (!canApply) return
    onConfirm(config, fit === 'shape' && shape ? { x: shape.minX, y: shape.minY } : undefined)
  }

  return (
    <div className="dialog-backdrop" onClick={onClose}>
      <div className={"dialog dialog--text"} onClick={(event) => event.stopPropagation()}>
        <div className="dialog-header">
          <h2 className="dialog-title">{td(isEdit ? 'dialogs.textTool.editTitle' : 'dialogs.textTool.title')}</h2>
          <button className="dialog-close" onClick={onClose} aria-label={td('dialogs.common.close')} type="button">
            <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
              <path d="M18 6L6 18M6 6l12 12" />
            </svg>
          </button>
        </div>

        <div className="dialog-body dialog-body--text">
          <div className="dialog-section">
            <div className="dialog-section-group">
              <label className="dialog-section-title" htmlFor="text-tool-value">{td('dialogs.textTool.text')}</label>
              <div className="properties-field">
                <textarea
                  id="text-tool-value"
                  rows={3}
                  value={text}
                  onChange={(event) => setText(event.target.value)}
                  spellCheck
                  autoFocus
                />
              </div>
            </div>
            <div className="dialog-section-group">
              <label className="dialog-section-title">{td('dialogs.textTool.fontStyle')}</label>
              <div className="properties-field">
                <Select
                  value={style}
                  options={[
                    { value: 'skeleton' as TextFontStyle, label: td('dialogs.textTool.style.skeleton') },
                    { value: 'outline' as TextFontStyle, label: td('dialogs.textTool.style.outline') },
                  ]}
                  onChange={chooseStyle}
                />
              </div>
            </div>
            <div className="dialog-section-group">
              <label className="dialog-section-title">{td('dialogs.textTool.font')}</label>
              <div className="properties-field">
                <Select
                  value={fontValue}
                  options={fontOptions}
                  searchLabel={td('dialogs.textTool.fontSearch')}
                  onChange={(value) => { void chooseFont(value) }}
                />
              </div>
              <div className="text-dialog__font-actions">
                <button className="feat-btn" type="button" onClick={() => { void addFonts() }}>
                  {td('dialogs.textTool.addFont')}
                </button>
                {userFont && added.some((entry) => entry.font.id === userFont.id) ? (
                  <button
                    className="feat-btn"
                    type="button"
                    onClick={() => {
                      void removeFont(userFont.id)
                      setUserFont(null)
                    }}
                  >
                    {td('dialogs.textTool.removeFont')}
                  </button>
                ) : null}
              </div>
              {fontProblem ? <div className="cam-field-message" role="alert">{fontProblem}</div> : null}
              {missingLetters.length > 0 ? (
                <div className="cam-field-message" role="alert">
                  {td('dialogs.textTool.missingLetters', { letters: missingLetters.join(' ') })}
                </div>
              ) : null}
            </div>
            {/* A placed run's frame sets its size, so a height typed here would
                not change what is drawn. Edit keeps the run's size and Resize on
                the instance changes it (issue #1325). */}
            {!asksHeight ? null : (
            <div className="dialog-section-group">
              <label className="dialog-section-title" htmlFor="text-tool-size">{td('dialogs.textTool.height')}</label>
              <div className="properties-field">
                <input
                  id="text-tool-size"
                  type="number"
                  min="0.001"
                  step="any"
                  value={size}
                  onChange={(event) => setSize(event.target.value)}
                />
              </div>
            </div>
            )}
            <div className="dialog-section-group">
              <label className="dialog-section-title">{td('dialogs.textTool.operation')}</label>
              <div className="properties-field">
                <Select
                  value={operation}
                  options={[
                    { value: 'subtract' as FeatureOperation, label: td('dialogs.textTool.operation.subtract') },
                    { value: 'add' as FeatureOperation, label: td('dialogs.textTool.operation.add') },
                  ]}
                  onChange={(v) => setOperation(v)}
                />
              </div>
            </div>
            {showStencil ? (
              <div className="dialog-section-group">
                <label className="import-dialog__toggle-row">
                  <span className="import-dialog__toggle-label">{td('dialogs.textTool.stencil')}</span>
                  <input
                    className="import-dialog__toggle-input"
                    id="text-tool-stencil"
                    type="checkbox"
                    checked={stencilOn}
                    onChange={(event) => setStencilOn(event.target.checked)}
                  />
                </label>
                <div className="cam-field-message">{td('dialogs.textTool.stencilHelp')}</div>
              </div>
            ) : null}
            {showStencil && stencilOn ? (
              <>
                <div className="dialog-section-group">
                  <label className="dialog-section-title" htmlFor="text-tool-bridge-width">{td('dialogs.textTool.bridgeWidth')}</label>
                  <div className="properties-field">
                    <input
                      id="text-tool-bridge-width"
                      type="number"
                      min="0"
                      step="any"
                      value={bridgeWidthText}
                      aria-invalid={!bridgeWidthValid}
                      onChange={(event) => setBridgeWidth(event.target.value)}
                    />
                  </div>
                  {bridgeWidthValid ? null : (
                    <div className="cam-field-message">{td('dialogs.textTool.bridgeWidthInvalid')}</div>
                  )}
                </div>
                <div className="dialog-section-group">
                  <label className="dialog-section-title">{td('dialogs.textTool.bridgesPerOpening')}</label>
                  <div className="properties-field">
                    <Select
                      value={String(bridgesPerCounter)}
                      options={[{ value: '1', label: '1' }, { value: '2', label: '2' }]}
                      onChange={(v) => setBridgesPerCounter(v === '1' ? 1 : 2)}
                    />
                  </div>
                </div>
              </>
            ) : null}
          </div>

          <div className="dialog-section">
            <TextPreview config={valid ? config : null} label={td('dialogs.textTool.preview')} />
            <div className="text-dialog__pair">
              <NumberField
                id="text-tool-spacing"
                label={td('dialogs.textTool.letterSpacing')}
                value={spacing}
                valid={spacingValid}
                onChange={setSpacing}
              />
              {hasLines ? (
                <NumberField
                  id="text-tool-line-spacing"
                  label={td('dialogs.textTool.lineSpacing')}
                  value={lineSpacing}
                  valid={lineSpacingValid}
                  onChange={setLineSpacing}
                />
              ) : null}
            </div>
            {pairs.length > 0 && !vertical ? (
              <div className="text-dialog__pair">
                <div className="dialog-section-group">
                  <label className="dialog-section-title">{td('dialogs.textTool.gapPair')}</label>
                  <div className="properties-field">
                    <Select
                      value={shownPair!}
                      options={pairs}
                      onChange={(value) => {
                        setGapPlace(Number(value))
                        setGapText(null)
                      }}
                    />
                  </div>
                </div>
                <NumberField id="text-tool-gap" label={td('dialogs.textTool.gapSize')} value={gapValueText} valid={gapValid} onChange={setGap} />
              </div>
            ) : null}
            {userFont && font?.words ? (
              <label className="import-dialog__toggle-row">
                <span className="import-dialog__toggle-label">{td('dialogs.textTool.ligatures')}</span>
                <input id="text-tool-ligatures" className="import-dialog__toggle-input" type="checkbox" checked={!plainLetters} onChange={(event) => setPlainLetters(!event.target.checked)} />
              </label>
            ) : null}
            <label className="import-dialog__toggle-row">
              <span className="import-dialog__toggle-label">{td('dialogs.textTool.vertical')}</span>
              <input id="text-tool-vertical" className="import-dialog__toggle-input" type="checkbox" checked={vertical} onChange={(event) => setVertical(event.target.checked)} />
            </label>
            {hasBox ? (
              <div className="text-dialog__pair">
                <div className="dialog-section-group">
                  <label className="dialog-section-title">{td('dialogs.textTool.stretchX')}</label>
                  <div className="properties-field"><Select value={stretchX} options={stretchOptions} onChange={setStretchX} /></div>
                </div>
                <div className="dialog-section-group">
                  <label className="dialog-section-title">{td('dialogs.textTool.stretchY')}</label>
                  <div className="properties-field"><Select value={stretchY} options={stretchOptions} onChange={setStretchY} /></div>
                </div>
              </div>
            ) : null}
            {curved ? null : (
              <div className="dialog-section-group">
                <label className="dialog-section-title">{td('dialogs.textTool.fit')}</label>
                <div className="properties-field">
                  <Select
                    value={fit}
                    options={[
                      { value: 'height' as TextFit, label: td('dialogs.textTool.fit.height') },
                      ...(shape ? [{ value: 'shape' as TextFit, label: td('dialogs.textTool.fit.shape') }] : []),
                      { value: 'box' as TextFit, label: td('dialogs.textTool.fit.box') },
                    ]}
                    onChange={setFit}
                  />
                </div>
                {hasBox ? <div className="cam-field-message">{td('dialogs.textTool.fitHelp')}</div> : null}
              </div>
            )}
            {fit === 'box' && !isEdit ? (
              <div className="text-dialog__pair">
                <NumberField
                  id="text-tool-box-width"
                  label={td('dialogs.textTool.boxWidth')}
                  value={boxWidth}
                  valid={Number(boxWidth) > 0}
                  onChange={setBoxWidth}
                />
                <NumberField
                  id="text-tool-box-height"
                  label={td('dialogs.textTool.boxHeight')}
                  value={boxHeight}
                  valid={Number(boxHeight) > 0}
                  onChange={setBoxHeight}
                />
              </div>
            ) : null}
            {hasLines ? (
              <div className="text-dialog__pair">
                <div className="dialog-section-group">
                  <label className="dialog-section-title">{td('dialogs.textTool.align')}</label>
                  <div className="properties-field">
                    <Select
                      value={align}
                      options={[
                        { value: 'left' as TextAlign, label: td('dialogs.textTool.align.left') },
                        { value: 'center' as TextAlign, label: td('dialogs.textTool.align.center') },
                        { value: 'right' as TextAlign, label: td('dialogs.textTool.align.right') },
                      ]}
                      onChange={setAlign}
                    />
                  </div>
                </div>
                {hasBox ? (
                  <div className="dialog-section-group">
                    <label className="dialog-section-title">{td('dialogs.textTool.verticalAlign')}</label>
                    <div className="properties-field">
                      <Select
                        value={verticalAlign}
                        options={[
                          { value: 'top' as TextBoxSettings['verticalAlign'], label: td('dialogs.textTool.verticalAlign.top') },
                          { value: 'middle' as TextBoxSettings['verticalAlign'], label: td('dialogs.textTool.verticalAlign.middle') },
                          { value: 'bottom' as TextBoxSettings['verticalAlign'], label: td('dialogs.textTool.verticalAlign.bottom') },
                        ]}
                        onChange={setVerticalAlign}
                      />
                    </div>
                  </div>
                ) : null}
              </div>
            ) : null}
            {hasBox ? (
              <NumberField
                id="text-tool-margin"
                label={td('dialogs.textTool.margin')}
                value={margin}
                valid={marginValid}
                onChange={setMargin}
              />
            ) : null}
            <div className="cam-field-message">{td('dialogs.textTool.helpText')}</div>
          </div>
        </div>

        <div className="dialog-footer">
          <button className="feat-btn" type="button" onClick={onClose}>
            {td('dialogs.common.cancel')}
          </button>
          {/* Creation has no saved state to compare against, so its button keeps
              its own behaviour; reopening an existing run greys out an Apply
              that would write nothing (issue #1112 F4). */}
          <button className="feat-btn" type="button" onClick={handleCreate} disabled={isEdit && !canApply}>
            {td(isEdit ? 'dialogs.common.apply' : 'dialogs.textTool.placeText')}
          </button>
        </div>
      </div>
    </div>
  )
}

interface NumberFieldProps {
  id: string
  label: string
  value: string
  valid: boolean
  onChange: (value: string) => void
}

function NumberField({ id, label, value, valid, onChange }: NumberFieldProps) {
  return (
    <div className="dialog-section-group">
      <label className="dialog-section-title" htmlFor={id}>{label}</label>
      <div className="properties-field">
        <input
          id={id}
          type="number"
          step="any"
          value={value}
          aria-invalid={!valid}
          onChange={(event) => onChange(event.target.value)}
        />
      </div>
    </div>
  )
}
