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
 * Turns parsed Vectric toolpaths into FV cutter tools and operations.
 *
 * It runs in two steps because an operation needs the finished project:
 * `planVectricToolpaths` gives the targeted shapes the role and depth their cut
 * needs, then `addVectricOperations` adds the tools and operations.
 *
 * Nothing is guessed silently: a toolpath, tool or setting without a confirmed
 * equivalent is left out and reported.
 */

import { setupFace } from '../../engine/setupOrientation'
import { DEFAULT_CLIPPER_SCALE, flattenProfile, fromClipperPath, normalizeWinding, toClipperPath } from '../../engine/toolpaths/geometry'
import { calculateClipperArea, intersectClipperPaths, unionClipperPaths } from '../../engine/toolpaths/modelProtection'
import { modelSilhouetteClipperPaths } from '../../engine/toolpaths/modelSection'
import type { ClipperPath } from '../../engine/toolpaths/types'
import { featureHasClosedGeometry } from '../../text'
import { flattenFeatureToClipperPath, offsetClipperPaths } from '../../store/helpers/clipping'
import { defaultOperationForTarget } from '../../store/helpers/operationDefaults'
import { polygonProfile, rectProfile, type Point, type FeatureFolder, type EngraveStrategy, type InlayPart, type Operation, type OperationKind, type Project, type SketchFeature, type Stock, type Tool } from '../../types/project'
import type { Units } from '../../utils/units'
import type { ProjectConversionFinding } from '../projectImporters'
import { DRAG_TOOL_CLASS, type VectricSetting, type VectricToolpath, type VectricToolRecord } from './toolpaths'

type CutRole = 'line' | 'add' | 'subtract' | 'region'

/** Largest share of a relief that counts as an overhanging rim. */
const MAX_RELIEF_RIM = 0.02
const RIM_CLEARANCE_UNITS = 10

interface CutSettings {
  kind: OperationKind
  /** Below the stock surface, in inches. */
  startDepth: number
  cutDepth: number
  patch: Partial<Operation>
  omitted: boolean
  /** A smaller tool of a pocket cut with several tools. */
  laterTool?: boolean
  /** 3D cuts only: how far past the boundary shapes the tool centre goes, in inches. */
  boundaryAllowance?: number
}

interface CutContext {
  stockThicknessIn: number
  unitScale: number
  hasModels: boolean
  siblings: readonly VectricToolpath[]
  mouldings: ReadonlyMap<VectricToolpath, MouldingPair>
}

interface PlannedOperation {
  name: string
  kind: OperationKind
  featureIds: string[]
  bottom: boolean
  tool: VectricToolRecord | null
  patch: Partial<Operation>
  /** Cuts only what the tool of this operation left. */
  restOf?: PlannedOperation
}

export interface VectricToolpathPlan {
  features: SketchFeature[]
  folders: FeatureFolder[]
  operations: PlannedOperation[]
  /** Deepest cut below the stock, in project units. */
  spoilboardDepth: number
  findings: ProjectConversionFinding[]
}

/** Deeper cuts below the stock are far more likely a wrong thickness than a through cut. */
const MAX_SPOILBOARD_CUT_IN = 3 / 25.4

/** Only used if the drawn border is switched off later. */
const DEFAULT_INLAY_MARGIN_IN = 5 / 25.4

/** Only used if an outline is switched to a fill later. */
const DEFAULT_ENGRAVE_SPACING_IN = 0.3 / 25.4

const round = (value: number): number => Number(value.toFixed(6))

/** Reads the settings of one dialog page; `_ppdInMM` and its siblings give the unit of that page's lengths. */
function settingsPage(settings: ReadonlyMap<string, VectricSetting>, prefix: string, unitPrefix = prefix) {
  const toInch = settings.get(`${unitPrefix}InMM`) === true ? 1 / 25.4 : 1
  const number = (key: string): number => {
    const value = settings.get(prefix + key)
    return typeof value === 'number' && Number.isFinite(value) ? value : 0
  }
  return {
    number,
    inches: (key: string): number => number(key) * toInch,
    flag: (key: string): boolean => settings.get(prefix + key) === true,
  }
}

type SettingsPage = ReturnType<typeof settingsPage>

function has(settings: ReadonlyMap<string, VectricSetting>, prefix: string): boolean {
  return settings.has(`${prefix}CutDepth`) || settings.has(`${prefix}FlatDepth`)
}

function profileKind(toolpath: VectricToolpath): OperationKind | null {
  if (/^profile outside$/i.test(toolpath.type)) return 'edge_route_outside'
  if (/^profile inside$/i.test(toolpath.type)) return 'edge_route_inside'
  if (/^profile on$/i.test(toolpath.type)) return 'follow_line'
  return null
}

function baseName({ settings, name }: VectricToolpath): string {
  const value = settings.get('mcBaseToolpathName')
  return typeof value === 'string' && value ? value : name
}

/** Pass count of the depth list; Aspire 9 to 10 pockets number the lists by tool. */
function passCount(settings: ReadonlyMap<string, VectricSetting>): number {
  const value = settings.get('_mctddNumPasses') ?? settings.get('_mctddNumPasses_Tool_1')
  return typeof value === 'number' && value >= 1 ? value : 0
}

/** Degrees of a ramp that drops `drop` over `length`, in the range the entry field accepts. */
function rampAngle(drop: number, length: number): number {
  return Number(Math.min(45, Math.max(0.1, (Math.atan(drop / length) * 180) / Math.PI)).toFixed(2))
}

/** Null for a V-carve that is not half of an inlay. */
function inlayPart({ settings }: VectricToolpath): InlayPart | null {
  const type = settings.get('VInlayType')
  return type === 1 ? 'pocket' : type === 2 ? 'plug' : null
}

/** The pocket and the plug of one Vectric inlay share this. */
function inlayKey(toolpath: VectricToolpath): string {
  const sizes = ['VInlayPocketDepth', 'VInlayGlueGap', 'VInlaySurfaceClearance'].map((key) => toolpath.settings.get(key))
  return JSON.stringify([baseName(toolpath).replace(/ - Plug$/, ''), ...sizes])
}

