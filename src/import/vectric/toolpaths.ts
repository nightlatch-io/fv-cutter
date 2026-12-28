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
 * Reader for Vectric `Toolpaths/ToolpathData`.
 *
 * Only what the user typed is read: each toolpath's named dialog settings, its
 * tool and the vectors it was applied to. The calculated moves are not, because
 * FV cutter calculates its own.
 *
 * The stream mixes these records with large move blocks whose layout differs per
 * toolpath class, so the reader does not walk the objects in order. It finds the
 * length-prefixed strings and accepts a record only when every neighbouring field
 * has the expected shape. See `vectric-crv3d-format.md` section 6.
 */

export type VectricSetting = number | boolean | string

export type VectricToolShape = 'flat_endmill' | 'ball_endmill' | 'tapered_ball_endmill' | 'v_bit' | 'drill'

export interface VectricToolRecord {
  /** Archive class such as `mcEndMillTool`; null when the file never names this tool type. */
  className: string | null
  /** Null for shapes FV cutter has no confirmed equivalent for. */
  shape: VectricToolShape | null
  name: string
  number: number
  inMm: boolean
  /** Lengths are in the tool's own units. */
  diameter: number
  stepdown: number
  stepover: number
  /** In the tool's own units per minute. Null when the rate unit is not recognised. */
  feed: number | null
  plungeFeed: number | null
  rpm: number
  /** Included angle in degrees, V-bits only. */
  vBitAngle: number | null
  /** Spring-loaded engraving bits only, from the tool's name, in the tool's own units. */
  lineWidth?: number
  /** Tapered ball noses only. The archive has no tip size, so it comes from the tool's name. */
  taper?: TaperedTip
}

export interface TaperedTip {
  tipRadius: number
  /** From vertical, in degrees. */
  angle: number
  /** Height of the tip and the cone together. */
  length: number
}

export interface VectricToolpath {
  name: string
  /** `ToolpathType` as Vectric wrote it, such as `VCarveToolpath` or `Profile Outside`. */
  type: string
  settings: ReadonlyMap<string, VectricSetting>
  tool: VectricToolRecord | null
  /** Tools of the calculated sub-passes that differ from the main tool. */
  extraTools: VectricToolRecord[]
  /** GUIDs of the vectors (or groups of vectors) the toolpath was applied to. */
  entityGuids: string[]
}

interface ArchiveString { start: number; end: number; value: string }
interface SettingsRun { start: number; end: number; settings: Map<string, VectricSetting> }
interface LocatedTool { start: number; end: number; typeId: number; coneHeight: number; tool: VectricToolRecord }

/** `<u16 class tag><u32 version>`, or the 6-byte big tag used past 32767 archive objects. */
const PARAMETER_GAPS = [6, 10]
const MAX_ENTITIES = 1_000_000
const utf16 = new TextDecoder('utf-16le')
const latin1 = new TextDecoder('latin1')

function readString(bytes: Uint8Array, view: DataView, start: number): ArchiveString | null {
  if (start + 4 > bytes.length || bytes[start] !== 0xff || bytes[start + 1] !== 0xfe || bytes[start + 2] !== 0xff) return null
  let length = bytes[start + 3]
  let cursor = start + 4
  if (length === 0xff) {
    if (cursor + 2 > bytes.length) return null
    length = view.getUint16(cursor, true)
    cursor += 2
    if (length === 0xffff) return null
  }
  const end = cursor + length * 2
  if (end > bytes.length) return null
  return { start, end, value: utf16.decode(bytes.subarray(cursor, end)) }
}

function findStrings(bytes: Uint8Array, view: DataView): ArchiveString[] {
  const found: ArchiveString[] = []
  let at = bytes.indexOf(0xff)
  while (at >= 0) {
    const entry = bytes[at + 1] === 0xfe ? readString(bytes, view, at) : null
    if (entry) found.push(entry)
    at = bytes.indexOf(0xff, entry ? Math.max(entry.end, at + 1) : at + 1)
  }
  return found
}

