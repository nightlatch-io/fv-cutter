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

import { resolveVerticalOvercut, verticalOvercutWarning } from '../toolpaths/verticalOvercut'
import { edgeRouteOvercutApplies } from '../toolpaths/verticalOvercutTargets'
import type { CornerReliefStyle, Operation, OperationKind, OperationPass, Project, Tool } from '../../types/project'
// Presentation exception: the booklet report is a user-facing document, so
// it maps structured warnings to localized text here via the i18n layer.
import { translate } from '../../i18n/store'
import { toolpathWarningTexts } from '../../i18n/warningText'
import { defaultRetractOffset, getStockBounds, isSignCutKind, isTrochoidalCarve, isTrochoidalEdgeRoughing } from '../../types/project'
import { convertLength, formatLength } from '../../utils/units'
import type { Units } from '../../utils/units'
import type { NormalizedTool, ToolpathResult } from '../toolpaths/types'
import { effectiveFeed } from '../toolpaths/feed'
import { countersinkTipDepth } from '../toolpaths/drilling'
import { takesSelectedShapesOnly } from '../toolpaths/selectedShapes'
import { takesPocketPattern, usesTangentLinks } from '../toolpaths/pocketPatterns'
import { canStayDown, clearingControlApplies } from '../toolpaths/clearingControls'
import { resolvedEntryStrategy, supportsEntryStrategy } from '../toolpaths/entry'
import { isFollowSurfaceRough } from '../toolpaths/roughSurfaceFollow'
import { supportsXyLead } from '../toolpaths/xyLead'
import { setLeadOf } from '../toolpaths/setLead'
import { formatProgramNumber, projectExportsPerSetup, setupProgramNumber, setupStatesManualIndexing } from '../gcode/setupPrograms'
import { manualIndexingApplies } from '../../store/helpers/projectType'
import { getActiveMachineDefinition } from '../gcode/definitions'
import { rapidMoveSeconds, resolveRapidSpeeds, statesRapidSpeeds } from '../gcode/rapidSpeed'
import type { RapidSpeeds } from '../gcode/rapidSpeed'
import { toolpathInSetupFrame } from '../setupFrameProject'
import { setupFace, setupForOperation, setupFrameForOperation } from '../setupOrientation'
import { chamferAngle } from '../toolpaths/signCuts/chamfer'
import { DEFAULT_FLUTE_RAMP_PERCENT } from '../toolpaths/signCuts/fluting'
import { crossFaceTargetIds } from '../setupTargets'
import type { OperationBookletInput, OperationBookletReport, OperationBookletRow } from './types'

function operationKindLabel(kind: OperationKind): string {
  switch (kind) {
    case 'plasma_profile': return translate('cam.plasma.title')
    case 'pocket': return translate('booklet.operation.pocket')
    case 'v_carve': return translate('booklet.operation.vCarve')
    case 'v_carve_medial': return translate('booklet.operation.vCarveMedial')
    case 'edge_route_inside': return translate('booklet.operation.insideEdgeRoute')
    case 'edge_route_outside': return translate('booklet.operation.outsideEdgeRoute')
    case 'surface_clean': return translate('booklet.operation.surfaceClean')
    case 'rotary_rough': return translate('cam.opLabel.rotaryRough')
    case 'rotary_finish': return translate('cam.opLabel.rotaryFinish')
    case 'rough_surface': return translate('booklet.operation.roughSurface')
    case 'finish_surface': return translate('booklet.operation.finishSurface')
    case 'finish_surface_cleanup': return translate('booklet.operation.finishSurfaceCleanup')
    case 'follow_line': return translate('booklet.operation.followLine')
    case 'drilling': return translate('booklet.operation.drilling')
    case 'chamfer': return translate('cam.opLabel.chamfer')
    case 'fluting': return translate('cam.opLabel.fluting')
    case 'inlay': return translate('cam.opLabel.inlay')
    case 'texture': return translate('cam.opLabel.texture')
    case 'prism': return translate('cam.opLabel.prism')
    case 'moulding': return translate('cam.opLabel.moulding')
    case 'quick_engrave': return translate('cam.opLabel.quickEngrave')
  }
}

function fluteRampKey(operation: Operation) {
  if (operation.fluteRamp === 'full') return 'cam.flute.rampFull' as const
  return operation.fluteRamp === 'start' ? 'cam.flute.rampStart' as const : 'cam.flute.rampStartEnd' as const
}

function chamferSideKey(operation: Operation) {
  if (operation.chamferSide === 'inside') return 'cam.chamfer.sideInside' as const
  return operation.chamferSide === 'outside' ? 'cam.chamfer.sideOutside' as const : 'cam.chamfer.sideAuto' as const
}

function operationPassLabel(pass: OperationPass): string {
  return pass === 'finish' ? translate('booklet.pass.finish') : translate('booklet.pass.rough')
}

function cutDirectionLabel(direction: NonNullable<Operation['cutDirection']>): string {
  return direction === 'climb' ? translate('booklet.cutDirection.climb') : translate('booklet.cutDirection.conventional')
}

function machiningOrderLabel(order: NonNullable<Operation['machiningOrder']>): string {
  return order === 'feature_first' ? translate('booklet.machiningOrder.featureFirst') : translate('booklet.machiningOrder.levelFirst')
}

