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
 * Runs PostScript. EPS files bring their own drawing commands as small programs
 * in front of the artwork, so there is no reading them without running them.
 * What they draw goes to an `ArtworkRecorder`; what they print is dropped, and
 * they reach nothing outside: there are no commands for files or devices.
 */

import type { DecodeJpeg } from './filters'
import { ArtworkError, type ArtworkRecorder } from '../artwork'
import { LATIN1_ENCODING, STANDARD_ENCODING, type OutlineFont } from '../glyphs'
import type { AffineMatrix2D } from '../../normalize'
import { dataOperators } from './dataOperators'
import { encodingArray, fontOperators } from './fontOperators'
import { Graphics, graphicsOperators } from './graphics'
import { illustratorOperators } from './illustratorOperators'
import {
  MARK, PsArray, PsDict, PsError, PsFile, PsMark, PsName, PsOperator, PsProgram, PsString, keyOf, type PsValue,
} from './objects'
import { END, scan } from './scanner'

export class PsExit extends Error {}
export class PsStop extends Error {}
/** The page is finished, or the program ended itself. */
export class PsQuit extends Error {}

/** Stands in for a program that would never end. */
const MAX_STEPS = 60_000_000
const MAX_DEPTH = 2_000

export type Operators = Record<string, (ps: Interpreter) => void>

export interface InterpreterOptions {
  recorder: ArtworkRecorder
  /** From PostScript's page to the recorder's. */
  base: AffineMatrix2D
  /** A shipped font for this name; may throw to have it loaded first. */
  standIn: (name: string) => OutlineFont | null
  /** The samples of a JPEG picture. */
  decodeJpeg?: DecodeJpeg
}

export class Interpreter {
  readonly stack: PsValue[] = []
  readonly system = new PsDict()
  readonly global = new PsDict()
  readonly user = new PsDict()
  readonly dicts: PsDict[]
  readonly files: PsFile[] = []
  readonly fonts = new PsDict()
  readonly resources = new Map<string, PsDict>()
  readonly graphics: Graphics
  readonly options: InterpreterOptions
  /** Illustrator's own drawing commands, for its files that leave out their program. */
  private readonly illustrator = new Map<string, PsOperator>()
  readonly random = { seed: 1 }
  /** The width the character being drawn by a Type 3 font asked for. */
  charWidth = { x: 0, y: 0 }
  /** The Illustrator layer being opened is switched off. */
  layerHidden = false
  private steps = 0
  private depth = 0
  /** Above zero while a program is ready to handle its own errors. */
  catching = 0

  constructor(options: InterpreterOptions) {
    this.options = options
    this.graphics = new Graphics(options.recorder, options.base)
    for (const operators of [dataOperators, graphicsOperators, fontOperators]) {
      for (const [name, run] of Object.entries(operators)) this.system.set(name, new PsOperator(name, run))
    }
    for (const [name, run] of Object.entries(illustratorOperators)) this.illustrator.set(name, new PsOperator(name, run))
    for (const [name, value] of Object.entries({
      true: true, false: false, null: null, languagelevel: 3, version: PsString.of('3010'), product: PsString.of('FV cutter'),
      revision: 1, serialnumber: 0, mark: MARK, '[': MARK, '<<': MARK,
    })) this.system.set(name, value)
    this.system.set('StandardEncoding', encodingArray(STANDARD_ENCODING))
    this.system.set('ISOLatin1Encoding', encodingArray(LATIN1_ENCODING))
    this.system.set('systemdict', this.system)
    this.system.set('globaldict', this.global)
    this.system.set('userdict', this.user)
    this.system.set('statusdict', new PsDict())
    this.system.set('internaldict', new PsOperator('internaldict', (ps) => {
      ps.pop()
      ps.push(ps.statusDict('internal'))
    }))
    this.system.set('errordict', new PsDict([['handleerror', new PsArray([], true)]]))
    this.system.set('$error', new PsDict([['newerror', false], ['errorname', null], ['command', null], ['errorinfo', null]]))
    this.system.set('FontDirectory', this.fonts)
    this.system.set('GlobalFontDirectory', this.fonts)
    this.dicts = [this.system, this.global, this.user]
  }

  private readonly spare = new Map<string, PsDict>()

  statusDict(name: string): PsDict {
    const dict = this.spare.get(name) ?? new PsDict()
    this.spare.set(name, dict)
    return dict
  }

  // ── operands ─────────────────────────────────────────────────────────

  push(...values: PsValue[]): void {
    for (const value of values) this.stack.push(value)
  }

  pop(): PsValue {
    const value = this.stack.pop()
    if (value === undefined) throw new PsError('stackunderflow')
    return value
  }

  number(): number {
    const value = this.pop()
    if (typeof value !== 'number') throw new PsError('typecheck', 'number')
    return value
  }

  /** The last `count` operands, in the order they were given. */
  numbers(count: number): number[] {
    const out = new Array<number>(count)
    for (let i = count - 1; i >= 0; i -= 1) out[i] = this.number()
    return out
  }

