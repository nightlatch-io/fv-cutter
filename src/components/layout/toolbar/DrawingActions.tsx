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

import { useI18n } from '../../../i18n/i18nContext'
import { DRAWING_MENU, useCanReshapeSelection } from '../../drawing/drawingMenu'
import { useDrawingToolStore } from '../../drawing/drawingToolStore'
import { ToolbarPopoverMenu } from './ToolbarPopoverMenu'

/** The tools that work on drawn outlines, with layers and guidelines. */
export function DrawingActions({ tooltipSide }: { tooltipSide?: 'bottom' | 'right' }) {
  const { t } = useI18n()
  const canReshape = useCanReshapeSelection()
  const toggleTool = useDrawingToolStore((state) => state.toggleTool)
  return (
    <ToolbarPopoverMenu
      triggerIcon="drawing-tools"
      triggerLabelOpen={t('drawing.menuClose')}
      triggerLabelClosed={t('drawing.menu')}
      enabled
      tooltipSide={tooltipSide}
      columns={5}
      options={DRAWING_MENU.map((entry) => ({
        value: entry.tool,
        icon: entry.icon,
        label: t(entry.labelKey),
        enabled: !entry.needsShapes || canReshape,
      }))}
      onSelect={toggleTool}
    />
  )
}
