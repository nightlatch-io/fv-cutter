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
import { featureHasClosedGeometry } from '../../text'
import { defaultOperationForTarget } from '../../store/helpers/operationDefaults'
import { rectProfile, type FeatureFolder, type Operation, type OperationKind, type Project, type SketchFeature, type Stock, type Tool } from '../../types/project'
import type { Units } from '../../utils/units'
import { inferNestedSolidOperation, type SolidNestingProfile } from '../classifier'
import type { ProjectConversionFinding } from '../projectImporters'
import type { VectricSetting, VectricToolpath, VectricToolRecord } from './toolpaths'

type CutRole = 'line' | 'add' | 'subtract'

interface CutSettings {
  kind: OperationKind
  /** Below the stock surface, in inches. */
  startDepth: number
  cutDepth: number
  patch: Partial<Operation>
  omitted: boolean
}

interface PlannedOperation {
  name: string
  kind: OperationKind
  featureIds: string[]
  bottom: boolean
  tool: VectricToolRecord | null
  patch: Partial<Operation>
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

const round = (value: number): number => Number(value.toFixed(6))

/** Reads the settings of one dialog page; `_ppdInMM` and its siblings give the unit of that page's lengths. */
function settingsPage(settings: ReadonlyMap<string, VectricSetting>, prefix: string) {
  const toInch = settings.get(`${prefix}InMM`) === true ? 1 / 25.4 : 1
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

function has(settings: ReadonlyMap<string, VectricSetting>, prefix: string): boolean {
  return settings.has(`${prefix}CutDepth`) || settings.has(`${prefix}FlatDepth`)
}

function profileKind(toolpath: VectricToolpath): OperationKind | null {
  if (/^profile outside$/i.test(toolpath.type)) return 'edge_route_outside'
  if (/^profile inside$/i.test(toolpath.type)) return 'edge_route_inside'
  if (/^profile on$/i.test(toolpath.type)) return 'follow_line'
  return null
}

/** Null when FV cutter cannot import this kind of toolpath. */
function cutSettings(toolpath: VectricToolpath, stockThicknessIn: number, unitScale: number): CutSettings | null {
  const { settings } = toolpath
  // A V-carve also saves the pocket page, for its flat areas, so test it first.
  if (has(settings, '_vcpd')) {
    const page = settingsPage(settings, '_vcpd')
    const startDepth = page.inches('StartDepth')
    const cutDepth = page.flag('DoFlatBottom') ? page.inches('FlatDepth') : stockThicknessIn - startDepth
    return {
      kind: 'v_carve_medial',
      startDepth,
      cutDepth,
      patch: { maxCarveDepth: round(cutDepth * unitScale), clearFlatAreas: page.flag('DoFlatBottom') },
      omitted: page.flag('ProjectToolpath'),
    }
  }

  const kind = has(settings, '_ppd') ? profileKind(toolpath) : null
  if (has(settings, '_ppd') && !kind) return null
  if (!kind && !has(settings, '_pkpd')) return null

  const page = settingsPage(settings, kind ? '_ppd' : '_pkpd')
  const startDepth = page.inches('StartDepth')
  const cutDepth = page.inches('CutDepth')
  const passes = settingsPage(settings, '_mctdd').number('NumPasses')
  const ramp = settingsPage(settings, '_mcrd')
  const lead = settingsPage(settings, '_mcld')
  const allowance = page.inches('Allowance')
  const patch: Partial<Operation> = {
    cutDirection: page.number('CutDirection') === 0 ? 'climb' : 'conventional',
  }
  const stepIn = passes >= 1 ? cutDepth / passes : 0
  if (stepIn > 0) patch.stepdown = round(stepIn * unitScale)
  let omitted = page.flag('ProjectToolpath') || lead.flag('DoRamping') || lead.flag('DoLeadOut')

  if (kind === 'follow_line') {
    patch.carveDepth = round(cutDepth * unitScale)
    patch.maxCarveDepth = patch.carveDepth
    omitted ||= allowance !== 0
  } else {
    if (allowance >= 0) patch.stockToLeaveRadial = round(allowance * unitScale)
    else omitted = true
  }
  if (kind === 'edge_route_inside' || kind === 'edge_route_outside') {
    patch.entryStrategy = 'plunge'
    if (ramp.flag('DoRamping')) {
      // Constraint 0 is a ramp of fixed length, otherwise of fixed angle.
      const angle = ramp.number('RampingConstraint') === 0 && ramp.inches('RampingDistance') > 0 && stepIn > 0
        ? (Math.atan(stepIn / ramp.inches('RampingDistance')) * 180) / Math.PI
        : ramp.number('RampingAngle')
      if (angle > 0) {
        patch.entryStrategy = 'ramp'
        patch.entryRampAngle = Number(Math.min(45, Math.max(0.1, angle)).toFixed(2))
      }
    }
  } else if (kind === null) {
    patch.pocketPattern = page.flag('DoRaster') ? 'parallel' : 'offset'
    patch.pocketAngle = page.flag('DoRaster') ? page.number('RasterAngle') : 0
  } else if (ramp.flag('DoRamping')) {
    omitted = true
  }
  return { kind: kind ?? 'pocket', startDepth, cutDepth, patch, omitted }
}

function neededRole(kind: OperationKind): CutRole {
  if (kind === 'edge_route_outside') return 'add'
  if (kind === 'edge_route_inside' || kind === 'pocket') return 'subtract'
  return 'line'
}

export function planVectricToolpaths(params: {
  toolpaths: readonly VectricToolpath[]
  features: readonly SketchFeature[]
  featureIdsByEntity: ReadonlyMap<string, readonly string[]>
  stock: Stock
  /** Inches to project units. */
  unitScale: number
  idCounters: { folderSeq: number; featureSeq: number }
}): VectricToolpathPlan {
  const { toolpaths, featureIdsByEntity, stock, unitScale, idCounters } = params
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

  for (const toolpath of toolpaths) {
    const { name } = toolpath
    const ids = [...new Set(toolpath.entityGuids.flatMap((guid) => featureIdsByEntity.get(guid) ?? []))]
    // Shapes of another sheet: that toolpath belongs to the other sheet.
    if (toolpath.entityGuids.length > 0 && ids.length === 0) continue

    const cut = cutSettings(toolpath, stock.thickness / unitScale, unitScale)
    if (!cut) {
      report('toolpath-unsupported', { name, type: toolpath.type }, 'unsupported')
      continue
    }
    const targets = ids.map((id) => byId.get(id)!)
      .filter((feature) => cut.kind === 'follow_line' || featureHasClosedGeometry(feature))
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
    const patch = { ...cut.patch }
    const overcut = round(end - stock.thickness)
    if (overcut > 0) {
      const isEdge = cut.kind === 'edge_route_inside' || cut.kind === 'edge_route_outside'
      if (isEdge && overcut <= MAX_SPOILBOARD_CUT_IN * unitScale) {
        patch.verticalOvercut = overcut
        spoilboardDepth = Math.max(spoilboardDepth, overcut)
      } else {
        if (patch.carveDepth !== undefined) patch.carveDepth = patch.maxCarveDepth = round(stock.thickness - start)
        report('toolpath-depth-limited', { name })
      }
    }
    const depth = Math.min(end, stock.thickness)
    const zTop = bottom ? depth : round(stock.thickness - start)
    const zBottom = bottom ? start : round(stock.thickness - depth)

    // Nested pocket shapes alternate between cleared and standing, as in Vectric.
    const role = neededRole(cut.kind)
    const roles = new Map<string, CutRole>(targets.map((feature) => [feature.id, role]))
    if (cut.kind === 'pocket') {
      const outer: SolidNestingProfile[] = []
      const bySize = targets.map((feature) => ({ feature, area: profileExtent(feature) })).sort((a, b) => b.area - a.area)
      for (const { feature } of bySize) {
        // The helper starts at 'add' for an outermost shape; a pocket starts by cutting.
        const operation = inferNestedSolidOperation(feature.sketch.profile, outer)
        outer.push({ profile: feature.sketch.profile, operation })
        roles.set(feature.id, operation === 'add' ? 'subtract' : 'add')
      }
    }

    let copyFolderId: string | null = null
    const targetIds: string[] = []
    for (const source of targets) {
      const wanted = roles.get(source.id)!
      let feature = source
      if (!claimed.has(source.id)) {
        feature.operation = wanted
        feature.z_top = zTop
        feature.z_bottom = zBottom
      } else if (wanted === 'line' && source.z_top === zTop && source.z_bottom === zBottom && source.operation === 'line') {
        // Same shape, same cut range: share it.
      } else {
        // One shape cannot be, say, engraved and cut out, so this toolpath gets a copy.
        if (!copyFolderId) {
          idCounters.folderSeq += 1
          copyFolderId = `fd${String(idCounters.folderSeq).padStart(4, '0')}`
          folders.push({ id: copyFolderId, name, section: 'features', collapsed: true, grouped: false })
        }
        idCounters.featureSeq += 1
        feature = {
          ...source,
          id: `f${String(idCounters.featureSeq).padStart(4, '0')}`,
          name: `${source.name} (${name})`,
          folderId: copyFolderId,
          operation: wanted,
          z_top: zTop,
          z_bottom: zBottom,
        }
        features.push(feature)
        byId.set(feature.id, feature)
      }
      claimed.add(feature.id)
      if (cut.kind === 'pocket' && wanted === 'add') islandIds.add(feature.id)
      if (wanted === role) targetIds.push(feature.id)
    }

    const tool = toolpath.tool?.shape && toolpath.tool.feed !== null ? toolpath.tool : null
    if (!tool) report('toolpath-tool-missing', { name })
    if (toolpath.extraTools.length > 0) report('toolpath-extra-tool', { name })
    if (cut.omitted) report('toolpath-settings-omitted', { name })
    operations.push({ name, kind: cut.kind, featureIds: targetIds, bottom, tool, patch })
    converted.push(name)
  }

  // Solids apply in order: whole parts first, then cuts from large to small, so a
  // part never refills a pocket and an island always follows the pocket around it.
  if (features.some(({ operation }) => operation === 'subtract')) {
    const isPart = ({ id, operation }: SketchFeature) => operation === 'model' || (operation === 'add' && !islandIds.has(id))
    const isCut = ({ id, operation }: SketchFeature) => operation === 'subtract' || islandIds.has(id)
    const parts = features.filter(isPart)
    const cuts = features.filter(isCut)
      .map((feature) => ({ feature, extent: profileExtent(feature) }))
      .sort((a, b) => b.extent - a.extent)
      .map(({ feature }) => feature)
    if (parts.length === 0) {
      idCounters.featureSeq += 1
      parts.push(stockSolid(stock, `f${String(idCounters.featureSeq).padStart(4, '0')}`))
    }
    const rest = features.filter((feature) => !isPart(feature)).map((feature) => (isCut(feature) ? cuts.shift()! : feature))
    features.splice(0, features.length, ...parts, ...rest)
  }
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
    flat_endmill: 'End mill', ball_endmill: 'Ball nose', v_bit: 'V-bit', drill: 'Drill',
  }
  return {
    id,
    name: record.name || `${labels[record.shape]} ${diameter} ${units === 'inch' ? 'in' : 'mm'}`,
    ...(record.number > 0 ? { number: record.number } : {}),
    units,
    type: record.shape,
    diameter,
    vBitAngle: record.shape === 'v_bit' && record.vBitAngle !== null ? Number(record.vBitAngle.toFixed(2)) : null,
    flutes: 2,
    material: 'carbide',
    defaultRpm: record.rpm,
    defaultFeed: round(record.feed * scale),
    defaultPlungeFeed: round(record.plungeFeed * scale),
    defaultStepdown: round(record.stepdown * scale),
    defaultStepover: Math.min(1, Math.max(0.001, Number((record.stepover / record.diameter).toFixed(4)))),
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
      ...(tool ? {} : { toolRef: null }),
    })
  }
  return next
}
