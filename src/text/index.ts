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

import { parseFontJson } from './fontData'
import { cleanOutlineContour } from './outlineContours'
import { stencilBridgedContours, type StencilPart } from './stencilBridges'
import { fontGlyph, fontKerning, fontWord, type UnitContour, type UnitGlyph } from './fontGlyphs'
import { joinOverlappingLetters, layoutTextBlock, linesFromBox, type BlockLetters } from './textBlock'
import { DEFAULT_TEXT_LINES, normalizeTextString, textBlockFields, textBlockKey, usesTextBlock, type TextBlockFields } from './textSettings'
import { applyTextReshapes } from './textReshape'
import { arcBaseline, bendShapesToBaseline, pathBaseline, type BendResult, type TextTemplateBounds } from './baseline'
import helvetikerRegular from 'three/examples/fonts/helvetiker_regular.typeface.json'
import helvetikerBold from 'three/examples/fonts/helvetiker_bold.typeface.json'
import optimerRegular from 'three/examples/fonts/optimer_regular.typeface.json'
import optimerBold from 'three/examples/fonts/optimer_bold.typeface.json'
import gentilisRegular from 'three/examples/fonts/gentilis_regular.typeface.json'
import gentilisBold from 'three/examples/fonts/gentilis_bold.typeface.json'
import droidSansRegular from 'three/examples/fonts/droid/droid_sans_regular.typeface.json'
import droidSansBold from 'three/examples/fonts/droid/droid_sans_bold.typeface.json'
import droidSansMonoRegular from 'three/examples/fonts/droid/droid_sans_mono_regular.typeface.json'
import droidSerifRegular from 'three/examples/fonts/droid/droid_serif_regular.typeface.json'
import droidSerifBold from 'three/examples/fonts/droid/droid_serif_bold.typeface.json'
import {
  getProfileBounds,
  profileVertices,
  rectProfile,
  type FeatureOperation,
  type Point,
  type SketchFeature,
  type SketchProfile,
  type TextFontId,
  type TextFeatureData,
  type TextFontStyle,
  type TextLayout,
  type TextReshape,
  type TextStencilSettings,
} from '../types/project'
import { clonePoint, cloneProfile, transformProfile, translateProfile } from '../geometry/profile'
import { isCannedFeature, resolveCannedShapeProfiles, resolveCannedShapeShapes } from '../cannedShapes'

export interface TextToolConfig {
  text: string
  style: TextFontStyle
  fontId: TextFontId
  size: number
  operation: FeatureOperation
  /** Curved baseline. Absent/null is the straight horizontal run. */
  layout?: TextLayout | null
  /** Bridges for cut-through lettering. Absent/null is off. */
  stencil?: TextStencilSettings | null
  font?: TextBlockFields['font'] | null
  letterSpacing?: number
  gaps?: TextBlockFields['gaps'] | null
  plainLetters?: true
  lines?: TextBlockFields['lines'] | null
  /** Ignores `size` and `layout`: the letters take the height that fills `boxSize`. */
  box?: TextBlockFields['box'] | null
  /** The box's measurements. A placed run takes them from its frame instead. */
  boxSize?: { width: number; height: number } | null
}

/** The config a stored run describes. */
export function textRunConfig(
  text: TextFeatureData,
  operation: FeatureOperation,
  layout: TextLayout | null = null,
): TextToolConfig {
  return {
    text: text.text,
    style: text.style,
    fontId: text.fontId,
    size: text.size,
    operation,
    layout,
    stencil: text.stencil ?? null,
    ...textBlockFields(text),
  }
}

/**
 * What a layout did to the run, for the workflow panel to report: the uniform
 * scale `fit: 'fill'` applied, and whether a `natural` run outgrew its span.
 */
export interface TextLayoutMeasure {
  scale: number
  runLength: number
  span: number
  overflows: boolean
}

export interface GeneratedTextShape {
  name: string
  profile: SketchProfile
  operation: FeatureOperation
  /** 1-based glyph position in the text string */
  glyphIndex?: number
  /** The character for this glyph (e.g. "A", "B") */
  glyphChar?: string
  /** Rotation a curved baseline gave the glyph, in radians. */
  glyphAngle?: number
}

interface GlyphDefinition {
  advance: number
  strokes: Array<Array<[number, number]>>
}

interface TextFontDefinition {
  id: TextFontId
  label: string
  style: TextFontStyle
  baseId: 'simple_stroke' | OutlineFontBaseId
  slant?: number
  widthScale?: number
}

interface TextTemplate {
  shapes: GeneratedTextShape[]
  bounds: TextTemplateBounds
  layoutMeasure: TextLayoutMeasure | null
  /** Letter height the shapes are drawn at. */
  letterSize: number
}

const DEFAULT_TEXT = 'TEXT'

/** Default bridge width as a fraction of the letter height. */
const STENCIL_BRIDGE_RATIO = 0.08

const LETTER_SPACING_RATIO = 0.18
const LINE_HEIGHT_RATIO = 1.45

type OutlineFontBaseId =
  | 'helvetiker_regular'
  | 'helvetiker_bold'
  | 'optimer_regular'
  | 'optimer_bold'
  | 'gentilis_regular'
  | 'gentilis_bold'
  | 'droid_sans_regular'
  | 'droid_sans_bold'
  | 'droid_sans_mono_regular'
  | 'droid_serif_regular'
  | 'droid_serif_bold'

const ITALIC_SLANT = 0.22
const CONDENSED_WIDTH_SCALE = 0.82

