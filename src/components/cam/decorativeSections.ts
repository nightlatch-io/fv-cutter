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

/** Which panel sections the texture, prism, moulding and quick engrave settings fill. */

import type { Operation } from '../../types/project'

export type DecorativeSection = 'target' | 'depth' | 'strategy'

/** Which sections have something to show for an operation. */
export function hasDecorativeSection(operation: Operation, section: DecorativeSection): boolean {
  switch (operation.kind) {
    case 'texture': return true
    case 'prism': return section === 'depth'
    case 'moulding': return section !== 'depth' || operation.pass === 'rough'
    case 'quick_engrave': return section !== 'target'
    default: return false
  }
}