/** Vectric draws the plug's mirrored outlines and its border itself, so the shapes are used as they are. */
function inlaySettings(toolpath: VectricToolpath, { siblings, unitScale }: CutContext): CutSettings | null {
  const page = settingsPage(toolpath.settings, '_vcpd')
  const scale = (toolpath.settings.get('_vcpdInMM') === true ? 1 / 25.4 : 1)
  const inches = (key: string): number => {
    const value = toolpath.settings.get(key)
    return typeof value === 'number' && Number.isFinite(value) ? value * scale : 0
  }
  const part = inlayPart(toolpath)!
  const pocketDepth = inches('VInlayPocketDepth')
  const plugDepth = pocketDepth - inches('VInlayGlueGap')
  const surfaceGap = inches('VInlaySurfaceClearance')
  if (!(plugDepth > 0) || !(surfaceGap > 0)) return null
  const groups = [...new Set(siblings.filter(inlayPart).map(inlayKey))]
  const index = groups.indexOf(inlayKey(toolpath))
  return {
    kind: 'inlay',
    startDepth: page.inches('StartDepth'),
    cutDepth: part === 'pocket' ? pocketDepth : plugDepth + surfaceGap,
    patch: {
      ...pocketPattern(settingsPage(toolpath.settings, '_pkpd')),
      ...(/^areacleartoolpath$/i.test(toolpath.type) ? {} : { pass: 'finish' }),
      inlay: {
        groupId: index === 0 ? 'inlay' : `inlay ${index + 1}`,
        part,
        style: 'v_carve',
        pocketDepth: round(pocketDepth * unitScale),
        plugDepth: round(plugDepth * unitScale),
        surfaceGap: round(surfaceGap * unitScale),
        margin: round(DEFAULT_INLAY_MARGIN_IN * unitScale),
        plugBorder: 'drawn',
        fitGap: 0,
      },
    },
    omitted: false,
  }
}

function vCarveSettings(toolpath: VectricToolpath, context: CutContext): CutSettings | null {
  const { stockThicknessIn, unitScale, hasModels, siblings } = context
  const page = settingsPage(toolpath.settings, '_vcpd')
  // Following a 3D surface has no equivalent, and a flat carve would cut at the wrong height.
  if (page.flag('ProjectToolpath') && hasModels) return null
  if (inlayPart(toolpath)) return inlaySettings(toolpath, context)
  const startDepth = page.inches('StartDepth')
  const flat = page.flag('DoFlatBottom')
  const cutDepth = flat ? page.inches('FlatDepth') : stockThicknessIn - startDepth

  if (/^areacleartoolpath$/i.test(toolpath.type)) {
    // The end mill that clears the flat floor stays clear of the V-bit's sloped wall.
    const bit = siblings.find((other) => other !== toolpath && other.tool?.shape === 'v_bit' && baseName(other) === baseName(toolpath))?.tool
    if (!flat || !bit?.vBitAngle) return null
    return {
      kind: 'pocket',
      startDepth,
      cutDepth,
      patch: {
        ...pocketPattern(settingsPage(toolpath.settings, '_pkpd')),
        stockToLeaveRadial: round(cutDepth * Math.tan((bit.vBitAngle * Math.PI) / 360) * unitScale),
      },
      omitted: false,
    }
  }
  return {
    kind: 'v_carve_medial',
    startDepth,
    cutDepth,
    patch: { maxCarveDepth: round(cutDepth * unitScale), clearFlatAreas: flat },
    omitted: false,
  }
}

function pocketPattern(page: SettingsPage): Partial<Operation> {
  const raster = page.flag('DoRaster')
  return {
    cutDirection: page.number('CutDirection') === 0 ? 'climb' : 'conventional',
    pocketPattern: raster ? 'parallel' : 'offset',
    pocketAngle: raster ? page.number('RasterAngle') : 0,
  }
}

/** No sample of a prism has been found, and its bevels must not come in as a V-carve. */
function isPrismDialog({ settings, type }: VectricToolpath): boolean {
  return /prism/i.test(`${settings.get('EditingDialog')} ${type}`)
}

function isInlayDialog({ settings }: VectricToolpath): boolean {
  const dialog = settings.get('EditingDialog')
  return typeof dialog === 'string' && /inlay/i.test(dialog)
}

function pocketSettings(toolpath: VectricToolpath, context: CutContext): CutSettings {
  const { settings } = toolpath
  const { unitScale, hasModels } = context
  // Aspire 11 and later save pockets for several tools: shared settings plus a page for this tool.
  const multiTool = has(settings, '_mtpkpd')
  const page = settingsPage(settings, multiTool ? '_mtpkpd' : '_pkpd')
  const toolPage = multiTool ? settingsPage(settings, '_mtpkptpd') : page
  const cutDepth = page.inches('CutDepth')
  const passes = passCount(settings)
  const patch: Partial<Operation> = {
    ...pocketPattern(page),
    cutDirection: toolPage.number('CutDirection') === 0 ? 'climb' : 'conventional',
  }
  if (passes > 0) patch.stepdown = round((cutDepth / passes) * unitScale)
  if (toolPage.flag('DoRamping') && toolPage.inches('RampDistance') > 0) {
    patch.entryStrategy = 'ramp'
    patch.entryRampAngle = rampAngle(passes > 0 ? cutDepth / passes : cutDepth, toolPage.inches('RampDistance'))
  }
  const allowance = page.inches('Allowance')
  if (allowance !== 0) patch.stockToLeaveRadial = round(allowance * unitScale)
  const laterTool = multiTool && typeof settings.get('ToolpathIndex') === 'number' && settings.get('ToolpathIndex') !== 0
  return {
    kind: 'pocket',
    startDepth: page.inches('StartDepth'),
    cutDepth,
    patch,
    laterTool,
    omitted: isInlayDialog(toolpath) || (page.flag('ProjectToolpath') && hasModels),
  }
}