const TEXT_FONTS: TextFontDefinition[] = [
  { id: 'simple_stroke', label: 'Simple Stroke', style: 'skeleton', baseId: 'simple_stroke' },
  { id: 'simple_stroke_italic', label: 'Simple Stroke Italic', style: 'skeleton', baseId: 'simple_stroke', slant: ITALIC_SLANT },
  { id: 'simple_stroke_condensed', label: 'Simple Stroke Condensed', style: 'skeleton', baseId: 'simple_stroke', widthScale: CONDENSED_WIDTH_SCALE },
  { id: 'simple_stroke_condensed_italic', label: 'Simple Stroke Condensed Italic', style: 'skeleton', baseId: 'simple_stroke', widthScale: CONDENSED_WIDTH_SCALE, slant: ITALIC_SLANT },
  { id: 'helvetiker_regular', label: 'Helvetiker Regular', style: 'outline', baseId: 'helvetiker_regular' },
  { id: 'helvetiker_bold', label: 'Helvetiker Bold', style: 'outline', baseId: 'helvetiker_bold' },
  { id: 'helvetiker_regular_italic', label: 'Helvetiker Regular Italic', style: 'outline', baseId: 'helvetiker_regular', slant: ITALIC_SLANT },
  { id: 'helvetiker_bold_italic', label: 'Helvetiker Bold Italic', style: 'outline', baseId: 'helvetiker_bold', slant: ITALIC_SLANT },
  { id: 'helvetiker_regular_condensed', label: 'Helvetiker Regular Condensed', style: 'outline', baseId: 'helvetiker_regular', widthScale: CONDENSED_WIDTH_SCALE },
  { id: 'helvetiker_bold_condensed', label: 'Helvetiker Bold Condensed', style: 'outline', baseId: 'helvetiker_bold', widthScale: CONDENSED_WIDTH_SCALE },
  { id: 'helvetiker_regular_condensed_italic', label: 'Helvetiker Regular Condensed Italic', style: 'outline', baseId: 'helvetiker_regular', widthScale: CONDENSED_WIDTH_SCALE, slant: ITALIC_SLANT },
  { id: 'helvetiker_bold_condensed_italic', label: 'Helvetiker Bold Condensed Italic', style: 'outline', baseId: 'helvetiker_bold', widthScale: CONDENSED_WIDTH_SCALE, slant: ITALIC_SLANT },
  { id: 'optimer_regular', label: 'Optimer Regular', style: 'outline', baseId: 'optimer_regular' },
  { id: 'optimer_bold', label: 'Optimer Bold', style: 'outline', baseId: 'optimer_bold' },
  { id: 'optimer_regular_italic', label: 'Optimer Regular Italic', style: 'outline', baseId: 'optimer_regular', slant: ITALIC_SLANT },
  { id: 'optimer_bold_italic', label: 'Optimer Bold Italic', style: 'outline', baseId: 'optimer_bold', slant: ITALIC_SLANT },
  { id: 'gentilis_regular', label: 'Gentilis Regular', style: 'outline', baseId: 'gentilis_regular' },
  { id: 'gentilis_bold', label: 'Gentilis Bold', style: 'outline', baseId: 'gentilis_bold' },
  { id: 'gentilis_regular_italic', label: 'Gentilis Regular Italic', style: 'outline', baseId: 'gentilis_regular', slant: ITALIC_SLANT },
  { id: 'gentilis_bold_italic', label: 'Gentilis Bold Italic', style: 'outline', baseId: 'gentilis_bold', slant: ITALIC_SLANT },
  { id: 'droid_sans_regular', label: 'Droid Sans Regular', style: 'outline', baseId: 'droid_sans_regular' },
  { id: 'droid_sans_bold', label: 'Droid Sans Bold', style: 'outline', baseId: 'droid_sans_bold' },
  { id: 'droid_sans_mono_regular', label: 'Droid Sans Mono Regular', style: 'outline', baseId: 'droid_sans_mono_regular' },
  { id: 'droid_sans_regular_italic', label: 'Droid Sans Regular Italic', style: 'outline', baseId: 'droid_sans_regular', slant: ITALIC_SLANT },
  { id: 'droid_sans_bold_italic', label: 'Droid Sans Bold Italic', style: 'outline', baseId: 'droid_sans_bold', slant: ITALIC_SLANT },
  { id: 'droid_sans_mono_regular_italic', label: 'Droid Sans Mono Regular Italic', style: 'outline', baseId: 'droid_sans_mono_regular', slant: ITALIC_SLANT },
  { id: 'droid_serif_regular', label: 'Droid Serif Regular', style: 'outline', baseId: 'droid_serif_regular' },
  { id: 'droid_serif_bold', label: 'Droid Serif Bold', style: 'outline', baseId: 'droid_serif_bold' },
  { id: 'droid_serif_regular_italic', label: 'Droid Serif Regular Italic', style: 'outline', baseId: 'droid_serif_regular', slant: ITALIC_SLANT },
  { id: 'droid_serif_bold_italic', label: 'Droid Serif Bold Italic', style: 'outline', baseId: 'droid_serif_bold', slant: ITALIC_SLANT },
]

const OUTLINE_FONTS = {
  helvetiker_regular: parseFontJson(helvetikerRegular),
  helvetiker_bold: parseFontJson(helvetikerBold),
  optimer_regular: parseFontJson(optimerRegular),
  optimer_bold: parseFontJson(optimerBold),
  gentilis_regular: parseFontJson(gentilisRegular),
  gentilis_bold: parseFontJson(gentilisBold),
  droid_sans_regular: parseFontJson(droidSansRegular),
  droid_sans_bold: parseFontJson(droidSansBold),
  droid_sans_mono_regular: parseFontJson(droidSansMonoRegular),
  droid_serif_regular: parseFontJson(droidSerifRegular),
  droid_serif_bold: parseFontJson(droidSerifBold),
} as const

const TEXT_FONT_MAP = Object.fromEntries(TEXT_FONTS.map((font) => [font.id, font])) as Record<TextFontId, TextFontDefinition>