function entryStrategyLabel(strategy: 'helix' | 'ramp'): string {
  return strategy === 'helix'
    ? translate('booklet.entryStrategy.helix')
    : translate('booklet.entryStrategy.ramp')
}

function edgeStrategyLabel(strategy: NonNullable<Operation['edgeStrategy']>): string {
  return strategy === 'trochoidal'
    ? translate('booklet.edgeStrategy.trochoidal')
    : translate('booklet.edgeStrategy.contour')
}

function operationSupportsCutDirection(kind: OperationKind): boolean {
  return (
    kind === 'pocket'
    || kind === 'edge_route_inside'
    || kind === 'edge_route_outside'
    || kind === 'v_carve'
    || kind === 'surface_clean'
    || kind === 'rough_surface'
    || kind === 'finish_surface'
    || kind === 'finish_surface_cleanup'
    || kind === 'chamfer'
    || kind === 'inlay'
    || kind === 'prism'
    || kind === 'quick_engrave'
  )
}

function operationSupportsMachiningOrder(operation: Operation): boolean {
  // Which clearing kinds offer machining order is CLEARING_CONTROL_SUPPORT's
  // call (#616). The edge routes are not clearing kinds; their half stays
  // inline, outside #614's scope.
  return clearingControlApplies(operation.kind, 'machiningOrder')
    || operation.kind === 'edge_route_inside'
    || operation.kind === 'edge_route_outside'
}

/**
 * The style is printed with its material cost spelled out, not as a bare word.
 *
 * A T-bone removes about 2.3× what a dogbone does and slots a full cutter radius
 * into one wall — that is the style's defining trade-off rather than a surprise,
 * so whoever reads the booklet at the machine sees it alongside the setting.
 */
function cornerReliefLabel(style: Exclude<CornerReliefStyle, 'none'>): string {
  if (style === 't_bone') return translate('booklet.cornerRelief.tBone')
  if (style === 'longest_edge') return translate('booklet.cornerRelief.longestEdge')
  return translate('booklet.cornerRelief.dogbone')
}

function operationUsesCornerRelief(operation: Operation): boolean {
  // Same split as machining order: the table owns the clearing kinds (#616),
  // the edge routes stay inline.
  return (
    clearingControlApplies(operation.kind, 'cornerRelief')
    || operation.kind === 'edge_route_inside'
    || operation.kind === 'edge_route_outside'
  )
}

function operationUsesRoundOutsideCorners(operation: Operation): boolean {
  return (
    clearingControlApplies(operation.kind, 'roundOutsideCorners')
    || operation.kind === 'edge_route_outside'
  )
}

function targetSummary(project: Project, operation: Operation): string {
  if (operation.target.source === 'stock') {
    return translate('booklet.target.stock')
  }

  return targetFeatureNames(project, operation).join(', ')
}

function targetFeatureNames(project: Project, operation: Operation): string[] {
  const { target } = operation
  if (target.source === 'stock') {
    return [translate('booklet.target.stock')]
  }

  // A through cut or a model reached from the other face is said to be, not
  // listed as if it were drawn on this one (issue #946).
  const crossFace = new Set(crossFaceTargetIds(project, operation))
  return target.featureIds.map((id) => {
    const name = project.features.find((feature) => feature.id === id)?.name
    if (name === undefined) return translate('booklet.target.missingFeature', { id })
    return crossFace.has(id) ? translate('booklet.target.crossFace', { name }) : name
  })
}

/**
 * The setup an operation is cut in, for a project that has more than one
 * (issue #946), or for a Top/Bottom face of a rotary bar project, whose
 * operator sets A by hand (#1054 slice 2). A booklet is read at the machine,
 * so it says which program this is, how the stock must be turned and which A
 * to set before any setting.
 */
function setupRows(project: Project, operation: Operation): OperationBookletRow[] {
  if (!projectExportsPerSetup(project) && !manualIndexingApplies(project)) return []
  // An operation without a setup reads as the first one, exactly as export
  // places it.
  const setup = setupForOperation(project, operation) ?? project.setups?.[0] ?? null
  if (!setup) return []

  const turned = setupFace(setup)
  const rows: OperationBookletRow[] = [
    {
      label: translate('booklet.label.setup'),
      value: `${formatProgramNumber(setupProgramNumber(project, setup.id))} · ${setup.name}`,
    },
    {
      label: translate('booklet.label.setupTurn'),
      value: turned === 'top'
        ? translate('booklet.value.setupTop')
        : turned === 'around'
          // The bar is not turned for an Around setup — it sits in the chuck
          // and the program wraps around it — so it is never a flip (#395).
          ? translate('booklet.value.setupAround', { axis: setup.orientation.axis.toUpperCase() })
          : translate('booklet.value.setupBottom', { axis: setup.orientation.axis.toUpperCase() }),
    },
    // The manual A angle, on the faces of a rotary bar whose operator does
    // the indexing (#1054 slice 2). Around has its own zeroing instruction in
    // the program, so it is not given this one.
    ...(setupStatesManualIndexing(project, setup)
      ? [{
        label: translate('booklet.label.indexing'),
        value: turned === 'bottom'
          ? translate('booklet.value.indexingBottom')
          : translate('booklet.value.indexingTop'),
      }]
      : []),
    {
      label: translate('booklet.label.registration'),
      value: setup.registration.length === 0
        ? translate('booklet.value.registrationNone')
        : setup.registration.map((reference) => {
          const kind = translate(`booklet.registration.${reference.kind}`)
          if (reference.target.type !== 'feature') return kind
          const featureId = reference.target.featureId
          const name = project.features.find((feature) => feature.id === featureId)?.name
          return name === undefined ? kind : `${kind} ${name}`
        }).join(', '),
    },
  ]
  const notes = setup.notes.split(/\r?\n/).map((line) => line.trim()).filter((line) => line.length > 0).join(' ')
  if (notes.length > 0) rows.push({ label: translate('booklet.label.setupNotes'), value: notes })
  return rows
}