function drillSettings(toolpath: VectricToolpath, context: CutContext): CutSettings | null {
  const page = settingsPage(toolpath.settings, '_dpd')
  if (page.flag('ProjectToolpath') && context.hasModels) return null
  const peck = page.flag('PeckDrill') && (toolpath.tool?.stepdown ?? 0) > 0
  const dwell = page.flag('UseDwell') && page.number('DwellTime') > 0
  const toolToInch = toolpath.tool?.inMm ? 1 / 25.4 : 1
  return {
    kind: 'drilling',
    startDepth: page.inches('StartDepth'),
    cutDepth: page.inches('CutDepth'),
    patch: peck
      ? { drillType: 'peck', peckDepth: round(toolpath.tool!.stepdown * toolToInch * context.unitScale) }
      : dwell ? { drillType: 'dwell', dwellTime: page.number('DwellTime') } : { drillType: 'simple' },
    omitted: peck && dwell,
  }
}

function profileSettings(toolpath: VectricToolpath, context: CutContext): CutSettings | null {
  const { settings } = toolpath
  const { unitScale, hasModels } = context
  const page = settingsPage(settings, '_ppd')
  const kind = profileKind(toolpath)
  if (!kind) return null
  if (page.flag('ProjectToolpath') && hasModels) return null
  const cutDepth = page.inches('CutDepth')
  const passes = passCount(settings)
  const ramp = settingsPage(settings, '_mcrd')
  const lead = settingsPage(settings, '_mcld')
  const allowance = page.inches('Allowance')
  const patch: Partial<Operation> = {
    cutDirection: page.number('CutDirection') === 0 ? 'climb' : 'conventional',
  }
  const stepIn = passes > 0 ? cutDepth / passes : 0
  if (stepIn > 0) patch.stepdown = round(stepIn * unitScale)
  // A straight inlay's profile rounds its corners and can have a shelf; neither has been seen in a sample.
  let omitted = page.flag('DoFluting')
    || isInlayDialog(toolpath) || page.number('InlayStepDepth') > 0

  if (kind === 'follow_line') {
    patch.carveDepth = round(cutDepth * unitScale)
    patch.maxCarveDepth = patch.carveDepth
    omitted ||= allowance !== 0 || ramp.flag('DoRamping') || lead.flag('DoRamping')
  } else {
    patch.stockToLeaveRadial = round(allowance * unitScale)
    // 'DoRamping' is the box that turns leads on; without it the lead-out box is saved but not cut.
    if (lead.flag('DoRamping')) {
      patch.xyLeadStrategy = 'set'
      patch.setLead = {
        shape: lead.number('LeadType') === 1 ? 'arc' : 'line',
        in: true,
        out: lead.flag('DoLeadOut'),
        length: round(lead.inches('LeadLength') * unitScale),
        angle: lead.number('LinearAngle'),
        radius: round(lead.inches('CircularRadius') * unitScale),
        overcut: round(lead.inches('OvercutDistance') * unitScale),
      }
    }
    patch.entryStrategy = 'plunge'
    if (ramp.flag('DoRamping')) {
      // Constraint 0 is a ramp of fixed length, otherwise of fixed angle.
      const length = ramp.number('RampingConstraint') === 0 ? ramp.inches('RampingDistance') : 0
      const degrees = length > 0 && stepIn > 0 ? rampAngle(stepIn, length) : Math.min(45, ramp.number('RampingAngle'))
      if (degrees > 0) {
        patch.entryStrategy = 'ramp'
        patch.entryRampAngle = degrees
      }
    }
  }
  return { kind, startDepth: page.inches('StartDepth'), cutDepth, patch, omitted }
}

const FLUTE_RAMPS = ['full', 'start', 'start_end'] as const

function flutingSettings(toolpath: VectricToolpath, { unitScale, hasModels }: CutContext): CutSettings {
  // The page itself does not name its unit.
  const page = settingsPage(toolpath.settings, '_mcfpd', '_vcgf')
  const cutDepth = page.inches('CutDepth')
  const type = FLUTE_RAMPS[page.number('FluteType')]
  const share = page.number('RampRatio')
  return {
    kind: 'fluting',
    startDepth: page.inches('StartDepth'),
    cutDepth,
    patch: {
      carveDepth: round(cutDepth * unitScale),
      fluteRamp: type ?? 'start',
      fluteRampShape: page.number('RampType') === 1 ? 'smooth' : 'linear',
      ...(page.flag('UseRampRatio')
        ? { fluteRampPercent: Number((Math.min(1, Math.max(0, share)) * 100).toFixed(2)) }
        // A length of zero is no ramp, which the percentage can say and the exact length cannot.
        : page.inches('RampLength') > 0 ? { fluteRampDistance: round(page.inches('RampLength') * unitScale) } : { fluteRampPercent: 0 }),
      ...(page.flag('ProjectToolpath') && hasModels ? { projectOntoModel: true } : {}),
    },
    omitted: type === undefined,
  }
}

function chamferSettings(toolpath: VectricToolpath, { unitScale }: CutContext): CutSettings {
  const page = settingsPage(toolpath.settings, '_chpd', '_vcgf')
  const cutDepth = page.inches('ChamferDepth')
  const angle = page.number('Angle')
  const overcut = page.inches('Overcut')
  const atTop = page.flag('VectorsAtTop')
  return {
    kind: 'chamfer',
    startDepth: page.inches('StartDepth'),
    cutDepth,
    patch: {
      chamferWidth: round(cutDepth * Math.tan((angle * Math.PI) / 180) * unitScale),
      chamferAngle: Number(angle.toFixed(3)),
      // Vectric's side is the one the slope falls towards; here it is the one the slope lies on.
      chamferSide: page.flag('Inside') === atTop ? 'inside' : 'outside',
      chamferLineEdge: atTop ? 'top' : 'bottom',
      cutDirection: page.number('CutDirection') === 0 ? 'climb' : 'conventional',
      ...(overcut > 0 ? { chamferOvercut: round(overcut * unitScale) } : {}),
    },
    omitted: false,
  }
}

/** The two cuts of one Vectric moulding: they share a name, and the finish follows its clearing cut. */
interface MouldingPair { groupId: string; targets: readonly string[] }