const GLYPHS: Record<string, GlyphDefinition> = {
  A: { advance: 1, strokes: [[[0, 1], [0.5, 0], [1, 1]], [[0.2, 0.58], [0.8, 0.58]]] },
  B: { advance: 1, strokes: [[[0, 0], [0, 1]], [[0, 0], [0.7, 0], [0.9, 0.18], [0.9, 0.38], [0.7, 0.5], [0, 0.5]], [[0, 0.5], [0.72, 0.5], [0.92, 0.68], [0.92, 0.9], [0.72, 1], [0, 1]]] },
  C: { advance: 1, strokes: [[[0.92, 0.14], [0.7, 0], [0.2, 0], [0, 0.2], [0, 0.8], [0.2, 1], [0.7, 1], [0.92, 0.86]]] },
  D: { advance: 1, strokes: [[[0, 0], [0, 1]], [[0, 0], [0.6, 0], [0.94, 0.28], [0.94, 0.72], [0.6, 1], [0, 1]]] },
  E: { advance: 1, strokes: [[[0.95, 0], [0, 0], [0, 1], [0.95, 1]], [[0, 0.5], [0.7, 0.5]]] },
  F: { advance: 1, strokes: [[[0, 0], [0, 1]], [[0, 0], [0.95, 0]], [[0, 0.5], [0.7, 0.5]]] },
  G: { advance: 1, strokes: [[[0.92, 0.16], [0.72, 0], [0.2, 0], [0, 0.2], [0, 0.8], [0.2, 1], [0.72, 1], [0.92, 0.82], [0.92, 0.58], [0.56, 0.58]]] },
  H: { advance: 1, strokes: [[[0, 0], [0, 1]], [[1, 0], [1, 1]], [[0, 0.5], [1, 0.5]]] },
  I: { advance: 0.72, strokes: [[[0.1, 0], [0.62, 0]], [[0.36, 0], [0.36, 1]], [[0.1, 1], [0.62, 1]]] },
  J: { advance: 1, strokes: [[[0.1, 0], [0.92, 0]], [[0.72, 0], [0.72, 0.82], [0.56, 1], [0.22, 1], [0.06, 0.82]]] },
  K: { advance: 1, strokes: [[[0, 0], [0, 1]], [[0.96, 0], [0, 0.56], [1, 1]]] },
  L: { advance: 1, strokes: [[[0, 0], [0, 1], [0.95, 1]]] },
  M: { advance: 1.2, strokes: [[[0, 1], [0, 0], [0.6, 0.58], [1.2, 0], [1.2, 1]]] },
  N: { advance: 1.08, strokes: [[[0, 1], [0, 0], [1.08, 1], [1.08, 0]]] },
  O: { advance: 1, strokes: [[[0.2, 0], [0.8, 0], [1, 0.2], [1, 0.8], [0.8, 1], [0.2, 1], [0, 0.8], [0, 0.2], [0.2, 0]]] },
  P: { advance: 1, strokes: [[[0, 1], [0, 0], [0.72, 0], [0.92, 0.18], [0.92, 0.42], [0.72, 0.58], [0, 0.58]]] },
  Q: { advance: 1, strokes: [[[0.2, 0], [0.8, 0], [1, 0.2], [1, 0.8], [0.8, 1], [0.2, 1], [0, 0.8], [0, 0.2], [0.2, 0]], [[0.56, 0.68], [1.04, 1.08]]] },
  R: { advance: 1, strokes: [[[0, 1], [0, 0], [0.72, 0], [0.92, 0.18], [0.92, 0.42], [0.72, 0.58], [0, 0.58]], [[0.42, 0.58], [1, 1]]] },
  S: { advance: 1, strokes: [[[0.92, 0.14], [0.72, 0], [0.2, 0], [0, 0.18], [0, 0.42], [0.2, 0.54], [0.72, 0.54], [0.92, 0.68], [0.92, 0.86], [0.72, 1], [0.2, 1], [0, 0.86]]] },
  T: { advance: 1, strokes: [[[0, 0], [1, 0]], [[0.5, 0], [0.5, 1]]] },
  U: { advance: 1, strokes: [[[0, 0], [0, 0.8], [0.2, 1], [0.8, 1], [1, 0.8], [1, 0]]] },
  V: { advance: 1, strokes: [[[0, 0], [0.5, 1], [1, 0]]] },
  W: { advance: 1.25, strokes: [[[0, 0], [0.24, 1], [0.62, 0.48], [1, 1], [1.25, 0]]] },
  X: { advance: 1, strokes: [[[0, 0], [1, 1]], [[1, 0], [0, 1]]] },
  Y: { advance: 1, strokes: [[[0, 0], [0.5, 0.54], [1, 0]], [[0.5, 0.54], [0.5, 1]]] },
  Z: { advance: 1, strokes: [[[0, 0], [1, 0], [0, 1], [1, 1]]] },
  '0': { advance: 1, strokes: [[[0.2, 0], [0.8, 0], [1, 0.2], [1, 0.8], [0.8, 1], [0.2, 1], [0, 0.8], [0, 0.2], [0.2, 0]], [[0.2, 0.86], [0.8, 0.14]]] },
  '1': { advance: 0.72, strokes: [[[0.36, 0], [0.36, 1]], [[0.12, 0.24], [0.36, 0], [0.58, 0]], [[0.1, 1], [0.62, 1]]] },
  '2': { advance: 1, strokes: [[[0.08, 0.2], [0.28, 0], [0.76, 0], [0.96, 0.18], [0.96, 0.38], [0.06, 1], [0.96, 1]]] },
  '3': { advance: 1, strokes: [[[0.08, 0.14], [0.28, 0], [0.76, 0], [0.96, 0.18], [0.96, 0.4], [0.74, 0.52], [0.96, 0.64], [0.96, 0.86], [0.76, 1], [0.28, 1], [0.08, 0.86]]] },
  '4': { advance: 1, strokes: [[[0.82, 0], [0.82, 1]], [[0.82, 0], [0.08, 0.62], [1, 0.62]]] },
  '5': { advance: 1, strokes: [[[0.92, 0], [0.18, 0], [0.08, 0.46], [0.72, 0.46], [0.92, 0.62], [0.92, 0.86], [0.72, 1], [0.2, 1], [0.04, 0.84]]] },
  '6': { advance: 1, strokes: [[[0.92, 0.14], [0.72, 0], [0.22, 0], [0.02, 0.22], [0.02, 0.8], [0.22, 1], [0.72, 1], [0.92, 0.82], [0.92, 0.58], [0.72, 0.42], [0.22, 0.42], [0.02, 0.58]]] },
  '7': { advance: 1, strokes: [[[0.04, 0], [0.96, 0], [0.36, 1]]] },
  '8': { advance: 1, strokes: [[[0.22, 0], [0.76, 0], [0.94, 0.16], [0.94, 0.36], [0.76, 0.5], [0.22, 0.5], [0.04, 0.36], [0.04, 0.16], [0.22, 0]], [[0.22, 0.5], [0.76, 0.5], [0.96, 0.66], [0.96, 0.86], [0.76, 1], [0.22, 1], [0.04, 0.86], [0.04, 0.66], [0.22, 0.5]]] },
  '9': { advance: 1, strokes: [[[0.92, 0.42], [0.72, 0.58], [0.22, 0.58], [0.02, 0.42], [0.02, 0.2], [0.22, 0], [0.72, 0], [0.92, 0.2], [0.92, 0.78], [0.72, 1], [0.22, 1], [0.02, 0.84]]] },
  '.': { advance: 0.42, strokes: [[[0.2, 0.9], [0.22, 1]]] },
  '-': { advance: 0.72, strokes: [[[0.08, 0.5], [0.64, 0.5]]] },
  '_': { advance: 0.9, strokes: [[[0.04, 1], [0.86, 1]]] },
  '/': { advance: 0.9, strokes: [[[0.04, 1], [0.86, 0]]] },
  ' ': { advance: 0.6, strokes: [] },
  '?': { advance: 1, strokes: [[[0.08, 0.18], [0.28, 0], [0.74, 0], [0.94, 0.18], [0.94, 0.34], [0.72, 0.5], [0.5, 0.58], [0.5, 0.74]], [[0.5, 0.92], [0.5, 1]]] },
}

function invertOperation(operation: FeatureOperation): FeatureOperation {
  if (operation === 'region' || operation === 'model' || operation === 'construction' || operation === 'line') return operation
  return operation === 'add' ? 'subtract' : 'add'
}

export function defaultTextToolConfig(units: 'mm' | 'inch'): TextToolConfig {
  return {
    text: DEFAULT_TEXT,
    style: 'skeleton',
    fontId: 'simple_stroke',
    size: units === 'inch' ? 0.4 : 10,
    operation: 'subtract',
    layout: null,
  }
}

export function getTextFontOptions(style?: TextFontStyle): TextFontDefinition[] {
  const filtered = style ? TEXT_FONTS.filter((font) => font.style === style) : TEXT_FONTS
  return [...filtered].sort((left, right) => left.label.localeCompare(right.label))
}

export function normalizeTextFontId(fontId: string | null | undefined, style: TextFontStyle): TextFontId {
  if (fontId && getTextFontOptions(style).some((font) => font.id === fontId)) {
    return fontId as TextFontId
  }

  return defaultFontIdForStyle(style)
}

export function defaultFontIdForStyle(style: TextFontStyle): TextFontId {
  if (style === 'outline') {
    return 'helvetiker_bold'
  }
  return 'simple_stroke'
}

function lineProfile(points: Point[]): SketchProfile | null {
  if (points.length < 2) {
    return null
  }
  return {
    start: clonePoint(points[0]),
    segments: points.slice(1).map((point) => ({ type: 'line' as const, to: clonePoint(point) })),
    closed: false,
  }
}

function closedProfile(points: Point[]): SketchProfile | null {
  if (points.length < 3) {
    return null
  }
  const unique = points.slice()
  if (unique.length > 1) {
    const first = unique[0]
    const last = unique[unique.length - 1]
    if (Math.abs(first.x - last.x) < 1e-9 && Math.abs(first.y - last.y) < 1e-9) {
      unique.pop()
    }
  }
  if (unique.length < 3) {
    return null
  }
  return {
    start: clonePoint(unique[0]),
    segments: [...unique.slice(1).map((point) => ({ type: 'line' as const, to: clonePoint(point) })), { type: 'line' as const, to: clonePoint(unique[0]) }],
    closed: true,
  }
}

function normalizeClosedPoints(points: Point[]): Point[] {
  if (points.length < 3) {
    return points
  }
  const normalized = points.map(clonePoint)
  const first = normalized[0]
  const last = normalized[normalized.length - 1]
  if (Math.abs(first.x - last.x) < 1e-9 && Math.abs(first.y - last.y) < 1e-9) {
    normalized.pop()
  }
  return normalized
}

function shapePointsToProfile(points: Point[]): SketchProfile | null {
  const normalized = normalizeClosedPoints(points)
  if (normalized.length < 3) {
    return null
  }
  return closedProfile(normalized)
}

function flipProfileY(profile: SketchProfile, maxY: number): SketchProfile {
  return transformProfile(profile, (point) => ({ x: point.x, y: maxY - point.y }))
}

function fontDefinitionFor(fontId: TextFontId, style: TextFontStyle): TextFontDefinition {
  const font = TEXT_FONT_MAP[fontId]
  if (font && font.style === style) {
    return font
  }
  return TEXT_FONT_MAP[defaultFontIdForStyle(style)]
}