function lengthWithUnits(value: number, units: Units): string {
  return `${formatLength(value, units)} ${units === 'inch' ? 'in' : 'mm'}`
}

function travelDistanceWithUnits(value: number, units: Units): string {
  return `${formatLength(value, units, { maximumFractionDigits: 2 })} ${units === 'inch' ? 'in' : 'mm'}`
}

function pad2(value: number): string {
  return String(value).padStart(2, '0')
}

function generatedTimestamp(date: Date): string {
  const timezoneOffsetMinutes = -date.getTimezoneOffset()
  const offsetSign = timezoneOffsetMinutes >= 0 ? '+' : '-'
  const absOffsetMinutes = Math.abs(timezoneOffsetMinutes)
  const offsetHours = Math.floor(absOffsetMinutes / 60)
  const offsetMinutes = absOffsetMinutes % 60
  return [
    `${date.getFullYear()}-${pad2(date.getMonth() + 1)}-${pad2(date.getDate())}`,
    `${pad2(date.getHours())}:${pad2(date.getMinutes())}`,
    `UTC${offsetSign}${pad2(offsetHours)}:${pad2(offsetMinutes)}`,
  ].join(' ')
}

function formatNumber(value: number, maximumFractionDigits = 3): string {
  return value.toFixed(maximumFractionDigits).replace(/(\.\d*?[1-9])0+$/u, '$1').replace(/\.0+$/u, '')
}

function feedWithUnits(value: number, units: Units): string {
  return `${lengthWithUnits(value, units)}/min`
}

function distance3d(from: { x: number; y: number; z: number }, to: { x: number; y: number; z: number }): number {
  return Math.hypot(to.x - from.x, to.y - from.y, to.z - from.z)
}

function durationLabel(seconds: number): string {
  if (!Number.isFinite(seconds) || seconds < 0) return translate('booklet.value.unavailable')
  if (seconds < 60) return translate('booklet.duration.seconds', { seconds: formatNumber(seconds, 1) })

  const roundedSeconds = Math.round(seconds)
  const hours = Math.floor(roundedSeconds / 3600)
  const minutes = Math.floor((roundedSeconds % 3600) / 60)
  const remainingSeconds = roundedSeconds % 60

  if (hours > 0) {
    return translate('booklet.duration.hoursMinutesSeconds', { hours, minutes, seconds: remainingSeconds })
  }
  return translate('booklet.duration.minutesSeconds', { minutes, seconds: remainingSeconds })
}

function feedControlledTimeSeconds(
  toolpath: ToolpathResult,
  operation: Operation,
  tool: NormalizedTool | null,
): { seconds: number | null; feedDistance: number; rapidDistance: number } {
  let seconds = 0
  let feedDistance = 0
  let rapidDistance = 0
  let hasInvalidFeed = false
  const toolDefaults = tool ?? { defaultFeed: 0, defaultPlungeFeed: 0 }

  for (const move of toolpath.moves) {
    const distance = distance3d(move.from, move.to)
    switch (move.kind) {
      case 'cut':
      case 'lead_in':
      case 'lead_out': {
        feedDistance += distance
        const cutFeed = operation.feed || toolDefaults.defaultFeed
        const feed = effectiveFeed(move.kind, move.feedScale, cutFeed, 0)
        if (feed > 0) {
          seconds += (distance / feed) * 60
        } else {
          hasInvalidFeed = true
        }
        break
      }
      case 'plunge': {
        feedDistance += distance
        const plungeEffective = effectiveFeed('plunge', undefined, 0, operation.plungeFeed || toolDefaults.defaultPlungeFeed)
        if (plungeEffective > 0) {
          seconds += (distance / plungeEffective) * 60
        } else {
          hasInvalidFeed = true
        }
        break
      }
      case 'rapid':
        rapidDistance += distance
        break
    }
  }

  return {
    seconds: hasInvalidFeed ? null : seconds,
    feedDistance,
    rapidDistance,
  }
}

/**
 * The machine's own rapid speeds, or null when a rapid time would be a guess:
 * the machine does not state both, or a rapid turns the bar, which has no
 * stated speed (#642).
 */
function statedRapidSpeeds(project: Project, toolpath: ToolpathResult | null): RapidSpeeds | null {
  const machine = getActiveMachineDefinition(project)
  if (!statesRapidSpeeds(machine)) return null
  const turnsBar = toolpath?.moves.some((move) => move.kind === 'rapid' && (move.from.a ?? 0) !== (move.to.a ?? 0))
  return turnsBar ? null : resolveRapidSpeeds(machine, project.meta.units)
}