function mouldingPairs(toolpaths: readonly VectricToolpath[]): Map<VectricToolpath, MouldingPair> {
  const pairs = new Map<VectricToolpath, MouldingPair>()
  const waiting = new Map<string, MouldingPair>()
  let count = 0
  for (const toolpath of toolpaths) {
    if (!isMoulding(toolpath)) continue
    const clearing = /^roughing/i.test(toolpath.type)
    let pair = clearing ? undefined : waiting.get(toolpath.name)
    waiting.delete(toolpath.name)
    if (!pair) {
      count += 1
      pair = { groupId: count === 1 ? 'moulding' : `moulding ${count}`, targets: toolpath.entityGuids }
      if (clearing) waiting.set(toolpath.name, pair)
    }
    pairs.set(toolpath, pair)
  }
  return pairs
}

function isMoulding({ settings }: VectricToolpath): boolean {
  return settings.has('_spdUseClearance')
}

/** The depth comes from the cross-section, so the planner fills it in. */
function mouldingSettings(toolpath: VectricToolpath, { unitScale, hasModels, mouldings }: CutContext): CutSettings {
  const page = settingsPage(toolpath.settings, '_spd')
  const length = (key: string): number => round(page.inches(key) * unitScale)
  return {
    kind: 'moulding',
    startDepth: page.inches('StartDepth'),
    cutDepth: 0,
    patch: {
      pass: /^roughing/i.test(toolpath.type) ? 'rough' : 'finish',
      moulding: {
        groupId: mouldings.get(toolpath)!.groupId,
        // Vectric turns the saved vectors themselves round, so they already run the right way.
        flipRail: false,
        reverseProfile: false,
        varyStepover: page.flag('VaryStepover'),
        cutFlatRegions: page.flag('CutFlatRegions'),
        skipFlatRegions: page.flag('SkipFlatRegion'),
        sharpCorners: page.flag('UseSharp'),
        boundaryOffset: length('BoundaryOffset'),
        autoBoundaryOffset: page.flag('AutoBoundaryOffset'),
        rampDistance: page.flag('DoRamping') ? length('RampDistance') : 0,
        allowance: length('RoughingAllowance'),
      },
      ...(page.flag('ProjectToolpath') && hasModels ? { projectOntoModel: true } : {}),
    },
    omitted: false,
  }
}

function textureSettings(toolpath: VectricToolpath, { unitScale, hasModels, siblings }: CutContext): CutSettings {
  const page = settingsPage(toolpath.settings, '_tpd')
  const cutDepth = page.inches('Depth_Value')
  const share = (key: string): number => Number(Math.min(1, Math.max(0, page.number(key))).toFixed(4))
  return {
    kind: 'texture',
    startDepth: page.inches('StartDepth'),
    cutDepth,
    patch: {
      carveDepth: round(cutDepth * unitScale),
      // Vectric cuts every groove in one pass, whatever the pass depth of the tool.
      stepdown: round(cutDepth * unitScale),
      texture: {
        // The file keeps no seed, so the grooves fall in other places than Vectric's.
        seed: siblings.filter(isTexture).indexOf(toolpath) + 1,
        pattern: page.flag('SelectionIsPattern'),
        rampEnds: page.flag('RampAlong'),
        minDepth: share('Depth_MinRatio'),
        length: round(page.inches('Length_Value') * unitScale),
        minLength: share('Length_MinRatio'),
        overlap: share('Overlap_Value'),
        overlapVariation: Number((1 - share('Overlap_MinRatio')).toFixed(4)),
        rowSpacing: round(page.inches('Stepover_Value') * unitScale),
        wander: share('Stepover_MaxRatio'),
        angle: page.number('Angle_Value'),
        boundaryOffset: round(page.inches('BoundaryOffsetDist') * unitScale),
      },
      ...(page.flag('ProjectToolpath') && hasModels ? { projectOntoModel: true } : {}),
    },
    omitted: false,
  }
}

function isTexture({ settings }: VectricToolpath): boolean {
  return settings.has('_tpdDepth_Value')
}

/** Null unless the toolpath is a quick engrave; it saves its settings on the page of a profile or a pocket. */
function engravePage({ settings, type }: VectricToolpath): '_ppd' | '_pkpd' | null {
  const prefix = /^profile/i.test(type) ? '_ppd' : '_pkpd'
  return settings.get(`${prefix}DoEngraving`) === true ? prefix : null
}

const OUTLINE_PASSES = ['first', 'last', 'none'] as const

function engraveSettings(toolpath: VectricToolpath, prefix: '_ppd' | '_pkpd', { unitScale }: CutContext): CutSettings {
  const page = settingsPage(toolpath.settings, prefix)
  const { tool } = toolpath
  const cutDepth = page.inches('CutDepth')
  const strategy: EngraveStrategy = prefix === '_ppd' ? 'outline'
    : !page.flag('DoRaster') ? 'offset' : page.flag('Do2ndRaster') ? 'crosshatch' : 'lines'
  const spring = tool?.className === DRAG_TOOL_CLASS
  const lineWidth = spring ? tool.lineWidth ?? 0 : 0
  const spacing = page.inches('EngravingStepover')
  const outlinePass = strategy === 'lines' || strategy === 'crosshatch' ? OUTLINE_PASSES[page.number('ProfilePassType')] : 'none'
  return {
    kind: 'quick_engrave',
    startDepth: page.inches('StartDepth'),
    cutDepth,
    patch: {
      carveDepth: round(cutDepth * unitScale),
      cutDirection: page.number('CutDirection') === 0 ? 'climb' : 'conventional',
      engrave: {
        strategy,
        angle: page.number('RasterAngle'),
        spacing: round((spacing > 0 ? spacing : DEFAULT_ENGRAVE_SPACING_IN) * unitScale),
        outlinePass: outlinePass ?? 'none',
        passes: page.flag('UseNoseCone') ? Math.max(1, Math.round(page.number('NumNoseConePasses'))) : 1,
        spring,
        lineWidth: round(lineWidth * (tool?.inMm ? 1 / 25.4 : 1) * unitScale),
      },
    },
    omitted: outlinePass === undefined,
  }
}