  boolean(): boolean {
    const value = this.pop()
    if (typeof value !== 'boolean') throw new PsError('typecheck', 'boolean')
    return value
  }

  string(): PsString {
    const value = this.pop()
    if (value instanceof PsString) return value
    throw new PsError('typecheck', 'string')
  }

  /** A name, or a string used as one. */
  name(): string {
    const value = this.pop()
    if (value instanceof PsName) return value.name
    if (value instanceof PsString) return value.text
    throw new PsError('typecheck', 'name')
  }

  dict(): PsDict {
    const value = this.pop()
    if (value instanceof PsDict) return value
    throw new PsError('typecheck', 'dictionary')
  }

  array(): PsArray {
    const value = this.pop()
    if (value instanceof PsArray) return value
    throw new PsError('typecheck', 'array')
  }

  file(): PsFile {
    const value = this.pop()
    if (value instanceof PsFile) return value
    if (value instanceof PsProgram) return value.file
    throw new PsError('typecheck', 'file')
  }

  /** Everything above the topmost mark, which goes too. */
  toMark(): PsValue[] {
    for (let i = this.stack.length - 1; i >= 0; i -= 1) {
      if (this.stack[i] instanceof PsMark) {
        const above = this.stack.splice(i)
        above.shift()
        return above
      }
    }
    throw new PsError('unmatchedmark')
  }

  // ── names ────────────────────────────────────────────────────────────

  get currentDict(): PsDict {
    return this.dicts[this.dicts.length - 1]
  }

  find(name: string): PsValue | undefined {
    for (let i = this.dicts.length - 1; i >= 0; i -= 1) {
      const value = this.dicts[i].get(name)
      if (value !== undefined) return value
    }
    return undefined
  }

  // ── running ──────────────────────────────────────────────────────────

  /** What a program does with a value it comes across: runs commands, keeps the rest. */
  step(value: PsValue): void {
    this.count()
    if (value instanceof PsName && value.exec) this.runName(value.name)
    else if (value instanceof PsOperator) value.run(this)
    else this.stack.push(value)
  }

  private runName(name: string): void {
    const found = this.find(name)
    // PostScript's null is a value like any other.
    const value = found === undefined ? this.illustrator.get(name) : found
    if (value !== undefined) {
      this.run(value)
      return
    }
    // Real printers stop here. A file that handles its own errors expects that;
    // for the others the rest of the artwork is worth more than strictness.
    if (this.catching > 0) throw new PsError('undefined', name)
    this.options.recorder.note('unknown-commands')
  }

  private count(): void {
    this.steps += 1
    if (this.steps > MAX_STEPS) throw new ArtworkError('too-complex')
  }

  /** Runs a value even where `step` would keep it: a procedure, a program, an executable string. */
  run(value: PsValue): void {
    if (value instanceof PsArray && value.exec) {
      this.depth += 1
      if (this.depth > MAX_DEPTH) {
        this.depth = 0
        throw new PsError('execstackoverflow')
      }
      const end = value.offset + value.length
      for (let i = value.offset; i < end; i += 1) this.step(value.items[i])
      this.depth -= 1
    } else if (value instanceof PsString && value.exec) this.runFile(new PsFile(value.bytes.slice()))
    else if (value instanceof PsProgram) this.runFile(value.file)
    else this.step(value)
  }

  /** `run`, with the depth put back whatever way the procedure ends. */
  guarded(value: PsValue): void {
    const { depth } = this
    try {
      this.run(value)
    } finally {
      this.depth = depth
    }
  }

  /** A loop's body: false once it asked to leave the loop. */
  loop(body: PsValue): boolean {
    // An empty body has no steps of its own to count.
    this.count()
    try {
      this.guarded(body)
      return true
    } catch (error) {
      if (error instanceof PsExit) return false
      throw error
    }
  }

  runFile(file: PsFile): void {
    this.files.push(file)
    try {
      while (!file.closed) {
        if (!(this.files.length > 1 ? this.next(file) : this.nextLeniently(file))) break
      }
    } finally {
      this.files.pop()
    }
  }

  /** False at the end of the file. */
  private next(file: PsFile): boolean {
    const value = this.scan(file)
    if (value === END) return false
    this.step(value)
    return true
  }

  /** At the top of the file an error only costs the command it happened in. */
  private nextLeniently(file: PsFile): boolean {
    try {
      return this.next(file)
    } catch (error) {
      if (!(error instanceof PsError) && !(error instanceof RangeError) && !(error instanceof PsExit) && !(error instanceof PsStop)) throw error
      this.depth = 0
      this.catching = 0
      this.options.recorder.note('unknown-commands')
      return true
    }
  }

  scan(file: PsFile): PsValue | typeof END {
    return scan(file, (name) => {
      const value = this.find(name)
      if (value === undefined) throw new PsError('undefined', name)
      return value
    })
  }

  /** Looks a value up the way `get` and `load` do. */
  lookUp(dict: PsDict, key: PsValue): PsValue | undefined {
    return dict.map.get(keyOf(key))
  }
}