/** The time row: feed and rapids when the machine states its speeds, else feed only. */
function timeRow(toolpath: ToolpathResult, feedSeconds: number | null, rapidSpeeds: RapidSpeeds | null): OperationBookletRow {
  if (feedSeconds === null || !rapidSpeeds) {
    return {
      label: translate('booklet.label.estimatedFeedTime'),
      value: feedSeconds === null
        ? translate('booklet.value.unavailableInvalidFeed')
        : translate('booklet.value.estimatedFeedTime', { duration: durationLabel(feedSeconds) }),
    }
  }
  const rapidSeconds = toolpath.moves.reduce(
    (sum, move) => move.kind === 'rapid' ? sum + rapidMoveSeconds(move.from, move.to, rapidSpeeds) : sum,
    0,
  )
  return {
    label: translate('booklet.label.estimatedTime'),
    value: translate('booklet.value.estimatedTime', {
      duration: durationLabel(feedSeconds + rapidSeconds),
      feed: durationLabel(feedSeconds),
      rapid: durationLabel(rapidSeconds),
    }),
  }
}

function toolRows(tool: NormalizedTool | null, units: Units, projectTool: Tool | null = null): OperationBookletRow[] {
  if (!tool) {
    return [{ label: translate('booklet.label.tool'), value: translate('booklet.value.noToolSelected') }]
  }

  const taperedTipRadius = tool.type === 'tapered_ball_endmill' && projectTool?.type === 'tapered_ball_endmill'
    && projectTool.tipRadius !== undefined
    ? convertLength(projectTool.tipRadius, projectTool.units, units)
    : undefined
  const taperedAngle = tool.type === 'tapered_ball_endmill' && projectTool?.type === 'tapered_ball_endmill'
    ? projectTool.taperAngle
    : undefined

  return [
    { label: translate('booklet.label.name'), value: tool.name },
    { label: translate('booklet.label.type'), value: tool.type.replace(/_/g, ' ') },
    { label: translate('booklet.label.diameter'), value: lengthWithUnits(tool.diameter, units) },
    ...(taperedTipRadius !== undefined
      ? [{ label: translate('cam.tool.tipRadius'), value: lengthWithUnits(taperedTipRadius, units) }]
      : []),
    ...(taperedAngle !== undefined
      ? [{ label: translate('cam.tool.taperAngle'), value: `${formatNumber(taperedAngle, 2)} deg` }]
      : []),
    ...(tool.type === 'tapered_ball_endmill' && tool.cuttingLength !== undefined
      ? [{ label: translate('cam.tool.cuttingLength'), value: lengthWithUnits(tool.cuttingLength, units) }]
      : []),
    ...(tool.vBitAngle ? [{ label: translate('booklet.label.vBitAngle'), value: `${formatNumber(tool.vBitAngle, 2)} deg` }] : []),
    { label: translate('booklet.label.flutes'), value: String(tool.flutes) },
    { label: translate('booklet.label.material'), value: tool.material },
    { label: translate('booklet.label.maxCutDepth'), value: lengthWithUnits(tool.maxCutDepth, units) },
  ]
}

function originZSummary(project: Project): string {
  return lengthWithUnits(project.origin.z, project.meta.units)
}

function stockSizeSummary(project: Project): string {
  const bounds = getStockBounds(project.stock)
  const units = project.meta.units
  const width = bounds.maxX - bounds.minX
  const height = bounds.maxY - bounds.minY
  return `${lengthWithUnits(width, units)} x ${lengthWithUnits(height, units)} x ${lengthWithUnits(project.stock.thickness, units)}`
}

type LengthRow = (label: Parameters<typeof translate>[0], value: number) => OperationBookletRow

const ENGRAVE_STRATEGY_KEYS = {
  outline: 'cam.engrave.outline', offset: 'cam.engrave.offset', lines: 'cam.engrave.lines', crosshatch: 'cam.engrave.crosshatch',
} as const

function decorativeCutRows({ kind, carveDepth, texture, moulding, engrave }: Operation, length: LengthRow): OperationBookletRow[] {
  const percent = (label: Parameters<typeof translate>[0], share: number) => ({ label: translate(label), value: `${formatNumber(share * 100, 0)}%` })
  const enabled = (label: Parameters<typeof translate>[0], on: boolean) => (on ? [{ label: translate(label), value: translate('booklet.value.enabled') }] : [])
  if (kind === 'moulding') {
    if (!moulding) return []
    return [
      length('cam.moulding.allowance', moulding.allowance),
      ...enabled('cam.moulding.cutFlatRegions', moulding.cutFlatRegions),
      ...enabled('cam.moulding.sharpCorners', moulding.sharpCorners),
    ]
  }
  const depth = length('booklet.label.carveDepth', carveDepth)
  if (texture) {
    return [
      depth,
      percent('cam.texture.minDepth', texture.minDepth),
      ...(texture.pattern ? enabled('cam.texture.pattern', true) : [length('cam.texture.length', texture.length), length('cam.texture.rowSpacing', texture.rowSpacing)]),
    ]
  }
  if (!engrave) return [depth]
  return [
    depth,
    { label: translate('cam.engrave.strategy'), value: translate(ENGRAVE_STRATEGY_KEYS[engrave.strategy]) },
    ...(engrave.strategy === 'outline' ? [] : [length('cam.engrave.spacing', engrave.spacing)]),
    { label: translate('cam.engrave.passes'), value: String(engrave.passes) },
    ...enabled('cam.engrave.spring', engrave.spring),
  ]
}

