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

/** Drawn pictures and checks shared by the tracing tests. */

import type { TraceImage } from './traceImage'

export function assert(condition: unknown, message: string): asserts condition {
  if (!condition) throw new Error(`Assertion failed: ${message}`)
}

export function near(actual: number, expected: number, tolerance: number, message: string): void {
  assert(Math.abs(actual - expected) <= tolerance, `${message}: expected ${expected}, got ${actual}`)
}

/** Grey level per sample; `cover` is how much of a sample is dark, taken from 4 × 4 points. */
export function picture(cols: number, rows: number, dark: (x: number, y: number) => boolean, antialias = true): TraceImage {
  const gray = new Float32Array(cols * rows)
  const steps = antialias ? 4 : 1
  for (let y = 0; y < rows; y += 1) {
    for (let x = 0; x < cols; x += 1) {
      let cover = 0
      for (let i = 0; i < steps * steps; i += 1) {
        if (dark(x + ((i % steps) + 0.5) / steps, y + (Math.floor(i / steps) + 0.5) / steps)) cover += 1
      }
      gray[y * cols + x] = 1 - cover / (steps * steps)
    }
  }
  return { width: cols, height: rows, cols, rows, gray, alpha: null }
}
