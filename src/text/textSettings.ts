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
 * The optional parts of a text run that go beyond one line in a built-in font:
 * the user's own font, letter spacing, several lines and a text box. A run with
 * none of them keeps the original single-line path in `index.ts`, so files
 * saved before these existed draw exactly as they did.
 */

import type { TextBoxSettings, TextFeatureData, TextLineSettings } from '../types/project'
import { normalizeTextFontData } from './fontGlyphs'

/** The fields this module owns, in stored form. */
export type TextBlockFields = Pick<TextFeatureData, 'font' | 'letterSpacing' | 'lines' | 'box'>
type TextBlockInput = { [K in keyof TextBlockFields]?: TextBlockFields[K] | null }

export const DEFAULT_TEXT_LINES: TextLineSettings = { align: 'center', spacing: 100 }
export const LETTER_SPACING_RANGE = { min: -50, max: 500 } as const
export const LINE_SPACING_RANGE = { min: 30, max: 500 } as const

export function usesTextBlock(text: TextBlockInput): boolean {
  return !!text.font || !!text.letterSpacing || !!text.lines || !!text.box
}

/** The set fields only, so a plain run stores exactly what it always did. */
export function textBlockFields(text: TextBlockInput): TextBlockFields {
  return {
    ...(text.font ? { font: text.font } : {}),
    ...(text.letterSpacing ? { letterSpacing: text.letterSpacing } : {}),
    ...(text.lines ? { lines: { ...text.lines } } : {}),
    ...(text.box ? { box: { ...text.box } } : {}),
  }
}

export function textBlockKey(text: TextBlockInput): string {
  if (!usesTextBlock(text)) return ''
  const { font, letterSpacing, lines, box } = text
  return [
    font ? `${font.id}:${font.key}` : '',
    letterSpacing ?? 0,
    lines ? `${lines.align}:${lines.spacing}` : '',
    box ? `${box.margin}:${box.verticalAlign}` : '',
  ].join('|')
}

export function sameTextBlock(left: TextBlockInput, right: TextBlockInput): boolean {
  return textBlockKey(left) === textBlockKey(right)
}

/** The text a run stores: line breaks kept or flattened, no space around the lines. */
export function normalizeTextString(text: string, keepLines: boolean): string {
  const unified = text.replace(/\r\n?/g, '\n')
  if (!keepLines) return unified.replace(/\s*\n+\s*/g, ' ').trim()
  return unified.split('\n').map((line) => line.trim()).join('\n').replace(/^\n+|\n+$/g, '')
}

function finite(value: unknown, min: number, max: number): number | null {
  return typeof value === 'number' && Number.isFinite(value) ? Math.min(max, Math.max(min, value)) : null
}

function normalizeLines(value: unknown): TextLineSettings | undefined {
  if (typeof value !== 'object' || value === null) return undefined
  const { align, spacing } = value as Partial<Record<keyof TextLineSettings, unknown>>
  return {
    align: align === 'left' || align === 'right' ? align : 'center',
    spacing: finite(spacing, LINE_SPACING_RANGE.min, LINE_SPACING_RANGE.max) ?? DEFAULT_TEXT_LINES.spacing,
  }
}

function normalizeBox(value: unknown): TextBoxSettings | undefined {
  if (typeof value !== 'object' || value === null) return undefined
  const { margin, verticalAlign } = value as Partial<Record<keyof TextBoxSettings, unknown>>
  return {
    margin: finite(margin, 0, Number.MAX_VALUE) ?? 0,
    verticalAlign: verticalAlign === 'top' || verticalAlign === 'bottom' ? verticalAlign : 'middle',
  }
}

/** Stored fields as a file carries them, made usable. Absent fields stay absent. */
export function normalizeTextBlock(text: TextFeatureData): TextBlockFields {
  return {
    ...(text.font !== undefined ? { font: normalizeTextFontData(text.font) } : {}),
    ...(text.letterSpacing !== undefined
      ? { letterSpacing: finite(text.letterSpacing, LETTER_SPACING_RANGE.min, LETTER_SPACING_RANGE.max) ?? undefined }
      : {}),
    ...(text.lines !== undefined ? { lines: normalizeLines(text.lines) } : {}),
    ...(text.box !== undefined ? { box: normalizeBox(text.box) } : {}),
  }
}