/** 3D roughing and finishing follow the imported model, so they have no depth of their own. */
function surfaceSettings(toolpath: VectricToolpath, context: CutContext): CutSettings | null {
  const { settings } = toolpath
  const page = settingsPage(settings, '_pkpd')
  const raster = (angle: number): Partial<Operation> => ({ pocketPattern: 'parallel', pocketAngle: angle })
  if (/^roughmachine$/i.test(toolpath.type)) {
    // The alternative to Z levels is a raster that rides over the relief.
    const followSurface = !page.flag('DoZLevelRoughing')
    const allowance = round(page.inches('RoughingAllowance') * context.unitScale)
    const offset = !followSurface && page.number('ZLevelStrategy') === 0
    return {
      kind: 'rough_surface',
      startDepth: 0,
      cutDepth: 0,
      patch: {
        ...(offset ? { pocketPattern: 'offset' } : raster(page.number('RoughingRasterAngle'))),
        cutDirection: page.number('CutDirection') === 0 ? 'climb' : 'conventional',
        stockToLeaveRadial: allowance,
        stockToLeaveAxial: allowance,
        ...(followSurface ? { followModelSurface: true } : {}),
      },
      omitted: false,
      boundaryAllowance: page.inches('Allowance'),
    }
  }
  return {
    kind: 'finish_surface',
    startDepth: 0,
    cutDepth: 0,
    // Vectric's other strategy works inwards from the boundary, as rings over the surface.
    patch: page.flag('DoRaster') ? raster(page.number('RasterAngle')) : { pocketPattern: 'constant_scallop' },
    omitted: page.flag('Do2ndRaster'),
    boundaryAllowance: page.inches('Allowance'),
  }
}

/** Null when FV cutter cannot import this kind of toolpath. */
function cutSettings(toolpath: VectricToolpath, context: CutContext): CutSettings | null {
  const { settings, type } = toolpath
  if (isMoulding(toolpath)) return mouldingSettings(toolpath, context)
  if (isTexture(toolpath)) return textureSettings(toolpath, context)
  if (isPrismDialog(toolpath)) return null
  const engraving = engravePage(toolpath)
  if (engraving) return engraveSettings(toolpath, engraving, context)
  if (/^(rough|finish)machine$/i.test(type)) return surfaceSettings(toolpath, context)
  if (has(settings, '_mcfpd')) return flutingSettings(toolpath, context)
  if (settings.has('_chpdChamferDepth')) return chamferSettings(toolpath, context)
  // A V-carve also saves the pocket page, for its flat areas, so test it first.
  if (has(settings, '_vcpd')) return vCarveSettings(toolpath, context)
  if (has(settings, '_dpd')) return drillSettings(toolpath, context)
  if (has(settings, '_ppd')) return profileSettings(toolpath, context)
  if (/^(pocket|areacleartoolpath)$/i.test(type) && (has(settings, '_pkpd') || has(settings, '_mtpkpd'))) return pocketSettings(toolpath, context)
  return null
}

function neededRole(kind: OperationKind): CutRole {
  if (kind === 'edge_route_outside') return 'add'
  if (kind === 'edge_route_inside' || kind === 'pocket' || kind === 'drilling') return 'subtract'
  return 'line'
}

