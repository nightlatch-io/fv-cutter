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
 * Decides which animation frames the 3D view draws. The scene used to be drawn
 * on every display refresh, touched or not; now a frame draws only after
 * something asked for it.
 *
 * - `request`: the scene, camera or canvas changed. Repeated requests before a
 *   frame cost one draw.
 * - `setContinuous`: a tool that moves scene objects from its own frame loop
 *   (model rotate and lift, the layer split planes) is open, so every frame
 *   draws until it closes.
 * - `takeFrame`: asked once per animation frame. A hidden view never draws, and
 *   keeps its request for the first frame it is shown.
 */
export interface RenderGate {
  request: () => void
  setContinuous: (continuous: boolean) => void
  takeFrame: (active: boolean) => boolean
}

export function createRenderGate(): RenderGate {
  let requested = true
  let continuous = false
  return {
    request: () => { requested = true },
    setContinuous: (next) => { continuous = next },
    takeFrame: (active) => {
      if (!active || !(requested || continuous)) return false
      requested = false
      return true
    },
  }
}