/** Reads `<u32 type><value>` after a parameter name. */
function readSettingValue(
  bytes: Uint8Array,
  view: DataView,
  at: number,
): { value: VectricSetting | null; end: number } | null {
  if (at + 4 > bytes.length) return null
  const type = view.getUint32(at, true)
  const from = at + 4
  if (type === 0 && from + 8 <= bytes.length) return { value: view.getFloat64(from, true), end: from + 8 }
  if (type === 1 && from + 4 <= bytes.length) return { value: view.getInt32(from, true), end: from + 4 }
  if (type === 2 && from < bytes.length && bytes[from] <= 1) return { value: bytes[from] === 1, end: from + 1 }
  if (type === 3) {
    const text = readString(bytes, view, from)
    return text && { value: text.value, end: text.end }
  }
  // A 16-byte GUID; no setting stored this way is used.
  if (type === 4 && from + 16 <= bytes.length) return { value: null, end: from + 16 }
  return null
}

function findSettingsRuns(bytes: Uint8Array, view: DataView, strings: ArchiveString[]): SettingsRun[] {
  const runs: SettingsRun[] = []
  let run: SettingsRun | null = null
  for (const entry of strings) {
    if (run && entry.start < run.end) continue // the text value of the previous setting
    const setting = /^\w+$/.test(entry.value) ? readSettingValue(bytes, view, entry.end) : null
    if (!setting) continue
    if (!run || !PARAMETER_GAPS.includes(entry.start - run.end)) {
      run = { start: entry.start, end: setting.end, settings: new Map() }
      runs.push(run)
    }
    run.end = setting.end
    if (setting.value !== null) run.settings.set(entry.value, setting.value)
  }
  return runs
}

/** A diamond point on a spring, used by quick engrave. */
export const DRAG_TOOL_CLASS = 'mcDiamondDragTool'