export function planVectricToolpaths(params: {
  toolpaths: readonly VectricToolpath[]
  features: readonly SketchFeature[]
  featureIdsByEntity: ReadonlyMap<string, readonly string[]>
  /** Imported 3D reliefs. They are targets for 3D cuts but stay out of `features`. */
  models: readonly SketchFeature[]
  stock: Stock
  /** Inches to project units. */
  unitScale: number
  idCounters: { folderSeq: number; featureSeq: number }
}): VectricToolpathPlan {
  const { toolpaths, featureIdsByEntity, models, stock, unitScale, idCounters } = params
  const features = params.features.map((feature) => ({ ...feature }))
  const byId = new Map(features.map((feature) => [feature.id, feature]))
  const folders: FeatureFolder[] = []
  const operations: PlannedOperation[] = []
  const findings: ProjectConversionFinding[] = []
  const converted: string[] = []
  const claimed = new Set<string>()
  const islandIds = new Set<string>()
  let spoilboardDepth = 0
  const report = (code: ProjectConversionFinding['code'], params: ProjectConversionFinding['params'], status: ProjectConversionFinding['status'] = 'conflicting') => {
    findings.push({ status, category: 'toolpaths', code, params })
  }

  const context: CutContext = {
    stockThicknessIn: stock.thickness / unitScale,
    unitScale,
    hasModels: models.length > 0,
    siblings: toolpaths,
    mouldings: mouldingPairs(toolpaths),
  }
  /** Puts one shape in the role and depth range a cut needs, copying it if another cut needs it otherwise. */
  const claimShape = (source: SketchFeature, role: CutRole, zTop: number, zBottom: number, name: string): SketchFeature => {
    let feature = source
    if (!claimed.has(source.id)) {
      feature.operation = role
      feature.z_top = zTop
      feature.z_bottom = zBottom
    } else if (role !== 'line' || source.operation !== 'line' || source.z_top !== zTop || source.z_bottom !== zBottom) {
      const copyName = `${source.name} (${name})`
      idCounters.featureSeq += 1
      feature = {
        ...source,
        id: `f${String(idCounters.featureSeq).padStart(4, '0')}`,
        name: copyName,
        folderId: folderFor(name),
        operation: role,
        z_top: zTop,
        z_bottom: zBottom,
      }
      features.push(feature)
      byId.set(feature.id, feature)
    }
    claimed.add(feature.id)
    return feature
  }
  const recesses: Point[][] = []
  const folderIds = new Map<string, string>()
  const folderFor = (name: string): string => {
    let id = folderIds.get(name)
    if (!id) {
      idCounters.folderSeq += 1
      id = `fd${String(idCounters.folderSeq).padStart(4, '0')}`
      folderIds.set(name, id)
      folders.push({ id, name, section: 'features', collapsed: true, grouped: false })
    }
    return id
  }

  for (const toolpath of toolpaths) {
    const { name } = toolpath
    const guids = context.mouldings.get(toolpath)?.targets ?? toolpath.entityGuids
    const ids = [...new Set(guids.flatMap((guid) => featureIdsByEntity.get(guid) ?? []))]
    // Shapes of another sheet: that toolpath belongs to the other sheet.
    if (guids.length > 0 && ids.length === 0) continue
    // A chamfer saves the profile cut it calculated as a second toolpath of the same name.
    if (ids.length === 0 && toolpaths.some((other) => other !== toolpath && other.name === name && other.entityGuids.length > 0)) continue

    const cut = cutSettings(toolpath, context)
    if (!cut) {
      report('toolpath-unsupported', { name, type: toolpath.type }, 'unsupported')
      continue
    }
    const tool = toolpath.tool?.shape && toolpath.tool.feed !== null ? toolpath.tool : null
    const finish = (planned: Omit<PlannedOperation, 'tool'>[]) => {
      if (!tool) report('toolpath-tool-missing', { name })
      if (toolpath.extraTools.length > 0) report('toolpath-extra-tool', { name })
      if (cut.omitted) report('toolpath-settings-omitted', { name })
      operations.push(...planned.map((operation) => ({ ...operation, tool })))
      converted.push(name)
    }

    // The smaller tools of a pocket cut what the first one left.
    const firstTool = cut.laterTool ? operations.at(-1) : undefined
    const root = firstTool?.restOf ?? firstTool
    if (root?.kind === 'pocket' && root.name === name) {
      finish([{ name, kind: 'pocket', featureIds: root.featureIds, bottom: root.bottom, patch: { ...root.patch, ...cut.patch }, restOf: root }])
      continue
    }
    if (cut.laterTool) cut.omitted = true

    if (cut.boundaryAllowance !== undefined) {
      const tops = models.filter((model) => model.authoringFace !== 'bottom')
      const boundary = ids.map((id) => byId.get(id)!).filter(featureHasClosedGeometry)
      if (tops.length === 0 || (ids.length > 0 && boundary.length === 0)) {
        report('toolpath-no-shapes', { name }, 'omitted')
        continue
      }
      // A finish lets the tool centre pass a region by the tool radius and the stock left on walls,
      // a rough keeps the centre inside it. The allowance is how far Vectric lets the centre pass.
      const radius = tool ? (tool.diameter / 2) * (tool.inMm ? 1 / 25.4 : 1) * unitScale : 0
      const reach = radius + (cut.patch.stockToLeaveRadial ?? 0)
      const growth = cut.boundaryAllowance * unitScale - (cut.kind === 'finish_surface' ? reach : 0)
      const area = boundary.length > 0 ? boundary.map((shape) => flattenFeatureToClipperPath(shape)) : tops.flatMap(modelSilhouetteClipperPaths)
      // One radius more than the cutter needs, so only the boundary limits it.
      recesses.push(...grownPaths(area, cut.boundaryAllowance * unitScale + reach + radius))
      const regions = grownOutlines(boundary, growth).map((points, index): SketchFeature => {
        idCounters.featureSeq += 1
        return {
          ...boundary[0],
          id: `f${String(idCounters.featureSeq).padStart(4, '0')}`,
          name: index === 0 ? `${name} boundary` : `${name} boundary ${index + 1}`,
          kind: 'polygon',
          folderId: folderFor(name),
          operation: 'region',
          sketch: { ...boundary[0].sketch, profile: polygonProfile(points) },
        }
      })
      features.push(...regions)
      finish([{ name, kind: cut.kind, featureIds: [...tops, ...regions].map(({ id }) => id), bottom: false, patch: { ...cut.patch, selectedShapesOnly: true } }])
      continue
    }

    const fits = (feature: SketchFeature): boolean => (
      cut.kind === 'follow_line' || cut.kind === 'fluting' || cut.kind === 'chamfer' || cut.kind === 'moulding'
      || (cut.kind === 'texture' && cut.patch.texture?.pattern === true) || (cut.kind === 'quick_engrave' && cut.patch.engrave?.strategy === 'outline') || (cut.kind === 'drilling' ? feature.kind === 'circle' : featureHasClosedGeometry(feature))
    )
    const targets = ids.map((id) => byId.get(id)!).filter(fits)
    if (cut.kind === 'moulding') {
      const section = targets[targets.length - 1]
      if (targets.length < 2 || featureHasClosedGeometry(section)) {
        report('toolpath-no-shapes', { name }, 'omitted')
        continue
      }
      const heights = flattenProfile(section.sketch.profile).points.map(({ y }) => y)
      cut.cutDepth = (Math.max(...heights) - Math.min(...heights)) / unitScale
    }
    if (targets.length === 0 || !(cut.cutDepth > 0) || !(stock.thickness > cut.startDepth * unitScale)) {
      report('toolpath-no-shapes', { name }, 'omitted')
      continue
    }
    const bottom = targets[0].authoringFace === 'bottom'
    if (targets.some((feature) => (feature.authoringFace === 'bottom') !== bottom)) {
      report('toolpath-unsupported', { name, type: toolpath.type }, 'unsupported')
      continue
    }
    if (targets.length < ids.length) report('toolpath-open-shapes', { name, count: ids.length - targets.length })

    const start = round(cut.startDepth * unitScale)
    const end = round((cut.startDepth + cut.cutDepth) * unitScale)
    const isEdge = cut.kind === 'edge_route_inside' || cut.kind === 'edge_route_outside'
    // Vectric cuts exactly the chosen shapes, whatever relief or deeper pocket shares their place.
    const patch: Partial<Operation> = { ...cut.patch, ...(isEdge || cut.kind === 'pocket' ? { selectedShapesOnly: true } : {}) }
    const overcut = round(end - stock.thickness)
    if (overcut > 0) {
      if (isEdge && overcut <= MAX_SPOILBOARD_CUT_IN * unitScale) {
        patch.verticalOvercut = overcut
        spoilboardDepth = Math.max(spoilboardDepth, overcut)
      } else {
        if (cut.kind === 'chamfer' && patch.chamferLineEdge === 'top') {
          // The slope keeps its place and only loses the part below the board.
          patch.chamferWidth = round(patch.chamferWidth! * ((stock.thickness - start) / (end - start)))
        }
        if (patch.carveDepth !== undefined) {
          patch.carveDepth = round(stock.thickness - start)
          if (patch.maxCarveDepth !== undefined) patch.maxCarveDepth = patch.carveDepth
        }
        report('toolpath-depth-limited', { name })
      }
    }
    const depth = Math.min(end, stock.thickness)
    const zTop = bottom ? depth : round(stock.thickness - start)
    const zBottom = bottom ? start : round(stock.thickness - depth)

    // Nested shapes alternate, as in Vectric: a pocket's inner shape stays standing,
    // and an outline inside a part is cut on its other side.
    const nested = isEdge || cut.kind === 'pocket' ? nestedShapes(targets) : new Set<string>()
    const outer = targets.filter(({ id }) => !nested.has(id))
    const inner = targets.filter(({ id }) => nested.has(id))
    const planned: Omit<PlannedOperation, 'tool'>[] = []
    const plan = (shapes: SketchFeature[], kind: OperationKind, plannedName: string) => {
      if (shapes.length === 0) return
      const featureIds = shapes.map((shape) => claimShape(shape, neededRole(kind), zTop, zBottom, name).id)
      planned.push({ name: plannedName, kind, featureIds, bottom, patch })
    }
    if (cut.kind === 'pocket') {
      plan(outer, 'pocket', name)
      for (const shape of inner) islandIds.add(claimShape(shape, 'add', zTop, zBottom, name).id)
    } else if (isEdge) {
      const other = cut.kind === 'edge_route_outside' ? 'edge_route_inside' : 'edge_route_outside'
      plan(inner, other, `${name} (${other === 'edge_route_inside' ? 'inner' : 'outer'})`)
      plan(outer, cut.kind, name)
    } else {
      plan(targets, cut.kind, name)
    }
    finish(planned)
  }

  // A part is solid up to the top of the stock, which would keep 3D cuts out of
  // the relief on it, so open the part down to the relief's base.
  const parts3d = features.filter(({ operation }) => operation === 'add')
  if (parts3d.length > 0) {
    for (const model of models) trimReliefRim(model, parts3d)
    const base = Math.min(...models.map(({ z_bottom }) => Number(z_bottom)))
    if (recesses.length > 0 && base > 0) {
      const merged = unionClipperPaths(recesses.map((points) => toClipperPath(normalizeWinding(points, false))))
      for (const path of merged) {
        idCounters.featureSeq += 1
        features.push({
          ...parts3d[0],
          id: `f${String(idCounters.featureSeq).padStart(4, '0')}`,
          name: '3D area',
          kind: 'polygon',
          operation: 'subtract',
          z_top: stock.thickness,
          z_bottom: round(base),
          sketch: { ...parts3d[0].sketch, profile: polygonProfile(fromClipperPath(path)) },
        })
      }
    }
  }

  // Solids apply in the order of the project tree, where a folder keeps its shapes
  // together: whole parts first, then cuts from large to small, so a part never
  // refills a pocket and an island always follows the pocket around it.
  if (features.some(({ operation }) => operation === 'subtract')) {
    const isPart = ({ id, operation }: SketchFeature) => operation === 'add' && !islandIds.has(id)
    const isCut = ({ id, operation }: SketchFeature) => operation === 'subtract' || islandIds.has(id)
    const parts = features.filter(isPart)
    const cuts = features.filter(isCut)
      .map((feature) => ({ feature, extent: profileExtent(feature) }))
      .sort((a, b) => b.extent - a.extent)
      .map(({ feature }) => feature)
    if (parts.length === 0 && models.length === 0) {
      idCounters.featureSeq += 1
      parts.push(stockSolid(stock, `f${String(idCounters.featureSeq).padStart(4, '0')}`))
    }
    const rest = features.filter((feature) => !isPart(feature) && !isCut(feature))
    const partsFolder = parts.length > 0 ? folderFor('Parts') : null
    const cutsFolder = folderFor('Pockets and holes')
    for (const feature of parts) feature.folderId = partsFolder
    for (const feature of cuts) feature.folderId = cutsFolder
    features.splice(0, features.length, ...parts, ...cuts, ...rest)
    const solidFolders = [partsFolder, cutsFolder]
    folders.sort((a, b) => Number(solidFolders.includes(b.id)) - Number(solidFolders.includes(a.id)))
  }
  const usedFolders = new Set(features.map(({ folderId }) => folderId))
  folders.splice(0, folders.length, ...folders.filter(({ id }) => usedFolders.has(id)))
  if (converted.length > 0) {
    findings.unshift({
      status: 'conflicting',
      category: 'toolpaths',
      code: 'toolpaths-converted',
      params: { count: converted.length, names: converted.join(', ') },
    })
  }
  return { features, folders, operations, spoilboardDepth, findings }
}