function applyFontVariantToProfile(profile: SketchProfile, font: TextFontDefinition): SketchProfile {
  if (!font.slant && !font.widthScale) {
    return profile
  }
  const widthScale = font.widthScale ?? 1
  const slant = font.slant ?? 0
  return transformProfile(profile, (point) => ({
    x: point.x * widthScale - point.y * slant,
    y: point.y,
  }))
}

function outlineProfilesFromFont(text: string, size: number, fontId: TextFontId): Array<{ profile: SketchProfile; depth: number; glyphIndex: number; glyphChar: string }> {
  const fontDefinition = fontDefinitionFor(fontId, 'outline')
  const font = OUTLINE_FONTS[fontDefinition.baseId as OutlineFontBaseId] ?? OUTLINE_FONTS.helvetiker_bold
  const normalized = normalizeText(text)
  const resolution = (font.data as { resolution?: number }).resolution ?? 1000
  const scale = size / resolution
  const letterSpacing = size * LETTER_SPACING_RATIO

  // Process each character separately to track glyph indices and manual positioning
  const allRawProfiles: Array<{ profile: SketchProfile; depth: number; glyphIndex: number; glyphChar: string }> = []
  let glyphIndex = 1
  let cursorX = 0

  for (const char of normalized) {
    const glyph = font.data.glyphs[char]
    const shapes = font.generateShapes(char, size)

    for (const shape of shapes) {
      const extracted = shape.extractPoints(20)
      const outerProfile = shapePointsToProfile(extracted.shape)
      if (outerProfile) {
        allRawProfiles.push({ profile: translateProfile(outerProfile, cursorX, 0), depth: 0, glyphIndex, glyphChar: char })
      }
      for (const hole of extracted.holes) {
        const holeProfile = shapePointsToProfile(hole)
        if (holeProfile) {
          allRawProfiles.push({ profile: translateProfile(holeProfile, cursorX, 0), depth: 1, glyphIndex, glyphChar: char })
        }
      }
    }

    // Advance cursor by this glyph's horizontal advance + letter spacing
    cursorX += (glyph?.ha ?? 0) * scale + letterSpacing
    glyphIndex += 1
  }

  if (allRawProfiles.length === 0) {
    return []
  }

  const sourceBounds = allRawProfiles
    .map(({ profile }) => getProfileBounds(profile))
    .reduce(
      (acc, next) => ({
        minX: Math.min(acc.minX, next.minX),
        maxX: Math.max(acc.maxX, next.maxX),
        minY: Math.min(acc.minY, next.minY),
        maxY: Math.max(acc.maxY, next.maxY),
      }),
      { minX: Infinity, maxX: -Infinity, minY: Infinity, maxY: -Infinity },
    )

  const flippedProfiles = allRawProfiles.map(({ profile, depth, glyphIndex: gIdx, glyphChar }) => ({
    profile: flipProfileY(profile, sourceBounds.maxY),
    depth,
    glyphIndex: gIdx,
    glyphChar,
  }))

  const flippedBounds = flippedProfiles
    .map(({ profile }) => getProfileBounds(profile))
    .reduce(
      (acc, next) => ({
        minX: Math.min(acc.minX, next.minX),
        maxX: Math.max(acc.maxX, next.maxX),
        minY: Math.min(acc.minY, next.minY),
        maxY: Math.max(acc.maxY, next.maxY),
      }),
      { minX: Infinity, maxX: -Infinity, minY: Infinity, maxY: -Infinity },
    )

  return flippedProfiles
    .map(({ profile, depth, glyphIndex: gIdx, glyphChar }) => ({
      profile: translateProfile(profile, -flippedBounds.minX, -flippedBounds.minY),
      depth,
      glyphIndex: gIdx,
      glyphChar,
    }))
    .map(({ profile, depth, glyphIndex: gIdx, glyphChar }) => ({
      profile: applyFontVariantToProfile(profile, fontDefinition),
      depth,
      glyphIndex: gIdx,
      glyphChar,
    }))
    .flatMap(({ profile, depth, glyphIndex: gIdx, glyphChar }) =>
      cleanOutlineContour(profileVertices(profile), size).flatMap((points) => {
        const cleanedProfile = closedProfile(points)
        return cleanedProfile
          ? [{ profile: cleanedProfile, depth, glyphIndex: gIdx, glyphChar }]
          : []
      }),
    )
}

function normalizeText(text: string): string {
  const trimmed = text
    .replace(/\r\n/g, '\n')
    .replace(/\r/g, '\n')
    .replace(/\s*\n+\s*/g, ' ')
  return trimmed.trim().length > 0 ? trimmed : DEFAULT_TEXT
}

function glyphFor(char: string): GlyphDefinition {
  const normalized = char === '\n' ? char : char.toUpperCase()
  return GLYPHS[normalized] ?? GLYPHS['?']
}

function transformGlyphStroke(
  stroke: Array<[number, number]>,
  originX: number,
  originY: number,
  size: number,
): Point[] {
  return stroke.map(([x, y]) => ({
    x: originX + x * size,
    y: originY + y * size,
  }))
}

interface PositionedGlyph {
  char: string
  index: number
  polylines: Point[][]
}

/** Dragging a text box makes a template per step, so old ones have to go. */
const TEMPLATE_CACHE_LIMIT = 256
const textShapeCache = new Map<string, TextTemplate>()

function layoutGlyphs(text: string, size: number, anchor: Point): PositionedGlyph[] {
  const normalized = normalizeText(text)
  const lines = normalized.split('\n')
  const glyphs: PositionedGlyph[] = []
  let glyphIndex = 1

  lines.forEach((line, lineIndex) => {
    let cursorX = anchor.x
    const baselineY = anchor.y + lineIndex * size * LINE_HEIGHT_RATIO

    for (const char of line) {
      const glyph = glyphFor(char)
      const polylines = glyph.strokes.map((stroke) => transformGlyphStroke(stroke, cursorX, baselineY, size))
      if (polylines.length > 0) {
        glyphs.push({ char, index: glyphIndex, polylines })
      }
      glyphIndex += 1
      cursorX += size * (glyph.advance + LETTER_SPACING_RATIO)
    }
  })

  return glyphs
}

function displayLabelForText(text: string): string {
  const normalized = normalizeText(text).replace(/\s+/g, ' ').trim()
  return normalized.length > 24 ? `${normalized.slice(0, 24)}…` : normalized
}

const unitGlyphs = new Map<string, UnitGlyph>()

/** A built-in font's letter in units of the letter height, for the block layout. */
function builtInUnitGlyph(char: string, font: TextFontDefinition): UnitGlyph {
  const cacheKey = `${font.id}|${char}`
  const cached = unitGlyphs.get(cacheKey)
  if (cached) return cached

  // Slanted about the baseline, so every line of a block leans by itself.
  const place = (points: Point[]): Point[] => points.map(({ x, y }) => ({
    x: x * (font.widthScale ?? 1) - y * (font.slant ?? 0),
    y,
  }))
  let advance: number
  let contours: UnitContour[]
  if (font.baseId === 'simple_stroke') {
    const glyph = glyphFor(char)
    advance = glyph.advance
    contours = glyph.strokes.map((stroke) => ({
      points: place(stroke.map(([x, y]) => ({ x, y: y - 1 }))),
      hole: false,
    }))
  } else {
    const outline = OUTLINE_FONTS[font.baseId]
    const resolution = (outline.data as { resolution?: number }).resolution ?? 1000
    advance = (outline.data.glyphs[char]?.ha ?? 0) / resolution
    const unit = (points: Point[], hole: boolean): UnitContour[] => (
      cleanOutlineContour(points, resolution).map((cleaned) => ({
        points: place(cleaned.map(({ x, y }) => ({ x: x / resolution, y: -y / resolution }))),
        hole,
      }))
    )
    contours = outline.generateShapes(char, resolution).flatMap((shape) => {
      const extracted = shape.extractPoints(20)
      return [...unit(extracted.shape, false), ...extracted.holes.flatMap((hole) => unit(hole, true))]
    })
  }
  const glyph = { advance: advance * (font.widthScale ?? 1), contours }
  unitGlyphs.set(cacheKey, glyph)
  return glyph
}

