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

import { useEffect, useRef, useState } from 'react'
import { useI18n } from '../../i18n/i18nContext'
import { activateLayer, addLayer, drawingLayers, moveToLayer, removeLayer, updateLayer } from '../../store/helpers/drawingLayers'
import { useProjectStore } from '../../store/projectStore'
import type { DrawingLayer } from '../../types/project'
import { Icon } from '../Icon'
import { CanvasWorkflowAction } from '../canvas/CanvasWorkflowAction'
import { CanvasWorkflowPanel } from '../canvas/CanvasWorkflowPanel'
import { CloseAction } from './DrawingFields'
import { panelProps, type DrawingPanelProps } from './panelTypes'

/** React reports every shade passed over while the picker is open; the browser's own `change` is the choice. */
function ColorField({ value, label, onCommit }: { value: string; label: string; onCommit: (value: string) => void }) {
  const ref = useRef<HTMLInputElement>(null)
  const commit = useRef(onCommit)
  useEffect(() => { commit.current = onCommit }, [onCommit])
  useEffect(() => {
    const input = ref.current
    if (!input) return
    const change = () => commit.current(input.value)
    input.addEventListener('change', change)
    return () => input.removeEventListener('change', change)
  }, [])
  useEffect(() => { if (ref.current) ref.current.value = value }, [value])
  return <input ref={ref} type="color" className="drawing-panel__color" defaultValue={value} aria-label={label} title={label} />
}

function NameField({ value, label, onCommit }: { value: string; label: string; onCommit: (value: string) => void }) {
  const [draft, setDraft] = useState<string | null>(null)
  function commit() {
    const name = draft?.trim()
    setDraft(null)
    if (name && name !== value) onCommit(name)
  }
  return (
    <input
      type="text"
      className="drawing-panel__name"
      value={draft ?? value}
      aria-label={label}
      onChange={(event) => setDraft(event.currentTarget.value)}
      onBlur={commit}
      onKeyDown={(event) => { if (event.key === 'Enter') event.currentTarget.blur() }}
    />
  )
}

export function LayersPanel({ project, panel, onClose }: DrawingPanelProps) {
  const { t, tPlural } = useI18n()
  const edit = useProjectStore((state) => state.applyDrawingEdit)
  const selectFeatures = useProjectStore((state) => state.selectFeatures)
  const selectedIds = useProjectStore((state) => state.selection.selectedFeatureIds)
  const layers = drawingLayers(project)
  const activeId = project.activeLayerId ?? null

  const iconButton = (icon: string, label: string, onClick: () => void, pressed?: boolean) => (
    <button type="button" className="drawing-panel__icon" aria-label={label} title={label} aria-pressed={pressed} onClick={onClick}>
      <Icon id={icon} size={16} />
    </button>
  )

  function row(layer: DrawingLayer) {
    const memberIds = project.features.filter((feature) => feature.layerId === layer.id).map((feature) => feature.id)
    const { id, name, visible, locked } = layer
    return (
      <div key={id} className={`drawing-panel__layer ${visible ? '' : 'drawing-panel__layer--hidden'}`}>
        <input type="radio" name="drawing-layer" checked={activeId === id} aria-label={t('drawing.layers.drawOn', { name })} title={t('drawing.layers.drawOn', { name })} onChange={() => edit((current) => activateLayer(current, id))} />
        <ColorField value={layer.color} label={t('drawing.layers.color', { name })} onCommit={(color) => edit((current) => updateLayer(current, id, { color }))} />
        <NameField value={name} label={t('drawing.layers.name')} onCommit={(next) => edit((current) => updateLayer(current, id, { name: next }))} />
        <button
          type="button"
          className="drawing-panel__count"
          disabled={memberIds.length === 0}
          title={tPlural(memberIds.length, 'drawing.layers.select.one', 'drawing.layers.select.other')}
          aria-label={tPlural(memberIds.length, 'drawing.layers.select.one', 'drawing.layers.select.other')}
          onClick={() => selectFeatures(memberIds)}
        >
          {memberIds.length}
        </button>
        {iconButton(visible ? 'eye' : 'eye-off', t(visible ? 'drawing.layers.hide' : 'drawing.layers.show', { name }), () => edit((current) => updateLayer(current, id, { visible: !visible })))}
        {iconButton('lock', t(locked ? 'drawing.layers.unlock' : 'drawing.layers.lock', { name }), () => edit((current) => updateLayer(current, id, { locked: !locked })), locked)}
        {iconButton('trash', t('drawing.layers.remove', { name }), () => edit((current) => removeLayer(current, id)))}
      </div>
    )
  }

  return (
    <CanvasWorkflowPanel title={t('drawing.layers.title')} {...panelProps(panel)} actions={<CloseAction onClose={onClose} />}>
      {layers.length > 0 && (
        <div className="drawing-panel__layers">
          {layers.map(row)}
          <label className="drawing-panel__layer">
            <input type="radio" name="drawing-layer" checked={activeId === null} onChange={() => edit((current) => activateLayer(current, null))} />
            <span>{t('drawing.layers.none')}</span>
          </label>
        </div>
      )}
      <div className="drawing-panel__row">
        <CanvasWorkflowAction label={t('drawing.layers.add')} onClick={() => edit((current) => addLayer(current, t('drawing.layers.defaultName')))} />
        {layers.length > 0 && (
          <select
            className="drawing-panel__select"
            aria-label={t('drawing.layers.moveTo')}
            disabled={selectedIds.length === 0}
            value=""
            onChange={(event) => {
              const target = event.currentTarget.value
              edit((current) => moveToLayer(current, selectedIds, target === 'none' ? null : target))
            }}
          >
            <option value="" disabled>{t('drawing.layers.moveTo')}</option>
            {layers.map((layer) => <option key={layer.id} value={layer.id}>{layer.name}</option>)}
            <option value="none">{t('drawing.layers.none')}</option>
          </select>
        )}
      </div>
      <p className="canvas-workflow-panel__hint">{t('drawing.layers.hint')}</p>
    </CanvasWorkflowPanel>
  )
}