/** The shapes inside an odd number of the others. */
function nestedShapes(shapes: readonly SketchFeature[]): Set<string> {
  const outlines = shapes.map((shape) => {
    const { points } = flattenProfile(shape.sketch.profile)
    const xs = points.map(({ x }) => x)
    const ys = points.map(({ y }) => y)
    return { id: shape.id, points, minX: Math.min(...xs), maxX: Math.max(...xs), minY: Math.min(...ys), maxY: Math.max(...ys) }
  })
  type Outline = typeof outlines[number]
  const contains = (outer: Outline, inner: Outline): boolean => (
    outer.minX < inner.minX && outer.maxX > inner.maxX && outer.minY < inner.minY && outer.maxY > inner.maxY
    && inner.points.every((point) => pointInOutline(point, outer.points))
  )
  return new Set(outlines
    .filter((inner) => outlines.filter((outer) => outer !== inner && contains(outer, inner)).length % 2 === 1)
    .map(({ id }) => id))
}

function pointInOutline({ x, y }: Point, outline: readonly Point[]): boolean {
  let inside = false
  for (let i = 0, j = outline.length - 1; i < outline.length; j = i, i += 1) {
    const a = outline[i]
    const b = outline[j]
    if ((a.y > y) !== (b.y > y) && x < ((b.x - a.x) * (y - a.y)) / (b.y - a.y) + a.x) inside = !inside
  }
  return inside
}

/**
 * Drops the thin rim of a relief that reaches past the part it sits on. A relief
 * is a height grid, so its edge can miss the drawn outline by part of a cell,
 * and that rim would hold the cutout away from the outline.
 */