function blockLetters(config: TextToolConfig): BlockLetters {
  const extraSpacing = (config.letterSpacing ?? 0) / 100
  const { font } = config
  const gap = config.gaps ? (place: number) => (config.gaps![place] ?? 0) / 100 : undefined
  if (font) {
    return {
      gap,
      // Joined letters cannot be moved apart.
      ...(font.words && !config.plainLetters && !extraSpacing ? { word: (word: string) => fontWord(font, config.style, word) } : {}),
      glyph: (char) => fontGlyph(font, config.style, char),
      kerning: (left, right) => fontKerning(font, left, right),
      letterSpacing: extraSpacing,
    }
  }
  const definition = fontDefinitionFor(config.fontId, config.style)
  return {
    gap,
    glyph: (char) => builtInUnitGlyph(char, definition),
    kerning: () => 0,
    letterSpacing: LETTER_SPACING_RATIO * (definition.widthScale ?? 1) + extraSpacing,
  }
}

/** Runs with their own font, letter spacing, several lines or a box. */
function buildBlockTemplate(config: TextToolConfig): TextTemplate {
  const box = config.box && config.boxSize ? { ...config.box, ...config.boxSize } : null
  const multiline = !!config.lines || !!config.box
  const block = layoutTextBlock({
    text: normalizeTextString(config.text, multiline) || DEFAULT_TEXT,
    size: config.size,
    lines: config.lines ?? DEFAULT_TEXT_LINES,
    box,
  }, blockLetters(config))

  const baseLabel = displayLabelForText(config.text)
  const toShapes = (contours: Array<UnitContour & { glyphIndex: number; glyphChar: string; glyphAngle?: number }>) => {
    const counts = new Map<number, number>()
    return contours.flatMap(({ points, hole, glyphIndex, glyphChar, glyphAngle }): GeneratedTextShape[] => {
      const profile = config.style === 'skeleton' ? lineProfile(points) : closedProfile(points)
      if (!profile) return []
      const count = counts.get(glyphIndex) ?? 0
      counts.set(glyphIndex, count + 1)
      return [{
        name: `${baseLabel} ${glyphChar}${count > 0 ? String.fromCharCode(97 + (count - 1) % 26) : ''}`,
        profile,
        operation: hole ? invertOperation(config.operation) : config.operation,
        glyphIndex,
        glyphChar,
        ...(glyphAngle === undefined ? {} : { glyphAngle }),
      }]
    })
  }

  const letterSize = block?.size ?? config.size
  const separate = toShapes(block?.contours ?? [])
  const straightBounds = templateBounds(separate, letterSize)
  const bent = box ? null : bendToLayout(separate, straightBounds, config.layout)
  let shapes = bent?.shapes ?? separate
  if (config.style === 'outline') {
    const angles = new Map(shapes.map((shape) => [shape.glyphIndex, shape.glyphAngle]))
    shapes = toShapes(joinOverlappingLetters(shapes.map((shape) => ({
      points: profileVertices(shape.profile),
      hole: shape.operation !== config.operation,
      glyphIndex: shape.glyphIndex ?? 0,
      glyphChar: shape.glyphChar ?? '',
    })), letterSize).map((contour) => ({ ...contour, glyphAngle: angles.get(contour.glyphIndex) })))
  }

  return {
    shapes,
    bounds: box
      ? { minX: 0, minY: 0, maxX: box.width, maxY: box.height, width: box.width, height: box.height }
      : bent ? templateBounds(shapes, letterSize) : straightBounds,
    layoutMeasure: bent
      ? { scale: bent.scale, runLength: bent.runLength, span: bent.span, overflows: bent.overflows }
      : null,
    letterSize,
  }
}

/** The text of a box as lines of a fixed size, the way the box draws it. Null when it is not in a box. */
export function unboxedText(text: TextFeatureData, operation: FeatureOperation, boxSize: { width: number; height: number }): TextFeatureData | null {
  if (!text.box) return null
  const lines = text.lines ?? DEFAULT_TEXT_LINES
  const fixed = linesFromBox({
    text: normalizeTextString(text.text, true) || DEFAULT_TEXT, size: text.size, lines, box: { ...text.box, ...boxSize },
  }, blockLetters(textRunConfig(text, operation)))
  if (!fixed) return null
  const { box, gaps, ...rest } = text
  void box
  return { ...rest, ...fixed, lines, ...(gaps && [...fixed.text].length === [...text.text].length ? { gaps } : {}) }
}

function buildTextTemplate(config: TextToolConfig): TextTemplate {
  if (usesTextBlock(config)) return buildBlockTemplate(config)
  const glyphs = layoutGlyphs(config.text, config.size, { x: 0, y: 0 })
  const baseLabel = displayLabelForText(config.text)
  const fontDefinition = fontDefinitionFor(config.fontId, config.style)

  const shapes: GeneratedTextShape[] =
    config.style === 'skeleton'
      ? glyphs.flatMap((glyph) =>
      glyph.polylines
        .map((polyline, strokeIndex): GeneratedTextShape | null => {
          const profile = lineProfile(polyline)
          if (!profile) {
            return null
          }
          return {
            name: `${baseLabel} ${glyph.char}${glyph.polylines.length > 1 ? String.fromCharCode(97 + strokeIndex) : ''}`,
            profile: applyFontVariantToProfile(profile, fontDefinition),
            operation: config.operation,
            glyphIndex: glyph.index,
            glyphChar: glyph.char,
          }
        })
        .filter((shape): shape is GeneratedTextShape => shape !== null)
    )
      : (() => {
          const outlineProfiles = outlineProfilesFromFont(config.text, config.size, config.fontId)
          const glyphContourCounts = new Map<number, number>()
          return outlineProfiles.map(({ profile, depth, glyphIndex, glyphChar }): GeneratedTextShape => {
            const count = glyphContourCounts.get(glyphIndex) ?? 0
            glyphContourCounts.set(glyphIndex, count + 1)
            const suffix = count > 0 ? String.fromCharCode(97 + (count - 1) % 26) : ''
            return {
              name: `${baseLabel} ${glyphChar}${suffix}`,
              profile,
              operation: depth % 2 === 0 ? config.operation : invertOperation(config.operation),
              glyphIndex,
              glyphChar,
            }
          })
        })()

  const straightBounds = templateBounds(shapes, config.size)
  const bent = bendToLayout(shapes, straightBounds, config.layout)

  return {
    shapes: (bent?.shapes ?? shapes).map((shape) => ({ ...shape, profile: cloneProfile(shape.profile) })),
    bounds: bent ? templateBounds(bent.shapes, config.size) : straightBounds,
    layoutMeasure: bent
      ? { scale: bent.scale, runLength: bent.runLength, span: bent.span, overflows: bent.overflows }
      : null,
    letterSize: config.size,
  }
}

