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

import type { Operation, SetLead } from '../../types/project'
import { formatLength, parseLengthInput, type Units } from '../../utils/units'
import { defaultSetLead } from '../../engine/toolpaths/setLead'
import { Select } from '../Select'
import { camT } from './camI18n'

interface SetLeadFieldsProps {
  operation: Operation
  toolDiameter: number
  units: Units
  onChange: (lead: SetLead) => void
}

function NumberInput({ value, parse, onCommit }: { value: string; parse: (text: string) => number | null; onCommit: (value: number) => void }) {
  return (
    <input
      key={value}
      type="text"
      inputMode="decimal"
      defaultValue={value}
      spellCheck={false}
      onBlur={(event) => {
        const next = parse(event.currentTarget.value)
        if (next === null || !Number.isFinite(next) || next < 0) event.currentTarget.value = value
        else if (event.currentTarget.value.trim() !== value) onCommit(next)
      }}
      onKeyDown={(event) => {
        if (event.key === 'Enter') event.currentTarget.blur()
      }}
    />
  )
}

/** The size of the lead-in and lead-out of an edge route, shown while its approach is set by hand. */
export function SetLeadFields({ operation, toolDiameter, units, onChange }: SetLeadFieldsProps) {
  const lead = operation.setLead ?? defaultSetLead(toolDiameter)
  const change = (patch: Partial<SetLead>) => onChange({ ...lead, ...patch })
  const length = (label: string, value: number, onCommit: (value: number) => void) => (
    <label className="properties-field">
      <span>{label}</span>
      <NumberInput value={formatLength(value, units)} parse={(text) => parseLengthInput(text, units)} onCommit={onCommit} />
    </label>
  )
  return (
    <>
      <label className="properties-field">
        <span>{camT('cam.setLead.shape')}</span>
        <Select<SetLead['shape']>
          value={lead.shape}
          options={[
            { value: 'line', label: camT('cam.setLead.line') },
            { value: 'arc', label: camT('cam.setLead.arc') },
          ]}
          onChange={(shape) => change({ shape })}
        />
      </label>
      <label className="properties-check">
        <input type="checkbox" checked={lead.in} onChange={(event) => change({ in: event.target.checked })} />
        <span>{camT('cam.setLead.in')}</span>
      </label>
      <label className="properties-check">
        <input type="checkbox" checked={lead.out} onChange={(event) => change({ out: event.target.checked })} />
        <span>{camT('cam.setLead.out')}</span>
      </label>
      {length(camT('cam.setLead.length'), lead.length, (value) => change({ length: value }))}
      {lead.shape === 'line' ? (
        <label className="properties-field">
          <span>{camT('cam.setLead.angle')}</span>
          <NumberInput value={String(lead.angle)} parse={(text) => Number(text.replace(',', '.'))} onCommit={(angle) => change({ angle: Math.min(90, angle) })} />
        </label>
      ) : length(camT('cam.setLead.radius'), lead.radius, (value) => change({ radius: value }))}
      {length(camT('cam.setLead.overcut'), lead.overcut, (value) => change({ overcut: value }))}
    </>
  )
}