function signCutRows(operation: Operation, tool: NormalizedTool | null, units: Units): OperationBookletRow[] {
  const length = (label: Parameters<typeof translate>[0], value: number) => ({ label: translate(label), value: lengthWithUnits(value, units) })
  if (operation.kind === 'fluting') {
    return [
      length('booklet.label.carveDepth', operation.carveDepth),
      { label: translate('cam.flute.ramp'), value: translate(fluteRampKey(operation)) },
      ...(operation.fluteRamp === 'full' ? [] : [{
        label: translate('cam.flute.rampLength'),
        value: (operation.fluteRampDistance ?? 0) > 0
          ? lengthWithUnits(operation.fluteRampDistance!, units)
          : `${formatNumber(operation.fluteRampPercent ?? DEFAULT_FLUTE_RAMP_PERCENT, 0)}%`,
      }]),
    ]
  }
  if (operation.kind === 'chamfer') {
    return [
      length('cam.chamfer.width', operation.chamferWidth ?? 0),
      { label: translate('cam.chamfer.angle'), value: `${formatNumber(chamferAngle(operation, tool), 2)} deg` },
      { label: translate('cam.chamfer.side'), value: translate(chamferSideKey(operation)) },
      { label: translate('cam.chamfer.line'), value: translate(operation.chamferLineEdge === 'top' ? 'cam.chamfer.lineTop' : 'cam.chamfer.lineBottom') },
    ]
  }
  if (operation.kind !== 'inlay') return decorativeCutRows(operation, length)
  const { inlay } = operation
  if (!inlay) return []
  const { part, style, pocketDepth, plugDepth, surfaceGap, fitGap } = inlay
  return [
    { label: translate('cam.inlay.part'), value: translate(part === 'pocket' ? 'cam.inlay.partPocket' : 'cam.inlay.partPlug') },
    length('cam.inlay.pocketDepth', pocketDepth),
    length(style === 'v_carve' ? 'cam.inlay.plugDepth' : 'cam.inlay.plugCutDepth', plugDepth),
    style === 'v_carve' ? length('cam.inlay.surfaceGap', surfaceGap) : length('cam.inlay.fitGap', fitGap),
    ...(style === 'straight' && (inlay.stepDepth ?? 0) > 0 ? [length('cam.inlay.stepDepth', inlay.stepDepth!), length('cam.inlay.stepWidth', inlay.stepWidth ?? 0)] : []),
  ]
}