function trimReliefRim(model: SketchFeature, parts: readonly SketchFeature[]): void {
  if (!model.stl?.silhouettePaths?.length) return
  const relief = unionClipperPaths(modelSilhouetteClipperPaths(model))
  const area = calculateClipperArea(relief)
  const outlines = unionClipperPaths(parts.map((part) => flattenFeatureToClipperPath(part)))
  // Just inside the outline, so rounding leaves nothing on the wrong side of it.
  const trimmed = intersectClipperPaths(relief, offsetClipperPaths(outlines, -RIM_CLEARANCE_UNITS))
  const lost = area - calculateClipperArea(trimmed)
  if (!(lost > 0) || lost > area * MAX_RELIEF_RIM) return
  model.stl = { ...model.stl, silhouettePaths: trimmed.map((path) => fromClipperPath(path)) }
}

function grownOutlines(shapes: readonly SketchFeature[], growth: number): Point[][] {
  return grownPaths(shapes.map((shape) => flattenFeatureToClipperPath(shape)), growth)
}

function grownPaths(paths: ClipperPath[], growth: number): Point[][] {
  return offsetClipperPaths(paths, growth * DEFAULT_CLIPPER_SCALE).map((path) => fromClipperPath(path)).filter((path) => path.length >= 3)
}

function profileExtent(feature: SketchFeature): number {
  const points = [feature.sketch.profile.start, ...feature.sketch.profile.segments.flatMap((segment) => (
    segment.type === 'circle' ? [
      { x: segment.center.x * 2 - feature.sketch.profile.start.x, y: segment.center.y * 2 - feature.sketch.profile.start.y },
    ] : [segment.to]
  ))]
  const xs = points.map(({ x }) => x)
  const ys = points.map(({ y }) => y)
  return Math.hypot(Math.max(...xs) - Math.min(...xs), Math.max(...ys) - Math.min(...ys))
}

function stockSolid(stock: Stock, id: string): SketchFeature {
  const profile = stock.profile
  const xs = [profile.start.x, ...profile.segments.flatMap((segment) => ('to' in segment ? [segment.to.x] : []))]
  const ys = [profile.start.y, ...profile.segments.flatMap((segment) => ('to' in segment ? [segment.to.y] : []))]
  const x = Math.min(...xs)
  const y = Math.min(...ys)
  return {
    id,
    name: 'Stock',
    kind: 'rect',
    folderId: null,
    sketch: {
      profile: rectProfile(x, y, Math.max(...xs) - x, Math.max(...ys) - y),
      origin: { x: 0, y: 0 },
      orientationAngle: 90,
      dimensions: [],
      constraints: [],
    },
    operation: 'add',
    z_top: stock.thickness,
    z_bottom: 0,
    visible: true,
    locked: false,
  }
}

function toProjectTool(record: VectricToolRecord, units: Units, id: string): Tool | null {
  if (!record.shape || record.feed === null || record.plungeFeed === null) return null
  const scale = record.inMm === (units === 'mm') ? 1 : record.inMm ? 1 / 25.4 : 25.4
  const diameter = round(record.diameter * scale)
  const labels: Record<NonNullable<VectricToolRecord['shape']>, string> = {
    flat_endmill: 'End mill', ball_endmill: 'Ball nose', tapered_ball_endmill: 'Tapered ball nose', v_bit: 'V-bit', drill: 'Drill',
  }
  return {
    id,
    name: record.name || `${labels[record.shape]} ${diameter} ${units === 'inch' ? 'in' : 'mm'}`,
    ...(record.number > 0 ? { number: record.number } : {}),
    units,
    type: record.shape,
    diameter,
    ...(record.taper ? {
      tipRadius: round(record.taper.tipRadius * scale),
      taperAngle: Number(record.taper.angle.toFixed(3)),
      cuttingLength: round(record.taper.length * scale),
    } : {}),
    vBitAngle: record.shape === 'v_bit' && record.vBitAngle !== null ? Number(record.vBitAngle.toFixed(2)) : null,
    flutes: 2,
    material: 'carbide',
    defaultRpm: record.rpm,
    defaultFeed: round(record.feed * scale),
    defaultPlungeFeed: round(record.plungeFeed * scale),
    defaultStepdown: round(record.stepdown * scale),
    defaultStepover: Math.min(1, Math.max(0.001, Number((record.stepover / (record.taper ? record.taper.tipRadius * 2 : record.diameter)).toFixed(4)))),
    maxCutDepth: 0,
  }
}

/** Adds the planned tools and operations to the normalized project. */
export function addVectricOperations(project: Project, plan: VectricToolpathPlan): Project {
  if (plan.operations.length === 0) return project
  const units = project.meta.units
  const next: Project = {
    ...project,
    tools: [...project.tools],
    operations: [...project.operations],
    meta: plan.spoilboardDepth > 0
      ? { ...project.meta, maxSpoilboardCutDepth: plan.spoilboardDepth }
      : project.meta,
  }
  const toolByRecord = new Map<string, Tool>()
  const idOfPlanned = new Map<PlannedOperation, string>()
  const topSetup = project.setups[0]
  const bottomSetup = project.setups.find((setup) => setupFace(setup) === 'bottom')
  for (const planned of plan.operations) {
    const key = JSON.stringify(planned.tool)
    let tool = planned.tool ? toolByRecord.get(key) ?? toProjectTool(planned.tool, units, `t${next.tools.length + 1}`) : null
    if (tool && !toolByRecord.has(key)) {
      // Vectric does not require tool numbers to differ, but FV cutter's G-code relies on them.
      if (next.tools.some(({ number }) => number === tool!.number)) {
        tool = { ...tool, number: Math.max(...next.tools.map(({ number }) => number ?? 0)) + 1 }
      }
      toolByRecord.set(key, tool)
      next.tools.push(tool)
    }
    const operation = defaultOperationForTarget(
      next,
      planned.kind,
      'rough',
      { source: 'features', featureIds: planned.featureIds },
      next.operations.length,
      tool ? { tool, toolRef: tool.id } : undefined,
    )
    next.operations.push({
      ...operation,
      name: planned.name,
      setupId: (planned.bottom ? bottomSetup : topSetup)?.id ?? topSetup.id,
      ...planned.patch,
      ...(planned.restOf ? { chainLink: { rootId: idOfPlanned.get(planned.restOf)!, role: 'rest' as const } } : {}),
      ...(tool ? {} : { toolRef: null }),
    })
    idOfPlanned.set(planned, operation.id)
  }
  return next
}