function templateBounds(shapes: GeneratedTextShape[], size: number): TextTemplateBounds {
  const bounds = shapes.length > 0
    ? shapes
      .map((shape) => getProfileBounds(shape.profile))
      .reduce((acc, next) => ({
        minX: Math.min(acc.minX, next.minX),
        maxX: Math.max(acc.maxX, next.maxX),
        minY: Math.min(acc.minY, next.minY),
        maxY: Math.max(acc.maxY, next.maxY),
      }))
    : { minX: 0, maxX: size, minY: 0, maxY: size }

  return {
    ...bounds,
    width: Math.max(bounds.maxX - bounds.minX, size * 0.1),
    height: Math.max(bounds.maxY - bounds.minY, size * 0.1),
  }
}

/**
 * Bend a straight run onto the configured baseline. Returns null for the
 * straight case and for a layout that cannot produce a usable curve (zero
 * radius, an empty guide, crossed offsets) — the caller then keeps the straight
 * run rather than emitting NaN geometry.
 */
function bendToLayout(
  shapes: GeneratedTextShape[],
  bounds: TextTemplateBounds,
  layout: TextLayout | null | undefined,
): (BendResult<GeneratedTextShape> & { span: number }) | null {
  if (!layout) return null

  const baseline = layout.kind === 'arc'
    ? arcBaseline(layout.center, layout.radius, layout.angleDegrees, layout.sweepDegrees, layout.direction)
    : pathBaseline(layout.path, layout.startOffset, layout.endOffset, layout.anchor, layout.reversed)
  if (!baseline) return null

  // The run always sits on the outside of the curve. Which edge that is flips
  // with the direction of travel, so `cw` lands the run's bottom on the arc
  // (text over the top of a circle) and `ccw` lands its top (text under the
  // bottom, hanging below the curve rather than sitting inside the ring).
  const attach = (layout.kind === 'arc' ? layout.direction === 'ccw' : layout.reversed)
    ? 'top'
    : 'bottom'

  const bent = bendShapesToBaseline(shapes, bounds, baseline, layout.anchor, layout.fit, layout.orientation, attach)
  return { ...bent, span: baseline.span }
}

function templateCacheKey(config: TextToolConfig): string {
  return [
    config.style,
    config.fontId,
    config.operation,
    config.size,
    config.box ? '' : layoutCacheKey(config.layout),
    textBlockKey(config),
    config.box && config.boxSize ? `${config.boxSize.width}x${config.boxSize.height}` : '',
    config.lines || config.box ? config.text : normalizeText(config.text),
  ].join('|')
}

/** The run without stencil bridges, which {@link stencilTemplateShapes} adds afterwards. */
function getTextTemplate(config: TextToolConfig): TextTemplate {
  const cacheKey = templateCacheKey(config)
  const cached = textShapeCache.get(cacheKey)
  if (cached) {
    return {
      shapes: cached.shapes.map((shape) => ({ ...shape, profile: cloneProfile(shape.profile) })),
      bounds: { ...cached.bounds },
      layoutMeasure: cached.layoutMeasure ? { ...cached.layoutMeasure } : null,
      letterSize: cached.letterSize,
    }
  }

  const template = buildTextTemplate(config)
  if (textShapeCache.size >= TEMPLATE_CACHE_LIMIT) {
    textShapeCache.delete(textShapeCache.keys().next().value!)
  }
  textShapeCache.set(cacheKey, template)
  return {
    shapes: template.shapes.map((shape) => ({ ...shape, profile: cloneProfile(shape.profile) })),
    bounds: { ...template.bounds },
    layoutMeasure: template.layoutMeasure ? { ...template.layoutMeasure } : null,
    letterSize: template.letterSize,
  }
}

/**
 * A layout has to take part in the cache key, or two runs that differ only in
 * their curve would collide and render each other's geometry. A baked path is
 * summarised by its measurable shape rather than every control point, which is
 * enough to separate distinct guides without building a huge key.
 */
/**
 * Cache key for a laid-out template.
 *
 * Every value the bend actually reads has to appear here. The arc's `center`
 * was missing, and because a template is built in the layout's own space rather
 * than normalised to the origin, two arcs differing only in centre collided:
 * the second run silently reused the first one's geometry and then got shifted
 * again by its frame, so applying an arc landed the text somewhere else
 * entirely. The path's geometry is fingerprinted point by point for the same
 * reason — a length-and-count summary let two different guides collide.
 */
function layoutCacheKey(layout: TextLayout | null | undefined): string {
  if (!layout) return 'straight'
  const shared = `${layout.anchor}|${layout.fit}|${layout.orientation}`
  if (layout.kind === 'arc') {
    return [
      'arc',
      layout.center.x,
      layout.center.y,
      layout.radius,
      layout.angleDegrees,
      layout.sweepDegrees,
      layout.direction,
      shared,
    ].join('|')
  }
  const { start, segments, closed } = layout.path
  return [
    'path',
    layout.startOffset,
    layout.endOffset,
    layout.reversed,
    shared,
    closed,
    start.x,
    start.y,
    ...segments.flatMap((segment) => (
      segment.type === 'line'
        ? ['l', segment.to.x, segment.to.y]
        : segment.type === 'bezier'
          ? ['b', segment.to.x, segment.to.y, segment.control1.x, segment.control1.y, segment.control2.x, segment.control2.y]
          : ['a', segment.to.x, segment.to.y, segment.center.x, segment.center.y, segment.clockwise]
    )),
  ].join('|')
}

/**
 * Width of the run laid out straight, before any baseline bends it. The
 * workflow panel needs it to propose a radius and a sweep that make the first
 * preview look like an arc rather than a hairline or a full ring.
 */
export function straightTextRunWidth(config: TextToolConfig): number {
  return getTextTemplate({ ...config, layout: null }).bounds.width
}

/** What the configured layout did to the run — for the workflow panel to report. */
export function measureTextLayout(config: TextToolConfig): TextLayoutMeasure | null {
  return getTextTemplate(config).layoutMeasure
}

export function getTextFrameProfile(config: TextToolConfig, anchor: Point): SketchProfile {
  const template = getTextTemplate(config)
  return rectProfile(anchor.x + template.bounds.minX, anchor.y + template.bounds.minY, template.bounds.width, template.bounds.height)
}

/**
 * Re-fit a text frame after the run's own metrics changed.
 *
 * The frame is the only thing setting a run's proportions — `resolveTextFeatureShapes`
 * maps the template's bbox onto it — so a frame left over from the previous string
 * squeezes or smears the new glyphs (#722). Height is the invariant, because a text
 * size *is* a height: the frame keeps its height and its width is solved from the
 * new template's natural aspect.
 *
 * A frame someone deliberately stretched has to keep that stretch, so the factor is
 * the ratio of the two *natural* aspects and nothing else. That leaves the frame's
 * own aspect-to-natural ratio untouched: an untouched frame lands exactly on
 * natural, and one stretched 1.3x wide stays 1.3x wide across the edit.
 *
 * The resize runs in the frame's own basis — the same `profileVertices()` corners
 * `resolveTextFeatureShapes` maps the template through — anchored at the local
 * origin, so the run grows to the right the way typing does and a linked instance's
 * placement and rotation are untouched.
 *
 * Both configs are measured straight, since a stored frame is always the straight
 * run's: a curved instance derives its frame from the bent template in
 * `resolveFeatureRow` rather than reading this one.
 */