function settingRows(operation: Operation, project: Project, tool: NormalizedTool | null): OperationBookletRow[] {
  const units = project.meta.units
  const rows: OperationBookletRow[] = [
    { label: translate('booklet.label.kind'), value: operationKindLabel(operation.kind) },
    { label: translate('booklet.label.pass'), value: operationPassLabel(operation.pass) },
    { label: translate('booklet.label.target'), value: targetSummary(project, operation) },
    { label: translate('booklet.label.feed'), value: feedWithUnits(operation.feed, units) },
    { label: translate('booklet.label.plungeFeed'), value: feedWithUnits(operation.plungeFeed, units) },
    { label: translate('booklet.label.rpm'), value: `${Math.round(operation.rpm)} rpm` },
  ]

  if (operation.kind === 'rotary_rough' || operation.kind === 'rotary_finish') {
    if (operation.kind === 'rotary_rough') rows.push({ label: translate('booklet.label.stepdown'), value: lengthWithUnits(operation.stepdown, units) })
    rows.push({ label: translate('booklet.label.stepover'), value: formatLength(operation.stepover, units, { maximumFractionDigits: 4 }) })
  } else if (operation.kind !== 'follow_line' && operation.kind !== 'drilling' && operation.kind !== 'quick_engrave') {
    rows.push({ label: translate('booklet.label.stepdown'), value: lengthWithUnits(operation.stepdown, units) })
    if (!isTrochoidalEdgeRoughing(operation) && operation.kind !== 'fluting' && operation.kind !== 'texture' && operation.kind !== 'prism' && !(operation.kind === 'chamfer' && tool?.type === 'v_bit')) {
      rows.push({ label: translate('booklet.label.stepover'), value: formatLength(operation.stepover, units, { maximumFractionDigits: 4 }) })
    }
  }

  // A spoilboard overcut is printed whenever one is set, valid or refused: the
  // sheet is read at the machine, and an operation that cuts into the
  // spoilboard must say so before it runs (issue #834). The toolpath's own
  // warning says the rest.
  const overcut = resolveVerticalOvercut(project, operation)
  if (overcut.kind !== 'none') {
    const amount = String(verticalOvercutWarning(project, operation, overcut)?.params?.amount ?? '')
    // Set but not applied (no target cuts through to the stock bottom): the
    // row says so rather than announce a spoilboard cut that does not happen.
    const applied = overcut.kind !== 'ok' || edgeRouteOvercutApplies(project, operation)
    rows.push({
      label: translate('booklet.label.verticalOvercut'),
      value: applied ? amount : translate('booklet.value.verticalOvercutNotApplied', { amount }),
    })
  }

  // Trochoidal Engrave derives its orbit sense from cutDirection, so the
  // booklet must report it even though a direct Engrave has no such setting.
  if (operationSupportsCutDirection(operation.kind) || isTrochoidalCarve(operation)) {
    rows.push({ label: translate('booklet.label.cutDirection'), value: cutDirectionLabel(operation.cutDirection ?? 'conventional') })
  }

  if (operationSupportsMachiningOrder(operation)) {
    rows.push({ label: translate('booklet.label.machiningOrder'), value: machiningOrderLabel(operation.machiningOrder ?? 'level_first') })
  }

  if (canStayDown(operation.kind, tool?.type) && setupForOperation(project, operation)?.kind !== 'around') {
    const retracts = (operation.movesBetweenCuts ?? project.meta.movesBetweenCuts) === 'full_retract'
    rows.push({
      label: translate('booklet.label.movesBetweenCuts'),
      value: translate(retracts ? 'booklet.movesBetweenCuts.fullRetract' : 'booklet.movesBetweenCuts.stayDown'),
    })
  }

  // Neither field is seeded at creation: unset means "follow the tool", and the
  // engine re-derives it on every run. The booklet is read at the machine, so it
  // must print the width that will actually be cut, never a placeholder zero.
  if (isTrochoidalEdgeRoughing(operation)) {
    rows.push(
      { label: translate('booklet.label.edgeStrategy'), value: edgeStrategyLabel('trochoidal') },
      { label: translate('booklet.label.trochoidalCutWidth'), value: lengthWithUnits(operation.trochoidalCutWidth ?? (tool ? tool.diameter * 1.5 : 0), units) },
      { label: translate('booklet.label.trochoidalAdvance'), value: `${formatNumber(operation.trochoidalAdvance ?? 0.1, 3)} × D` },
    )
  }

  // Without these rows the printout reads as a plain Engrave, and whoever runs
  // the job expects a tool-width groove. The cut width IS the channel width, so
  // it is resolved against the tool the same way the panel resolves it — an
  // unset value must print the real 1.5 x D, never 0.
  if (isTrochoidalCarve(operation)) {
    rows.push(
      { label: translate('booklet.label.edgeStrategy'), value: translate('booklet.carveStrategy.trochoidal') },
      { label: translate('booklet.label.trochoidalCutWidth'), value: lengthWithUnits(operation.trochoidalCutWidth ?? (tool ? tool.diameter * 1.5 : 0), units) },
      { label: translate('booklet.label.trochoidalAdvance'), value: `${formatNumber(operation.trochoidalAdvance ?? 0.1, 3)} × D` },
    )
  }

  // How the cutter gets to depth changes what the operator hears and what the
  // job does to the cutter, so a helix or a ramp belongs on the sheet read at
  // the machine. Gated on the engine's own predicates rather than a copy, and
  // printed only when it is NOT the legacy straight plunge — so every sheet for
  // an operation that never chose is unchanged.
  const entryStrategy = supportsEntryStrategy(operation) ? resolvedEntryStrategy(operation) : 'plunge'
  if (entryStrategy !== 'plunge') {
    rows.push({
      label: translate('booklet.label.entryStrategy'),
      value: entryStrategyLabel(entryStrategy),
    })
  }

  // The XY lead changes where the cutter reaches depth and how it meets the
  // first ring, so the sheet has to say when it is on. Gated on the same
  // predicate the generator uses, so the printout can never claim a lead an
  // unsupported pattern would never emit — including a trochoidal edge route,
  // which has no descent onto the wall for a lead to move and so emits none.
  const followSurfaceRough = isFollowSurfaceRough(operation)
  if (supportsXyLead(operation)
    && !isTrochoidalEdgeRoughing(operation)
    && !followSurfaceRough
    && operation.xyLeadStrategy === 'arc') {
    rows.push({
      label: translate('booklet.label.xyLeadStrategy'),
      value: translate('booklet.xyLead.arc'),
    })
  }
  const setLead = isTrochoidalEdgeRoughing(operation) ? null : setLeadOf(operation)
  if (setLead) {
    rows.push({
      label: translate('booklet.label.xyLeadStrategy'),
      value: `${translate(setLead.shape === 'arc' ? 'booklet.xyLead.setArc' : 'booklet.xyLead.setLine')} · ${lengthWithUnits(setLead.length, units)}`,
    })
  }

  if ((operation.roundOutsideCorners ?? false)
    && operationUsesRoundOutsideCorners(operation)
    && !(followSurfaceRough && operation.pocketPattern === 'parallel')) {
    rows.push({ label: translate('booklet.label.roundOutsideCorners'), value: translate('booklet.value.enabled') })
  }

  if ((operation.roundLinkCorners ?? false)
    && usesTangentLinks(operation.kind, operation.pocketPattern)
    && !followSurfaceRough) {
    rows.push({ label: translate('booklet.label.roundLinkCorners'), value: translate('booklet.value.enabled') })
  }

  // Only meaningful alongside rounded corners, and it changes the wall the job
  // leaves, so it belongs on the sheet whenever it is on. The kind gate reads
  // the declaration (#616), so surface_clean -- which the engine honours --
  // prints the row too.
  if ((operation.cleanWallCorners ?? false)
    && (operation.roundOutsideCorners ?? false)
    && !followSurfaceRough
    && clearingControlApplies(operation.kind, 'cleanWallCorners')) {
    rows.push({ label: translate('booklet.label.cleanWallCorners'), value: translate('booklet.value.enabled') })
  }

  const cornerRelief = operation.cornerRelief ?? 'none'
  if (cornerRelief !== 'none' && operationUsesCornerRelief(operation)) {
    rows.push({ label: translate('booklet.label.cornerRelief'), value: cornerReliefLabel(cornerRelief) })
  }

  // The pattern and raster-angle rows print for every kind that renders the
  // pattern control (#618). The inline four-kind list this replaces was an
  // exact duplicate of takesPocketPattern that predated both pattern issues;
  // rough_surface's absence from it would have printed a pattern-driven
  // operation with no pattern on its sheet.
  if (takesPocketPattern(operation.kind)) {
    rows.push(
      { label: translate('booklet.label.pattern'), value: operation.pocketPattern },
      { label: translate('booklet.label.pocketAngle'), value: `${formatNumber(operation.pocketAngle, 2)} deg` },
    )
  }

  if (operation.kind === 'v_carve_medial' && operation.clearFlatAreas) {
    rows.push({ label: translate('cam.operation.clearFlatAreas'), value: translate('booklet.value.enabled') })
  }

  if (takesSelectedShapesOnly(operation.kind) && operation.selectedShapesOnly) {
    rows.push({ label: translate('cam.operation.selectedShapesOnly'), value: translate('booklet.value.enabled') })
  }

  if (followSurfaceRough) {
    rows.push({ label: translate('cam.operation.followModelSurface'), value: translate('booklet.value.enabled') })
  }

  // Both rows read the declaration (#616). surface_clean getting the control
  // and the behaviour but no row at the machine was the one disagreement this
  // issue deliberately fixes: its feed-reduction rows start printing here.
  if (clearingControlApplies(operation.kind, 'slotFeed') && (operation.pocketSlotFeedPercent ?? 100) < 100) {
    rows.push({ label: translate('booklet.label.slotFeed'), value: translate('booklet.value.slotFeed', { percent: formatNumber(operation.pocketSlotFeedPercent ?? 100, 0) }) })
  }

  if (clearingControlApplies(operation.kind, 'engagementMode') && (operation.pocketFeedReduction ?? 'slots_only') !== 'slots_only') {
    rows.push({ label: translate('booklet.label.engagementMode'), value: translate('booklet.engagementMode.engagementFeed') })
  }

  if (operation.kind === 'drilling') {
    rows.push(
      { label: translate('booklet.label.drillType'), value: operation.drillType ?? 'simple' },
      { label: translate('booklet.label.peckDepth'), value: lengthWithUnits(operation.peckDepth ?? 0, units) },
      { label: translate('booklet.label.dwellTime'), value: `${formatNumber(operation.dwellTime ?? 0, 3)} s` },
      // The stored distance is what the operator measures against the material;
      // a missing field retracts by the engine's default offset, not zero.
      { label: translate('booklet.label.retractHeight'), value: lengthWithUnits(operation.retractHeight ?? defaultRetractOffset(units), units) },
    )
    // The setup sheet has to carry the dimension the operator measures — the
    // mouth diameter — plus the depth the machine will actually plunge, which is
    // derived from the fitted V-bit and so is not visible in any stored setting.
    if (operation.drillType === 'countersink') {
      const mouthDiameter = operation.countersinkDiameter ?? 0
      const depth = tool?.type === 'v_bit' && tool.vBitAngle !== null
        ? countersinkTipDepth(mouthDiameter, tool.vBitAngle)
        : null
      rows.push(
        { label: translate('booklet.label.countersinkDiameter'), value: lengthWithUnits(mouthDiameter, units) },
        { label: translate('booklet.label.countersinkDepth'), value: depth === null ? '—' : lengthWithUnits(depth, units) },
      )
    }
  }

  if (operation.kind === 'follow_line') {
    rows.push({ label: translate('booklet.label.carveDepth'), value: lengthWithUnits(operation.carveDepth, units) })
  }

  if (operation.kind === 'rotary_rough' || operation.kind === 'rotary_finish') {
    rows.push(
      { label: translate('cam.operation.stockToLeaveRadial'), value: lengthWithUnits(operation.stockToLeaveRadial, units) },
      // Which way the passes travel round the bar (#1045 slice B). Missing reads
      // as 'along', the motion every saved rotary operation was cut with.
      {
        label: translate('cam.rotary.passes'),
        value: translate(operation.rotaryPassDirection === 'around' ? 'cam.rotary.passAround' : 'cam.rotary.passAlong'),
      },
      // #1237: only an around pass offers the helix, and the sheet names it only
      // when it is on, as it does every other opt-in path setting.
      ...(operation.rotaryPassDirection === 'around' && operation.rotaryContinuousHelix === true
        ? [{ label: translate('cam.rotary.continuousHelix'), value: translate('booklet.value.enabled') }]
        : []),
      { label: translate('cam.rotary.chuckSupport'), value: lengthWithUnits(operation.rotaryChuckSupport ?? 0, units) },
      { label: translate('cam.rotary.tailSupport'), value: lengthWithUnits(operation.rotaryTailSupport ?? 0, units) },
    )
  } else if (isSignCutKind(operation.kind)) {
    rows.push(...signCutRows(operation, tool, units))
  } else if (operation.kind !== 'follow_line' && operation.kind !== 'drilling') {
    rows.push(
      { label: translate('booklet.label.stockToLeaveRadial'), value: lengthWithUnits(operation.stockToLeaveRadial, units) },
      { label: translate('booklet.label.stockToLeaveAxial'), value: lengthWithUnits(operation.stockToLeaveAxial, units) },
    )
  }

  return rows
}

