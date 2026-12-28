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

/** Settings that only the texture, prism, moulding and quick engrave operations have. */

import type { ReactNode } from 'react'
import { fullPrismDepth } from '../../engine/toolpaths/signCuts/prism'
import { mouldingProfileId } from '../../engine/toolpaths/signCuts/moulding'
import { featureHasClosedGeometry } from '../../text'
import { resolvedFeatureMap } from '../../store/helpers/resolveFeatures'
import type { EngraveStrategy, Operation, Project, QuickEngraveSettings } from '../../types/project'
import { DraftNumberInput } from '../feature-tree/DraftNumberInput'
import { Select } from '../Select'
import { camT } from './camI18n'
import type { DecorativeSection } from './decorativeSections'

type LabelKey = Parameters<typeof camT>[0]

interface RowProps { label: LabelKey; hint?: LabelKey }

function Field({ label, hint, children }: RowProps & { children: ReactNode }) {
  return (
    <label className="properties-field">
      <span>{camT(label)}</span>
      {children}
      {hint ? <span className="cam-field-message">{camT(hint)}</span> : null}
    </label>
  )
}

function Check({ label, hint, checked, onChange }: RowProps & { checked: boolean; onChange: (checked: boolean) => void }) {
  return (
    <>
      <label className="properties-check">
        <input type="checkbox" checked={checked} onChange={(event) => onChange(event.target.checked)} />
        <span>{camT(label)}</span>
      </label>
      {hint ? <span className="cam-field-message">{camT(hint)}</span> : null}
    </>
  )
}

interface DecorativeCutFieldsProps {
  section: DecorativeSection
  project: Project
  operation: Operation
  onChange: (patch: Partial<Operation>) => void
}