export function refitTextFrameProfile(
  profile: SketchProfile,
  before: TextToolConfig,
  after: TextToolConfig,
): SketchProfile {
  // A box keeps its frame: the letters are what changes size.
  if (after.box) {
    return profile
  }

  const vertices = profileVertices(profile)
  if (vertices.length < 4) {
    return profile
  }
  const origin = vertices[0]
  const xAxis = { x: vertices[1].x - origin.x, y: vertices[1].y - origin.y }
  const yAxis = { x: vertices[3].x - origin.x, y: vertices[3].y - origin.y }
  const det = xAxis.x * yAxis.y - xAxis.y * yAxis.x
  if (Math.abs(det) < 1e-12) {
    return profile
  }

  const previous = getTextTemplate({ ...before, layout: null }).bounds
  const next = getTextTemplate({ ...after, layout: null }).bounds
  let scaleU = (next.width * previous.height) / (next.height * previous.width)
  let scaleV = 1
  if (before.box) {
    // Leaving a box: the letters go back to their own height.
    scaleU = next.width / Math.hypot(xAxis.x, xAxis.y)
    scaleV = next.height / Math.hypot(yAxis.x, yAxis.y)
  } else if (before.lines || after.lines) {
    // More lines need a taller frame, or the letters would shrink to make room.
    scaleU = next.width / previous.width
    scaleV = next.height / previous.height
  }
  if (!Number.isFinite(scaleU) || !Number.isFinite(scaleV)
    || (Math.abs(scaleU - 1) < 1e-9 && Math.abs(scaleV - 1) < 1e-9)) {
    return profile
  }

  // Scale in the frame's own basis, so a corner at `origin + u * xAxis + v * yAxis`
  // lands at `origin + u * scaleU * xAxis + v * scaleV * yAxis`.
  return transformProfile(profile, (point) => {
    const u = ((point.x - origin.x) * yAxis.y - (point.y - origin.y) * yAxis.x) / det
    const v = ((point.y - origin.y) * xAxis.x - (point.x - origin.x) * xAxis.y) / det
    return {
      x: point.x + xAxis.x * u * (scaleU - 1) + yAxis.x * v * (scaleV - 1),
      y: point.y + xAxis.y * u * (scaleU - 1) + yAxis.y * v * (scaleV - 1),
    }
  })
}

/** Whether the stencil settings apply: only letters that are cut out lose their middles. */
export function stencilApplies(config: Pick<TextToolConfig, 'style' | 'operation'>): boolean {
  return config.style === 'outline' && config.operation === 'subtract'
}

export function defaultStencilBridgeWidth(letterHeight: number): number {
  return Number((letterHeight * STENCIL_BRIDGE_RATIO).toPrecision(2))
}

/** Width and height of a text frame, along its own edges. */
function frameSize(vertices: Point[]): { width: number; height: number } {
  return {
    width: Math.hypot(vertices[1].x - vertices[0].x, vertices[1].y - vertices[0].y),
    height: Math.hypot(vertices[3].x - vertices[0].x, vertices[3].y - vertices[0].y),
  }
}

/** The measurements of a placed run's frame, or null when it is not a rectangle. */
export function textFrameSize(feature: SketchFeature): { width: number; height: number } | null {
  return textFrameSizeOf(feature.sketch.profile)
}

export function textFrameSizeOf(profile: SketchProfile): { width: number; height: number } | null {
  const vertices = profileVertices(profile)
  return vertices.length < 4 ? null : frameSize(vertices)
}

/** Height the letters are actually drawn at: a resized frame scales them away from the stored size. */
export function textLetterHeight(feature: SketchFeature): number {
  const vertices = profileVertices(feature.sketch.profile)
  if (!feature.text || vertices.length < 4) return feature.text?.size ?? 0
  const config = { ...textRunConfig(feature.text, feature.operation, feature.textLayout), boxSize: frameSize(vertices) }
  const { bounds: { height }, letterSize } = getTextTemplate(config)
  return (letterSize * Math.hypot(vertices[3].x - vertices[0].x, vertices[3].y - vertices[0].y)) / height
}

/** Stored stencil settings, or undefined when they are missing or unusable. */
export function normalizeTextStencil(value: unknown): TextStencilSettings | undefined {
  if (typeof value !== 'object' || value === null) return undefined
  const { bridgeWidth, bridgesPerCounter } = value as Partial<Record<keyof TextStencilSettings, unknown>>
  if (typeof bridgeWidth !== 'number' || !Number.isFinite(bridgeWidth) || bridgeWidth <= 0) return undefined
  return { bridgeWidth, bridgesPerCounter: bridgesPerCounter === 1 ? 1 : 2 }
}

/** The linear part of the map from template space to where the shapes are drawn. */
interface TemplateAxes { x: Point; y: Point }

const UNIT_AXES: TemplateAxes = { x: { x: 1, y: 0 }, y: { x: 0, y: 1 } }
const STENCIL_CACHE_LIMIT = 64
const stencilShapeCache = new Map<string, GeneratedTextShape[]>()

/**
 * The template's shapes with stencil bridges applied, or as they are when the
 * option is off.
 *
 * Runs after the bend and outside the template, so bounds, and with them the
 * text's frame, never depend on the bridges. `axes` is how the template will be
 * mapped afterwards: a stretched or scaled run needs a different template-space
 * width for the bridge to measure what was asked for.
 */
function stencilTemplateShapes(template: TextTemplate, config: TextToolConfig, axes: TemplateAxes): GeneratedTextShape[] {
  const stencil = config.stencil
  if (!stencil || !stencilApplies(config)) return template.shapes
  const determinant = Math.abs(axes.x.x * axes.y.y - axes.x.y * axes.y.x)
  if (!(determinant > 1e-12)) return template.shapes

  // Only the lengths and angle of the axes matter, so moving or rotating a run reuses its entry.
  const cacheKey = [
    templateCacheKey(config),
    stencil.bridgeWidth,
    stencil.bridgesPerCounter,
    ...[
      axes.x.x ** 2 + axes.x.y ** 2,
      axes.x.x * axes.y.x + axes.x.y * axes.y.y,
      axes.y.x ** 2 + axes.y.y ** 2,
    ].map((value) => (Math.abs(value) < 1e-12 ? '0' : value.toPrecision(9))),
  ].join('|')
  const cached = stencilShapeCache.get(cacheKey)
  if (cached) return cached

  const glyphs = new Map<number, GeneratedTextShape[]>()
  for (const shape of template.shapes) {
    const key = shape.glyphIndex ?? 0
    const group = glyphs.get(key)
    if (group) group.push(shape)
    else glyphs.set(key, [shape])
  }

  const shapes = [...glyphs.values()].flatMap((group) => {
    // Outline glyphs list each outer contour followed by its own holes.
    const parts: StencilPart[] = []
    for (const shape of group) {
      const points = profileVertices(shape.profile)
      if (shape.operation === config.operation) parts.push({ outer: points, holes: [] })
      else parts[parts.length - 1]?.holes.push(points)
    }
    const angle = group[0].glyphAngle ?? 0
    // Two lines along `upright` a distance w apart end up w * det / |mapped upright| apart.
    const upright = {
      x: -Math.sin(angle) * axes.x.x + Math.cos(angle) * axes.y.x,
      y: -Math.sin(angle) * axes.x.y + Math.cos(angle) * axes.y.y,
    }
    const contours = stencilBridgedContours(parts, {
      width: (stencil.bridgeWidth * Math.hypot(upright.x, upright.y)) / determinant,
      bridgesPerCounter: stencil.bridgesPerCounter,
      angle,
    })
    if (!contours) return group
    return contours.flatMap((points, index): GeneratedTextShape[] => {
      const profile = closedProfile(points)
      if (!profile) return []
      const suffix = index > 0 ? String.fromCharCode(97 + (index - 1) % 26) : ''
      return [{ ...group[0], name: `${group[0].name}${suffix}`, profile }]
    })
  })

  if (stencilShapeCache.size >= STENCIL_CACHE_LIMIT) {
    stencilShapeCache.delete(stencilShapeCache.keys().next().value!)
  }
  stencilShapeCache.set(cacheKey, shapes)
  return shapes
}

