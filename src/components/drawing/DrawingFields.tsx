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

import { useState } from 'react'
import { useI18n } from '../../i18n/i18nContext'
import { CanvasWorkflowAction, CanvasWorkflowCancel, CanvasWorkflowConfirm } from '../canvas/CanvasWorkflowAction'

/** A number typed freely and taken over on Enter or when the field is left. */
export function NumberField({ label, value, min, max, onCommit }: {
  label: string
  value: number
  min?: number
  max?: number
  onCommit: (value: number) => void
}) {
  const [draft, setDraft] = useState<string | null>(null)
  function commit() {
    if (draft === null) return
    setDraft(null)
    const parsed = Number(draft.replace(',', '.'))
    if (draft.trim() === '' || !Number.isFinite(parsed)) return
    const next = Math.min(max ?? Infinity, Math.max(min ?? -Infinity, parsed))
    if (next !== value) onCommit(next)
  }
  return (
    <label className="canvas-workflow-panel__field">
      <span>{label}</span>
      <input
        className="canvas-workflow-panel__count-input"
        type="text"
        inputMode="decimal"
        value={draft ?? String(Number(value.toFixed(4)))}
        onChange={(event) => setDraft(event.currentTarget.value)}
        onBlur={commit}
        onKeyDown={(event) => { if (event.key === 'Enter') commit() }}
      />
    </label>
  )
}

export function ApplyActions({ disabled, onApply, onClose }: { disabled: boolean; onApply: () => void; onClose: () => void }) {
  const { t } = useI18n()
  return (
    <>
      <CanvasWorkflowConfirm label={t('drawing.apply')} onClick={onApply} disabled={disabled} />
      <CanvasWorkflowCancel label={t('canvas.common.cancel')} onClick={onClose} />
    </>
  )
}

/** For the panels that stay open beside other work, where Esc belongs to that work. */
export function CloseAction({ onClose }: { onClose: () => void }) {
  const { t } = useI18n()
  return <CanvasWorkflowAction icon="close" variant="cancel" label={t('drawing.close')} onClick={onClose} />
}

export function SelectField<T extends string>({ label, value, options, onChange }: {
  label: string
  value: T
  options: readonly { value: T; label: string }[]
  onChange: (value: T) => void
}) {
  return (
    <label className="canvas-workflow-panel__field">
      <span>{label}</span>
      <select className="drawing-panel__select" value={value} onChange={(event) => onChange(event.currentTarget.value as T)}>
        {options.map((option) => <option key={option.value} value={option.value}>{option.label}</option>)}
      </select>
    </label>
  )
}

export function CheckField({ label, checked, onChange }: { label: string; checked: boolean; onChange: (checked: boolean) => void }) {
  return (
    <label className="canvas-workflow-panel__field">
      <span>{label}</span>
      <input type="checkbox" checked={checked} onChange={(event) => onChange(event.currentTarget.checked)} />
    </label>
  )
}

/** The help line under a panel's fields, or what is wrong instead. */
export function PanelNote({ problem, children }: { problem?: string | null; children?: string }) {
  if (problem) return <p className="canvas-workflow-panel__warning" role="alert">{problem}</p>
  return children ? <p className="canvas-workflow-panel__hint">{children}</p> : null
}
