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

import { createRenderGate } from './renderGate'

function assert(condition: boolean, message: string): void {
  if (!condition) throw new Error(message)
}

{
  const gate = createRenderGate()
  assert(gate.takeFrame(true), 'a new view draws its first frame')
  assert(!gate.takeFrame(true), 'an untouched view does not draw again')
  gate.request()
  gate.request()
  assert(gate.takeFrame(true), 'a change draws')
  assert(!gate.takeFrame(true), 'several changes before a frame cost one draw')
}

{
  const gate = createRenderGate()
  assert(!gate.takeFrame(false), 'a hidden view does not draw')
  assert(gate.takeFrame(true), 'a change made while hidden is drawn on the first frame shown')
  gate.setContinuous(true)
  assert(!gate.takeFrame(false), 'a hidden view does not draw while a tool is open')
  assert(gate.takeFrame(true) && gate.takeFrame(true), 'every frame draws while a tool is open')
  gate.setContinuous(false)
  assert(!gate.takeFrame(true), 'drawing stops when the tool closes')
}

console.log('renderGate tests passed')