export function generateTextShapes(config: TextToolConfig, anchor: Point): GeneratedTextShape[] {
  const template = getTextTemplate(config)
  return stencilTemplateShapes(template, config, UNIT_AXES).map((shape) => ({
    ...shape,
    profile: translateProfile(shape.profile, anchor.x, anchor.y),
  }))
}

export function isTextFeature(feature: SketchFeature): boolean {
  return feature.kind === 'text' && !!feature.text
}

export function resolveTextFeatureShapes(feature: SketchFeature): GeneratedTextShape[] {
  if (!feature.text) {
    return []
  }

  const frameVertices = profileVertices(feature.sketch.profile)
  if (frameVertices.length < 4) {
    return []
  }

  const config = {
    ...textRunConfig(feature.text, feature.operation, feature.textLayout),
    boxSize: feature.text.box ? frameSize(frameVertices) : null,
  }
  const template = getTextTemplate(config)
  const origin = frameVertices[0]
  const xAxis = {
    x: frameVertices[1].x - frameVertices[0].x,
    y: frameVertices[1].y - frameVertices[0].y,
  }
  const yAxis = {
    x: frameVertices[3].x - frameVertices[0].x,
    y: frameVertices[3].y - frameVertices[0].y,
  }

  const mapPoint = (point: Point): Point => {
    const u = (point.x - template.bounds.minX) / template.bounds.width
    const v = (point.y - template.bounds.minY) / template.bounds.height
    return {
      x: origin.x + xAxis.x * u + yAxis.x * v,
      y: origin.y + xAxis.y * u + yAxis.y * v,
    }
  }

  const shapes = stencilTemplateShapes(template, config, {
    x: { x: xAxis.x / template.bounds.width, y: xAxis.y / template.bounds.width },
    y: { x: yAxis.x / template.bounds.height, y: yAxis.y / template.bounds.height },
  })
  const drawn = shapes.map((shape) => ({ ...shape, profile: transformProfile(shape.profile, mapPoint) }))
  return feature.text.reshape?.length ? reshapedShapes(drawn, config, feature.text.reshape, frameVertices) : drawn
}

const RESHAPE_CACHE_LIMIT = 32
const reshapedCache = new Map<string, GeneratedTextShape[]>()

/** Bending every letter takes a while and the drawing asks for it on every frame, so the last few are kept. */
function reshapedShapes(drawn: GeneratedTextShape[], config: TextToolConfig, reshapes: readonly TextReshape[], frame: Point[]): GeneratedTextShape[] {
  const { stencil } = config
  const key = JSON.stringify([templateCacheKey(config), stencil ?? null, frame, reshapes])
  let shapes = reshapedCache.get(key)
  if (!shapes) {
    const profiles = applyTextReshapes(drawn.map((shape) => shape.profile), reshapes, frame)
    shapes = drawn.map((shape, index) => ({ ...shape, profile: profiles[index] }))
    if (reshapedCache.size >= RESHAPE_CACHE_LIMIT) reshapedCache.delete(reshapedCache.keys().next().value!)
    reshapedCache.set(key, shapes)
  }
  return shapes.map((shape) => ({ ...shape, profile: cloneProfile(shape.profile) }))
}

export function getFeatureGeometryProfiles(feature: SketchFeature): SketchProfile[] {
  if (isTextFeature(feature)) {
    return resolveTextFeatureShapes(feature).map((shape) => shape.profile)
  }
  if (isCannedFeature(feature)) {
    const profiles = resolveCannedShapeProfiles(feature)
    // An unregistered kind (a file from a later build) keeps its stored frame
    // visible instead of vanishing; the parameters still round-trip untouched.
    return profiles.length > 0 ? profiles : [feature.sketch.profile]
  }
  return [feature.sketch.profile]
}

/**
 * A feature's generated pieces, each with its resolved operation. Plain
 * features are one shape; Text and canned shapes resolve into several, and
 * their holes carry the inverse of the feature's operation (issue #861/#1112).
 */
export interface FeatureGeometryShape {
  profile: SketchProfile
  operation: SketchFeature['operation']
  name?: string
}

export function resolveFeatureGeometryShapes(feature: SketchFeature): FeatureGeometryShape[] {
  if (isTextFeature(feature)) {
    return resolveTextFeatureShapes(feature).map((shape) => ({
      profile: shape.profile,
      operation: shape.operation,
      name: shape.name,
    }))
  }
  if (isCannedFeature(feature)) {
    return resolveCannedShapeShapes(feature).map((shape) => ({
      profile: shape.profile,
      operation: shape.operation,
      name: shape.name,
    }))
  }
  return [{ profile: feature.sketch.profile, operation: feature.operation }]
}

/**
 * Whether any shape this feature resolves into has `operation`. A plain feature
 * is its own single shape; a text feature resolves into glyph outlines carrying
 * its operation and counters carrying the inverse — so an add text's counters
 * are subtracts an inside route or pocket can target (issue #861). Canned
 * shapes follow the same nesting rule (issue #1112).
 */
export function featureHasShapeWithOperation(feature: SketchFeature, operation: SketchFeature['operation']): boolean {
  if (isTextFeature(feature)) {
    return resolveTextFeatureShapes(feature).some((shape) => shape.operation === operation)
  }
  if (isCannedFeature(feature)) {
    return resolveCannedShapeShapes(feature).some((shape) => shape.operation === operation)
  }
  return feature.operation === operation
}

export function featureHasClosedGeometry(feature: SketchFeature): boolean {
  return getFeatureGeometryProfiles(feature).every((profile) => profile.closed)
}

export function getFeatureGeometryBounds(feature: SketchFeature) {
  const profiles = getFeatureGeometryProfiles(feature)
  if (profiles.length === 0) {
    return getProfileBounds(feature.sketch.profile)
  }
  return profiles
    .map((profile) => getProfileBounds(profile))
    .reduce(
      (acc, next) => ({
        minX: Math.min(acc.minX, next.minX),
        maxX: Math.max(acc.maxX, next.maxX),
        minY: Math.min(acc.minY, next.minY),
        maxY: Math.max(acc.maxY, next.maxY),
      }),
      { minX: Infinity, maxX: -Infinity, minY: Infinity, maxY: -Infinity },
    )
}

export function expandFeatureGeometry(feature: SketchFeature, includeSynthetic = true): SketchFeature[] {
  if (isTextFeature(feature)) {
    return resolveTextFeatureShapes(feature).map((shape, index) => ({
      ...feature,
      id: `${feature.id}:text:${index}`,
      name: feature.name,
      kind: 'composite',
      text: null,
      sketch: {
        ...feature.sketch,
        profile: shape.profile,
      },
      operation: shape.operation,
    }))
  }

  if (isCannedFeature(feature)) {
    return resolveCannedShapeShapes(feature).map((shape, index) => ({
      ...feature,
      id: `${feature.id}:canned:${index}`,
      name: feature.name,
      kind: 'composite',
      canned: null,
      sketch: {
        ...feature.sketch,
        profile: shape.profile,
      },
      operation: shape.operation,
    }))
  }

  // Model features (imported STL meshes) are treated as 'add' obstacles for
  // 2.5D toolpath operations. We return a synthetic 'add' feature that uses
  // the model's 2D silhouette profile so pockets and other operations see it
  // as a solid obstacle they must machine around.
  if (includeSynthetic && feature.operation === 'model') {
    const syntheticAdd: SketchFeature = {
      ...feature,
      operation: 'add',
      stl: null,
    }
    return [feature, syntheticAdd]
  }

  return [feature]
}