function statsRows(toolpath: ToolpathResult | null, operation: Operation, units: Units, tool: NormalizedTool | null, rapidSpeeds: RapidSpeeds | null): OperationBookletRow[] {
  if (!toolpath) {
    return [{ label: translate('booklet.label.toolpath'), value: translate('booklet.value.notGenerated') }]
  }

  const cutMoves = toolpath.moves.filter((move) => move.kind === 'cut' || move.kind === 'lead_in' || move.kind === 'lead_out').length
  const rapidMoves = toolpath.moves.filter((move) => move.kind === 'rapid').length
  const plungeMoves = toolpath.moves.filter((move) => move.kind === 'plunge').length
  const timeEstimate = feedControlledTimeSeconds(toolpath, operation, tool)
  const rows: OperationBookletRow[] = [
    { label: translate('booklet.label.moves'), value: String(toolpath.moves.length) },
    { label: translate('booklet.label.cutMoves'), value: String(cutMoves) },
    { label: translate('booklet.label.rapidMoves'), value: String(rapidMoves) },
    { label: translate('booklet.label.plungeMoves'), value: String(plungeMoves) },
    timeRow(toolpath, timeEstimate.seconds, rapidSpeeds),
    {
      label: translate('booklet.label.feedTravel'),
      value: translate('booklet.value.feedTravel', { distance: travelDistanceWithUnits(timeEstimate.feedDistance, units) }),
    },
    {
      label: translate('booklet.label.rapidTravel'),
      // The note says the speed is unknown here, which stated speeds make untrue.
      value: rapidSpeeds
        ? travelDistanceWithUnits(timeEstimate.rapidDistance, units)
        : translate('booklet.value.rapidTravel', { distance: travelDistanceWithUnits(timeEstimate.rapidDistance, units) }),
    },
  ]

  if (toolpath.bounds) {
    rows.push(
      { label: translate('booklet.label.topZ'), value: lengthWithUnits(toolpath.bounds.maxZ, units) },
      { label: translate('booklet.label.bottomZ'), value: lengthWithUnits(toolpath.bounds.minZ, units) },
    )
  }

  return rows
}