export function DecorativeCutFields({ section, project, operation, onChange }: DecorativeCutFieldsProps) {
  const { units } = project.meta
  const length = (label: LabelKey, value: number, commit: (value: number) => void, min?: number, hint?: LabelKey) => (
    <Field label={label} hint={hint}>
      <DraftNumberInput value={value} units={units} min={min} onCommit={commit} />
    </Field>
  )
  const percent = (label: LabelKey, share: number, commit: (share: number) => void, max = 100, min = 0) => (
    <Field label={label}>
      <DraftNumberInput value={Number((share * 100).toFixed(2))} units="mm" min={min} max={max} onCommit={(value) => commit(value / 100)} />
    </Field>
  )
  const angle = (label: LabelKey, value: number, commit: (value: number) => void) => (
    <Field label={label}><DraftNumberInput value={value} units="mm" onCommit={commit} /></Field>
  )

  if (operation.kind === 'prism') {
    return (
      <div className="properties-field">
        <button
          className="feat-btn"
          type="button"
          onClick={() => {
            const depth = fullPrismDepth(project, operation)
            if (depth !== null) onChange({ carveDepth: Number(depth.toFixed(4)) })
          }}
        >
          {camT('cam.prism.fullDepth')}
        </button>
        <span className="cam-field-message">{camT('cam.prism.fullDepthHint')}</span>
      </div>
    )
  }

  const { texture, moulding, engrave } = operation
  if (texture) {
    const set = (patch: Partial<typeof texture>) => onChange({ texture: { ...texture, ...patch } })
    if (section === 'target') {
      return (
        <>
          {operation.target.source === 'features' ? (
            <Check label="cam.texture.pattern" hint="cam.texture.patternHint" checked={texture.pattern} onChange={(pattern) => set({ pattern })} />
          ) : null}
          {texture.pattern ? null : length('cam.texture.boundaryOffset', texture.boundaryOffset, (boundaryOffset) => set({ boundaryOffset }))}
        </>
      )
    }
    if (section === 'depth') {
      return (
        <>
          {percent('cam.texture.minDepth', texture.minDepth, (minDepth) => set({ minDepth }), 100, 1)}
          {texture.pattern ? <Check label="cam.texture.rampEnds" checked={texture.rampEnds} onChange={(rampEnds) => set({ rampEnds })} /> : null}
        </>
      )
    }
    return (
      <>
        {texture.pattern ? null : (
          <>
            {length('cam.texture.length', texture.length, (value) => set({ length: value }), 0.0001)}
            {percent('cam.texture.minLength', texture.minLength, (minLength) => set({ minLength }), 100, 1)}
            {percent('cam.texture.overlap', texture.overlap, (overlap) => set({ overlap }), 95)}
            {percent('cam.texture.overlapVariation', texture.overlapVariation, (overlapVariation) => set({ overlapVariation }))}
            {length('cam.texture.rowSpacing', texture.rowSpacing, (rowSpacing) => set({ rowSpacing }), 0.0001)}
            {percent('cam.texture.wander', texture.wander, (wander) => set({ wander }))}
            {angle('cam.texture.angle', texture.angle, (value) => set({ angle: value }))}
          </>
        )}
        <div className="properties-field">
          <button className="feat-btn" type="button" onClick={() => set({ seed: texture.seed + 1 })}>{camT('cam.texture.newPattern')}</button>
        </div>
      </>
    )
  }

  if (moulding) {
    const set = (patch: Partial<typeof moulding>) => onChange({ moulding: { ...moulding, ...patch } })
    const clearing = operation.pass === 'rough'
    if (section === 'target') {
      const features = resolvedFeatureMap(project)
      const open = (operation.target.source === 'features' ? operation.target.featureIds : []).flatMap((id) => {
        const feature = features.get(id)
        return feature && !featureHasClosedGeometry(feature) ? [{ value: id, label: feature.name }] : []
      })
      return (
        <>
          <Field label="cam.moulding.profile" hint="cam.moulding.shared">
            <Select value={mouldingProfileId(operation) ?? ''} options={open} onChange={(profileId) => set({ profileId })} />
          </Field>
          <Check label="cam.moulding.reverseProfile" checked={moulding.reverseProfile} onChange={(reverseProfile) => set({ reverseProfile })} />
          <Check label="cam.moulding.flipRail" hint="cam.moulding.flipRailHint" checked={moulding.flipRail} onChange={(flipRail) => set({ flipRail })} />
        </>
      )
    }
    if (section === 'depth') return length('cam.moulding.allowance', moulding.allowance, (allowance) => set({ allowance }), 0)
    return (
      <>
        {clearing ? null : <Check label="cam.moulding.varyStepover" checked={moulding.varyStepover} onChange={(varyStepover) => set({ varyStepover })} />}
        <Check label="cam.moulding.cutFlatRegions" checked={moulding.cutFlatRegions} onChange={(cutFlatRegions) => set({ cutFlatRegions })} />
        {moulding.cutFlatRegions ? (
          <Check label="cam.moulding.skipFlatRegions" checked={moulding.skipFlatRegions} onChange={(skipFlatRegions) => set({ skipFlatRegions })} />
        ) : null}
        <Check label="cam.moulding.sharpCorners" checked={moulding.sharpCorners} onChange={(sharpCorners) => set({ sharpCorners })} />
        <Check label="cam.moulding.autoBoundaryOffset" checked={moulding.autoBoundaryOffset} onChange={(autoBoundaryOffset) => set({ autoBoundaryOffset })} />
        {moulding.autoBoundaryOffset ? null : length('cam.moulding.boundaryOffset', moulding.boundaryOffset, (boundaryOffset) => set({ boundaryOffset }), 0)}
        {clearing ? length('cam.moulding.rampDistance', moulding.rampDistance, (rampDistance) => set({ rampDistance }), 0, 'cam.moulding.rampDistanceHint') : null}
      </>
    )
  }

  if (!engrave) return null
  const set = (patch: Partial<QuickEngraveSettings>) => onChange({ engrave: { ...engrave, ...patch } })
  if (section === 'depth') {
    return (
      <>
        <Field label="cam.engrave.passes">
          <DraftNumberInput value={engrave.passes} units="mm" min={1} max={100} onCommit={(value) => set({ passes: Math.round(value) })} />
        </Field>
        <Check label="cam.engrave.spring" hint={engrave.spring ? 'cam.engrave.springHint' : undefined} checked={engrave.spring} onChange={(spring) => set({ spring })} />
        {engrave.spring ? length('cam.engrave.lineWidth', engrave.lineWidth, (lineWidth) => set({ lineWidth }), 0.0001) : null}
      </>
    )
  }
  const lines = engrave.strategy === 'lines' || engrave.strategy === 'crosshatch'
  return (
    <>
      <Field label="cam.engrave.strategy">
        <Select<EngraveStrategy>
          value={engrave.strategy}
          options={[
            { value: 'outline', label: camT('cam.engrave.outline') },
            { value: 'offset', label: camT('cam.engrave.offset') },
            { value: 'lines', label: camT('cam.engrave.lines') },
            { value: 'crosshatch', label: camT('cam.engrave.crosshatch') },
          ]}
          onChange={(strategy) => set({ strategy })}
        />
      </Field>
      {engrave.strategy === 'outline' ? null : length('cam.engrave.spacing', engrave.spacing, (spacing) => set({ spacing }), 0.0001)}
      {lines ? angle('cam.operation.angle', engrave.angle, (value) => set({ angle: value })) : null}
      {lines ? (
        <Field label="cam.engrave.outlinePass">
          <Select<QuickEngraveSettings['outlinePass']>
            value={engrave.outlinePass}
            options={[
              { value: 'none', label: camT('cam.engrave.outlineNone') },
              { value: 'first', label: camT('cam.engrave.outlineFirst') },
              { value: 'last', label: camT('cam.engrave.outlineLast') },
            ]}
            onChange={(outlinePass) => set({ outlinePass })}
          />
        </Field>
      ) : null}
    </>
  )
}