/** Width of the marked line as the tool's name gives it, such as `0.002" Line Width`, in the tool's units. */
export function namedLineWidth(name: string, inMm: boolean): number | null {
  const found = /(\d*\.?\d+)\s*(mm|")?\s*line width/i.exec(name)
  if (!found) return null
  const unitIsMm = found[2] ? found[2].toLowerCase() === 'mm' : inMm
  return Number(found[1]) * (unitIsMm === inMm ? 1 : inMm ? 25.4 : 1 / 25.4)
}

function shapeForClass(className: string | null): VectricToolShape | null {
  if (className === 'mcEndMillTool') return 'flat_endmill'
  if (className === 'mcVBitTool' || className === DRAG_TOOL_CLASS) return 'v_bit'
  if (className === 'mcBallNoseTool') return 'ball_endmill'
  if (className === 'mcDrillTool' || className === 'mcThroughDrillTool') return 'drill'
  if (className === 'mcRadiusedEngravingTool') return 'tapered_ball_endmill'
  return null
}

/** Height from the tip of a tapered ball nose to where its cone reaches the shank. */
function taperHeight(radius: number, tipRadius: number, degrees: number): number {
  const angle = (degrees * Math.PI) / 180
  return tipRadius * (1 - Math.sin(angle)) + (radius - tipRadius * Math.cos(angle)) / Math.tan(angle)
}

/** Names give the tip as a radius or a diameter, and angles are rounded. */
const MAX_ANGLE_MISMATCH = 4

/**
 * The archive stores the shank radius and the cone height. With the tip size
 * from the name they fix the angle, and an angle in the name decides whether
 * that size is a radius or a diameter. Null when they do not fit together.
 */
export function taperedTip(name: string, radius: number, coneHeight: number): TaperedTip | null {
  const size = '(\\d+\\/\\d+|\\d*\\.?\\d+)'
  const text = new RegExp(`tip\\s*${size}`, 'i').exec(name)?.[1] ?? /(\d+\/\d+)\s*"/.exec(name)?.[1]
  if (!text || !(coneHeight > 0)) return null
  const [top, bottom = '1'] = text.split('/')
  const tip = Number(top) / Number(bottom)
  const named = /(\d*\.?\d+)\s*(?:°|deg)/i.exec(name)?.[1]
  const candidates = [tip / 2, ...(named ? [tip] : [])].flatMap((tipRadius) => {
    if (!(tipRadius > 0) || tipRadius >= radius) return []
    let [low, high] = [0.05, 80]
    if (taperHeight(radius, tipRadius, low) < coneHeight || taperHeight(radius, tipRadius, high) > coneHeight) return []
    for (let i = 0; i < 60; i += 1) {
      const middle = (low + high) / 2
      if (taperHeight(radius, tipRadius, middle) > coneHeight) low = middle
      else high = middle
    }
    return [{ tipRadius, angle: low, length: coneHeight, mismatch: named ? Math.abs(low - Number(named)) : 0 }]
  }).sort((a, b) => a.mismatch - b.mismatch)
  const [best] = candidates
  if (!best || best.mismatch > MAX_ANGLE_MISMATCH) return null
  return { tipRadius: best.tipRadius, angle: best.angle, length: best.length }
}

/** Vectric's rate units, as a factor to mm per minute. */
const RATE_TO_MM_PER_MIN = [60, 1, 1000, 25.4 * 60, 25.4, 304.8]

/** Skips the class tag of a new archive object and returns the class name if this is its first use. */
function readObjectTag(bytes: Uint8Array, view: DataView, at: number): { end: number; className: string | null } | null {
  if (at + 6 > bytes.length) return null
  const tag = view.getUint16(at, true)
  if (tag === 0xffff) {
    const length = view.getUint16(at + 4, true)
    if (length === 0 || length > 64 || at + 6 + length > bytes.length) return null
    return { end: at + 6 + length, className: latin1.decode(bytes.subarray(at + 6, at + 6 + length)) }
  }
  if (tag === 0x7fff) return (view.getUint32(at + 2, true) & 0x80000000) !== 0 ? { end: at + 6, className: null } : null
  return (tag & 0x8000) !== 0 ? { end: at + 2, className: null } : null
}

function readTool(bytes: Uint8Array, view: DataView, afterName: number): LocatedTool | null {
  const tag = readObjectTag(bytes, view, afterName)
  if (!tag || tag.end + 77 > bytes.length) return null
  const at = tag.end
  const typeId = view.getUint32(at + 4, true)
  if (view.getUint32(at, true) !== 2 || typeId > 64) return null
  const radius = view.getFloat32(at + 8, true)
  const coneHeight = view.getFloat32(at + 12, true)
  const version = view.getUint32(at + 16, true)
  if (version < 1 || version > 32 || bytes[at + 20] > 1) return null
  const inMm = bytes[at + 20] === 1
  const [diameter, stepdown, stepover, feed, plunge] = [0, 1, 2, 3, 4].map((i) => view.getFloat64(at + 21 + i * 8, true))
  if (![diameter, stepdown, stepover, feed, plunge].every((value) => Number.isFinite(value) && value >= 0 && value < 1e6)) return null
  // The profile's radius repeats the diameter, possibly in the job's units.
  if (!(diameter > 0) || ![1, 25.4, 1 / 25.4].some((scale) => Math.abs((radius * 2 * scale) / diameter - 1) < 1e-3)) return null
  const rateUnit = view.getUint32(at + 61, true)
  const rpm = view.getUint32(at + 65, true)
  const number = view.getUint32(at + 69, true)
  const nameLength = view.getUint32(at + 73, true)
  if (rpm > 1e6 || nameLength > 1024 || at + 77 + nameLength > bytes.length) return null
  const toMm = RATE_TO_MM_PER_MIN[rateUnit]
  const rate = (value: number): number | null => (
    toMm === undefined ? null : (rateUnit === (inMm ? 1 : 4) ? value : value * toMm / (inMm ? 1 : 25.4))
  )
  const shape = shapeForClass(tag.className)
  return {
    start: afterName,
    end: at + 77 + nameLength,
    typeId,
    coneHeight: coneHeight * (diameter / 2 / radius),
    tool: {
      className: tag.className,
      shape,
      name: latin1.decode(bytes.subarray(at + 77, at + 77 + nameLength)).replace(/\0.*$/s, '').trim(),
      number,
      inMm,
      diameter,
      stepdown,
      stepover,
      feed: rate(feed),
      plungeFeed: rate(plunge),
      rpm,
      vBitAngle: radius > 0 && coneHeight > 0 ? (Math.atan(radius / coneHeight) * 360) / Math.PI : null,
    },
  }
}

/** A class is named only where it is first used, so later tools take it from their type number. */
function nameToolClasses(tools: LocatedTool[]): void {
  const classByType = new Map<number, string>()
  for (const { typeId, tool } of tools) {
    if (tool.className) classByType.set(typeId, tool.className)
  }
  for (const { typeId, coneHeight, tool } of tools) {
    tool.className ??= classByType.get(typeId) ?? null
    tool.shape = shapeForClass(tool.className)
    if (tool.shape === 'tapered_ball_endmill') {
      const taper = taperedTip(tool.name, tool.diameter / 2, coneHeight)
      if (taper) tool.taper = taper
      else tool.shape = null
    }
    if (tool.shape !== 'v_bit') tool.vBitAngle = null
    if (tool.className === DRAG_TOOL_CLASS) {
      const lineWidth = namedLineWidth(tool.name, tool.inMm)
      if (lineWidth) tool.lineWidth = lineWidth
    }
  }
}

function guidHex(bytes: Uint8Array, at: number): string {
  let out = ''
  for (let i = 0; i < 16; i += 1) out += bytes[at + i].toString(16).padStart(2, '0')
  return out
}

/** Finds `veEntityGroup`: `<u32 2><u8 0><u32 count>` and that many GUIDs of vectors in this document. */
function findEntityGroup(
  bytes: Uint8Array,
  view: DataView,
  from: number,
  to: number,
  isEntity: (guid: string) => boolean,
): string[] {
  for (let at = from; at + 25 <= to; at += 1) {
    if (bytes[at] !== 2 || view.getUint32(at, true) !== 2 || bytes[at + 4] !== 0) continue
    const count = view.getUint32(at + 5, true)
    if (count === 0 || count > MAX_ENTITIES || at + 9 + count * 16 > to) continue
    const guids: string[] = []
    for (let i = 0; i < count; i += 1) guids.push(guidHex(bytes, at + 9 + i * 16))
    if (guids.some(isEntity)) return guids
  }
  return []
}

function sameTool(a: VectricToolRecord, b: VectricToolRecord): boolean {
  return a.className === b.className && a.name === b.name && a.number === b.number && a.diameter === b.diameter
}

function text(settings: ReadonlyMap<string, VectricSetting>, key: string): string {
  const value = settings.get(key)
  return typeof value === 'string' ? value : ''
}

/** The name in the toolpath list, or an empty string. */
export function toolpathName(settings: ReadonlyMap<string, VectricSetting>): string {
  const key = [...settings.keys()].find((name) => /^_\w+pdToolpathName$/.test(name)) ?? '_mtpkpdBaseName'
  return text(settings, key) || text(settings, 'mcBaseToolpathName')
}

/**
 * A toolpath that lifts between shapes can save each further pass as a record of
 * its own, with a tool and moves but `?` for a dialog and no other setting. It
 * belongs to the toolpath before it.
 */
export function isToolpath(settings: ReadonlyMap<string, VectricSetting>): boolean {
  return settings.has('ToolpathType') || (settings.has('EditingDialog') && settings.get('EditingDialog') !== '?')
}

export function parseVectricToolpaths(
  bytes: Uint8Array,
  isEntity: (guidHex: string) => boolean,
): VectricToolpath[] {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength)
  const strings = findStrings(bytes, view)
  const tools = strings.flatMap((entry) => readTool(bytes, view, entry.end) ?? [])
  nameToolClasses(tools)
  const runs = findSettingsRuns(bytes, view, strings)
    .filter(({ settings }) => isToolpath(settings))

  // A toolpath writes its name, tool, vectors and settings, then any sub-passes.
  const heads = runs.map((run, index) => {
    const from = index > 0 ? runs[index - 1].end : 0
    return tools.filter(({ start }) => start >= from && start < run.start).at(-1) ?? null
  })
  return runs.map((run, index) => {
    const head = heads[index]
    const nextStart = heads[index + 1]?.start ?? runs[index + 1]?.start ?? bytes.length
    const extraTools: VectricToolRecord[] = []
    for (const { start, tool } of tools) {
      if (start < run.end || start >= nextStart || (head && sameTool(tool, head.tool))) continue
      if (!extraTools.some((known) => sameTool(known, tool))) extraTools.push(tool)
    }
    const from = head?.end ?? (index > 0 ? runs[index - 1].end : 0)
    return {
      name: toolpathName(run.settings) || `Toolpath ${index + 1}`,
      type: text(run.settings, 'ToolpathType') || text(run.settings, 'EditingDialog'),
      settings: run.settings,
      tool: head?.tool ?? null,
      extraTools,
      entityGuids: findEntityGroup(bytes, view, from, run.start, isEntity),
    }
  })
}