function reportWarnings(tool: NormalizedTool | null, toolpath: ToolpathResult | null): string[] {
  const warnings = toolpathWarningTexts(toolpath?.warnings ?? [])
  if (!tool) {
    warnings.unshift(translate('warnings.bookletNoTool'))
  }
  if (!toolpath) {
    warnings.unshift(translate('warnings.bookletNoToolpath'))
  }
  return warnings
}

export function buildOperationBookletReport(input: OperationBookletInput): OperationBookletReport {
  const generatedAt = input.generatedAt ?? new Date()
  const tool = input.tool?.type === 'plasma' ? null : input.tool
  // Heights are reported as the machine runs them in the operation's setup —
  // up from the bed, cutter coming down — not in stock space, where a Bottom
  // operation's clearance is below zero. Top passes through untouched.
  const toolpath = input.toolpath
    ? toolpathInSetupFrame(input.toolpath, setupFrameForOperation(input.project, input.operation))
    : input.toolpath
  const projectTool = input.operation.toolRef
    ? input.project.tools.find((candidate) => candidate.id === input.operation.toolRef) ?? null
    : null
  return {
    projectName: input.project.meta.name,
    operationName: input.operation.name,
    operationDescription: input.operation.description ?? '',
    generatedDate: generatedTimestamp(generatedAt),
    units: input.project.meta.units === 'inch' ? translate('booklet.units.inch') : translate('booklet.units.millimeter'),
    originZSummary: originZSummary(input.project),
    stockSizeSummary: stockSizeSummary(input.project),
    targetSummary: targetSummary(input.project, input.operation),
    targetFeatureNames: targetFeatureNames(input.project, input.operation),
    setupRows: setupRows(input.project, input.operation),
    toolRows: toolRows(tool, input.project.meta.units, projectTool),
    settingRows: settingRows(input.operation, input.project, tool),
    warnings: reportWarnings(tool, toolpath),
    toolpathStats: statsRows(toolpath, input.operation, input.project.meta.units, tool, statedRapidSpeeds(input.project, toolpath)),
  }
}
