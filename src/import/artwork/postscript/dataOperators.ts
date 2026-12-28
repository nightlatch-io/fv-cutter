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

/** PostScript's commands for numbers, strings, arrays, dictionaries, control and files. */

import { decrypt } from '../glyphs'
import { openFilter } from './filters'
import { PsExit, PsQuit, PsStop, type Interpreter, type Operators } from './interpreter'
import {
  PsArray, PsDict, PsError, PsFile, PsMark, PsName, PsOperator, PsOutlineFont, PsProgram, PsSave, PsString, keyOf, type PsKey, type PsValue,
} from './objects'
import { ByteSink, END } from './scanner'

function typeName(value: PsValue): string {
  if (typeof value === 'number') return Number.isInteger(value) ? 'integertype' : 'realtype'
  if (typeof value === 'boolean') return 'booleantype'
  if (value === null) return 'nulltype'
  if (value instanceof PsName) return 'nametype'
  if (value instanceof PsString) return 'stringtype'
  if (value instanceof PsArray) return 'arraytype'
  if (value instanceof PsDict) return 'dicttype'
  if (value instanceof PsOperator) return 'operatortype'
  if (value instanceof PsMark) return 'marktype'
  if (value instanceof PsSave) return 'savetype'
  if (value instanceof PsOutlineFont) return 'fonttype'
  return 'filetype'
}

function same(a: PsValue, b: PsValue): boolean {
  if (a instanceof PsArray && b instanceof PsArray) return a.items === b.items && a.offset === b.offset && a.length === b.length
  return keyOf(a) === keyOf(b)
}

function textOf(value: PsValue): string {
  if (typeof value === 'number' || typeof value === 'boolean') return String(value)
  if (value instanceof PsString) return value.text
  if (value instanceof PsName) return value.name
  if (value instanceof PsOperator) return value.name
  return '--nostringval--'
}

function fromKey(key: PsKey): PsValue {
  if (typeof key === 'string') return new PsName(key)
  if (typeof key === 'number' || typeof key === 'boolean') return key
  if (Array.isArray(key)) return new PsArray(key as PsValue[])
  return key as PsValue
}

/** Writes text into a string the program gave, and hands back the part that was used. */
function fill(ps: Interpreter, target: PsString, bytes: ArrayLike<number>): void {
  if (bytes.length > target.bytes.length) throw new PsError('rangecheck')
  target.bytes.set(bytes)
  ps.push(new PsString(target.bytes.subarray(0, bytes.length)))
}

function get(ps: Interpreter): PsValue {
  const key = ps.pop()
  const from = ps.pop()
  if (from instanceof PsDict) {
    const value = ps.lookUp(from, key)
    if (value === undefined) throw new PsError('undefined', textOf(key))
    return value
  }
  if (typeof key !== 'number') throw new PsError('typecheck')
  if (from instanceof PsArray && key >= 0 && key < from.length) return from.get(key)
  if (from instanceof PsString && key >= 0 && key < from.bytes.length) return from.bytes[key]
  throw new PsError(from instanceof PsArray || from instanceof PsString ? 'rangecheck' : 'typecheck')
}

function put(ps: Interpreter): void {
  const value = ps.pop()
  const key = ps.pop()
  const into = ps.pop()
  if (into instanceof PsDict) into.map.set(keyOf(key), value)
  else if (into instanceof PsArray && typeof key === 'number') {
    if (key < 0 || key >= into.length) throw new PsError('rangecheck')
    into.set(key, value)
  } else if (into instanceof PsString && typeof key === 'number' && typeof value === 'number') into.bytes[key] = value
  else throw new PsError('typecheck')
}

function part(value: PsValue, from: number, length: number): PsValue {
  if (from < 0 || length < 0) throw new PsError('rangecheck')
  if (value instanceof PsArray && from + length <= value.length) return value.part(from, length)
  if (value instanceof PsString && from + length <= value.bytes.length) {
    return new PsString(value.bytes.subarray(from, from + length), value.exec)
  }
  throw new PsError(value instanceof PsArray || value instanceof PsString ? 'rangecheck' : 'typecheck')
}

function putPart(ps: Interpreter): void {
  const from = ps.pop()
  const at = ps.number()
  const into = ps.pop()
  if (into instanceof PsArray && from instanceof PsArray) from.list().forEach((value, i) => into.set(at + i, value))
  else if (into instanceof PsString && from instanceof PsString) {
    if (at + from.bytes.length > into.bytes.length) throw new PsError('rangecheck')
    into.bytes.set(from.bytes, at)
  } else throw new PsError('typecheck')
}

function copy(ps: Interpreter): void {
  const top = ps.pop()
  if (typeof top === 'number') {
    if (top < 0 || top > ps.stack.length) throw new PsError('rangecheck')
    if (top > 0) ps.push(...ps.stack.slice(-top))
    return
  }
  const from = ps.pop()
  if (top instanceof PsDict && from instanceof PsDict) for (const [key, value] of from.map) top.map.set(key, value)
  else {
    ps.push(top, 0, from)
    putPart(ps)
  }
  const length = from instanceof PsArray ? from.length : from instanceof PsString ? from.bytes.length : 0
  ps.push(top instanceof PsDict ? top : part(top, 0, length))
}

function forall(ps: Interpreter): void {
  const body = ps.pop()
  const over = ps.pop()
  let items: PsValue[][]
  if (over instanceof PsArray) items = over.list().map((value) => [value])
  else if (over instanceof PsString) items = Array.from(over.bytes, (byte) => [byte])
  else if (over instanceof PsDict) items = [...over.map].map(([key, value]) => [fromKey(key), value])
  else throw new PsError('typecheck')
  for (const item of items) {
    ps.push(...item)
    if (!ps.loop(body)) return
  }
}

function count(ps: Interpreter): void {
  const body = ps.pop()
  const [from, by, to] = ps.numbers(3)
  for (let i = from; by >= 0 ? i <= to : i >= to; i += by) {
    ps.push(i)
    if (!ps.loop(body)) return
    if (by === 0) return
  }
}

function stopped(ps: Interpreter): void {
  const body = ps.pop()
  const files = ps.files.length
  const { catching } = ps
  ps.catching += 1
  try {
    ps.guarded(body)
    ps.push(false)
  } catch (error) {
    if (!(error instanceof PsStop) && !(error instanceof PsError) && !(error instanceof RangeError)) throw error
    ps.files.length = files
    const info = ps.system.get('$error')
    if (info instanceof PsDict && !(error instanceof PsStop)) {
      info.set('newerror', true)
      info.set('errorname', new PsName(error instanceof PsError ? error.name : 'limitcheck'))
    }
    ps.push(true)
  } finally {
    ps.catching = catching
  }
}

function bind(ps: Interpreter, procedure: PsArray, seen: Set<PsValue[]>): void {
  if (seen.has(procedure.items)) return
  seen.add(procedure.items)
  for (let i = 0; i < procedure.length; i += 1) {
    const item = procedure.get(i)
    if (item instanceof PsArray && item.exec) bind(ps, item, seen)
    else if (item instanceof PsName && item.exec) {
      const value = ps.find(item.name)
      if (value instanceof PsOperator) procedure.set(i, value)
    }
  }
}

function search(ps: Interpreter, anywhere: boolean): void {
  const wanted = ps.string()
  const all = ps.string()
  const at = anywhere ? all.text.indexOf(wanted.text) : all.text.startsWith(wanted.text) ? 0 : -1
  if (at < 0) {
    ps.push(all, false)
    return
  }
  const { bytes } = all
  const end = at + wanted.bytes.length
  ps.push(new PsString(bytes.subarray(end)), new PsString(bytes.subarray(at, end)))
  if (anywhere) ps.push(new PsString(bytes.subarray(0, at)))
  ps.push(true)
}

function token(ps: Interpreter): void {
  const from = ps.pop()
  const file = from instanceof PsString ? new PsFile(from.bytes) : from
  if (!(file instanceof PsFile)) throw new PsError('typecheck')
  const value = ps.scan(file)
  if (value === END) {
    ps.push(false)
    return
  }
  if (from instanceof PsString) ps.push(new PsString(from.bytes.subarray(file.pos)))
  ps.push(value, true)
}

function openWith(ps: Interpreter): void {
  const name = ps.name()
  let count = 0
  let text = ''
  const top = ps.pop()
  let params: PsDict | null = null
  let source: PsValue = top
  if (name === 'SubFileDecode' && !(top instanceof PsDict)) {
    if (!(top instanceof PsString)) throw new PsError('typecheck')
    text = top.text
    count = ps.number()
    source = ps.pop()
  } else if (top instanceof PsDict) {
    params = top
    source = ps.pop()
    const [n, mark] = [top.get('EODCount'), top.get('EODString')]
    if (typeof n === 'number') count = n
    if (mark instanceof PsString) text = mark.text
  }
  if (source instanceof PsDict) source = ps.pop()
  let file: PsFile
  if (source instanceof PsFile) file = source
  else if (source instanceof PsString) file = new PsFile(source.bytes)
  else if (source instanceof PsArray) {
    const procedure = source
    file = new PsFile(() => {
      const parts = new ByteSink()
      for (;;) {
        ps.guarded(procedure)
        const chunk = ps.string().bytes
        if (chunk.length === 0) return parts.bytes
        for (const byte of chunk) parts.push(byte)
      }
    })
  } else throw new PsError('typecheck')
  const filter = openFilter(name, file, params, { count, text }, ps.options.decodeJpeg)
  if (!filter) throw new PsError('undefined', name)
  ps.push(filter)
}

const LINE_ENDS = [10, 13]

/** The scrambled part of a Type 1 font, written as bytes or as hex. */
function eexec(ps: Interpreter): void {
  const source = ps.pop()
  const file = source instanceof PsString ? new PsFile(source.bytes) : source
  if (!(file instanceof PsFile)) throw new PsError('typecheck')
  while ([9, 32, ...LINE_ENDS].includes(file.bytes[file.pos])) file.pos += 1
  const start = file.pos
  const rest = file.bytes.subarray(start)
  const hex = /^[0-9a-fA-F\s]{4}/.test(String.fromCharCode(...rest.subarray(0, 4)))
  let packed = rest
  /** Where each byte ended in the file, to go on from there. */
  let ends: Uint32Array | null = null
  if (hex) {
    packed = new Uint8Array(rest.length >> 1)
    ends = new Uint32Array(packed.length)
    let n = 0
    let high = -1
    for (let i = 0; i < rest.length; i += 1) {
      const digit = parseInt(String.fromCharCode(rest[i]), 16)
      if (Number.isNaN(digit)) continue
      if (high < 0) high = digit
      else {
        packed[n] = high * 16 + digit
        ends[n] = i + 1
        n += 1
        high = -1
      }
    }
    packed = packed.subarray(0, n)
  }
  const plain = new PsFile(decrypt(packed, 55665, 4))
  ps.dicts.push(ps.system)
  ps.runFile(plain)
  const used = Math.min(plain.pos + 4, packed.length)
  file.pos = start + (ends ? ends[Math.max(0, used - 1)] ?? 0 : used)
  const at = ps.dicts.lastIndexOf(ps.system)
  if (at > 0) ps.dicts.splice(at, 1)
}

function execOnce(ps: Interpreter): void {
  const value = ps.pop()
  if (value instanceof PsName && value.exec) ps.step(value)
  else ps.guarded(value)
}

function resource(ps: Interpreter, category: string): PsDict {
  const found = ps.resources.get(category) ?? new PsDict()
  ps.resources.set(category, found)
  return found
}

const math = (run: (a: number) => number): ((ps: Interpreter) => void) => (ps) => ps.push(run(ps.number()))
const math2 = (run: (a: number, b: number) => number): ((ps: Interpreter) => void) => (ps) => {
  const [a, b] = ps.numbers(2)
  ps.push(run(a, b))
}
const logic = (bits: (a: number, b: number) => number, plain: (a: boolean, b: boolean) => boolean): ((ps: Interpreter) => void) => (ps) => {
  const b = ps.pop()
  const a = ps.pop()
  if (typeof a === 'boolean' && typeof b === 'boolean') ps.push(plain(a, b))
  else if (typeof a === 'number' && typeof b === 'number') ps.push(bits(a, b))
  else throw new PsError('typecheck')
}
const compare = (run: (a: number | string, b: number | string) => boolean): ((ps: Interpreter) => void) => (ps) => {
  const [b, a] = [ps.pop(), ps.pop()]
  if (typeof a === 'number' && typeof b === 'number') ps.push(run(a, b))
  else if (a instanceof PsString && b instanceof PsString) ps.push(run(a.text, b.text))
  else throw new PsError('typecheck')
}
const drop = (n: number): ((ps: Interpreter) => void) => (ps) => {
  for (let i = 0; i < n; i += 1) ps.pop()
}
const give = (...values: PsValue[]): ((ps: Interpreter) => void) => (ps) => ps.push(...values)
const DEGREES = Math.PI / 180

function divided(a: number, b: number): number {
  if (b === 0) throw new PsError('undefinedresult')
  return a / b
}

export const dataOperators: Operators = {
  // Stack
  pop: drop(1),
  exch: (ps) => { const [b, a] = [ps.pop(), ps.pop()]; ps.push(b, a) },
  dup: (ps) => { const a = ps.pop(); ps.push(a, a) },
  copy,
  index: (ps) => {
    const n = ps.number()
    const value = ps.stack[ps.stack.length - 1 - n]
    if (n < 0 || value === undefined) throw new PsError('stackunderflow')
    ps.push(value)
  },
  roll: (ps) => {
    const [n, by] = ps.numbers(2)
    if (n < 0 || n > ps.stack.length) throw new PsError('rangecheck')
    if (n === 0) return
    const top = ps.stack.splice(ps.stack.length - n)
    const cut = ((-by % n) + n) % n
    ps.push(...top.slice(cut), ...top.slice(0, cut))
  },
  clear: (ps) => { ps.stack.length = 0 },
  count: (ps) => ps.push(ps.stack.length),
  cleartomark: (ps) => { ps.toMark() },
  counttomark: (ps) => {
    let n = 0
    while (n < ps.stack.length && !(ps.stack[ps.stack.length - 1 - n] instanceof PsMark)) n += 1
    if (n === ps.stack.length) throw new PsError('unmatchedmark')
    ps.push(n)
  },

  // Numbers
  add: math2((a, b) => a + b),
  sub: math2((a, b) => a - b),
  mul: math2((a, b) => a * b),
  div: math2(divided),
  idiv: math2((a, b) => Math.trunc(divided(a, b))),
  mod: math2((a, b) => { divided(a, b); return a % b }),
  neg: math((a) => -a),
  abs: math(Math.abs),
  ceiling: math(Math.ceil),
  floor: math(Math.floor),
  round: math(Math.round),
  truncate: math(Math.trunc),
  sqrt: math((a) => { if (a < 0) throw new PsError('rangecheck'); return Math.sqrt(a) }),
  sin: math((a) => Math.sin(a * DEGREES)),
  cos: math((a) => Math.cos(a * DEGREES)),
  atan: math2((a, b) => { const angle = Math.atan2(a, b) / DEGREES; return angle < 0 ? angle + 360 : angle }),
  exp: math2((a, b) => a ** b),
  ln: math(Math.log),
  log: math(Math.log10),
  max: math2(Math.max),
  min: math2(Math.min),
  rand: (ps) => { ps.random.seed = (ps.random.seed * 16807) % 2147483647; ps.push(ps.random.seed) },
  srand: (ps) => { ps.random.seed = (Math.abs(Math.trunc(ps.number())) % 2147483646) + 1 },
  rrand: (ps) => ps.push(ps.random.seed),
  bitshift: math2((a, b) => (b >= 0 ? a << b : a >>> -b)),

  // Comparison
  eq: (ps) => ps.push(same(ps.pop(), ps.pop())),
  ne: (ps) => ps.push(!same(ps.pop(), ps.pop())),
  gt: compare((a, b) => a > b),
  ge: compare((a, b) => a >= b),
  lt: compare((a, b) => a < b),
  le: compare((a, b) => a <= b),
  and: logic((a, b) => a & b, (a, b) => a && b),
  or: logic((a, b) => a | b, (a, b) => a || b),
  xor: logic((a, b) => a ^ b, (a, b) => a !== b),
  not: (ps) => { const a = ps.pop(); ps.push(typeof a === 'number' ? ~a : !a) },

  // Arrays, strings and dictionaries
  array: (ps) => ps.push(new PsArray(new Array<PsValue>(Math.min(ps.number(), 1e7)).fill(null))),
  string: (ps) => ps.push(new PsString(new Uint8Array(Math.min(ps.number(), 1e8)))),
  dict: (ps) => ps.push(new PsDict([], ps.number())),
  packedarray: (ps) => { const n = ps.number(); ps.push(new PsArray(n > 0 ? ps.stack.splice(-n) : [])) },
  setpacking: drop(1),
  currentpacking: give(false),
  ']': (ps) => ps.push(new PsArray(ps.toMark())),
  '>>': (ps) => {
    const items = ps.toMark()
    const dict = new PsDict([], items.length)
    for (let i = 0; i + 1 < items.length; i += 2) dict.map.set(keyOf(items[i]), items[i + 1])
    ps.push(dict)
  },
  length: (ps) => {
    const value = ps.pop()
    if (value instanceof PsArray) ps.push(value.length)
    else if (value instanceof PsString) ps.push(value.bytes.length)
    else if (value instanceof PsDict) ps.push(value.map.size)
    else if (value instanceof PsName) ps.push(value.name.length)
    else throw new PsError('typecheck')
  },
  maxlength: (ps) => { const dict = ps.dict(); ps.push(Math.max(dict.capacity, dict.map.size)) },
  get: (ps) => ps.push(get(ps)),
  put,
  getinterval: (ps) => { const [from, length] = ps.numbers(2); ps.push(part(ps.pop(), from, length)) },
  putinterval: putPart,
  aload: (ps) => { const array = ps.array(); ps.push(...array.list(), array) },
  astore: (ps) => {
    const array = ps.array()
    if (array.length > ps.stack.length) throw new PsError('stackunderflow')
    for (let i = array.length - 1; i >= 0; i -= 1) array.set(i, ps.pop())
    ps.push(array)
  },
  forall,
  search: (ps) => search(ps, true),
  anchorsearch: (ps) => search(ps, false),
  token,
  begin: (ps) => { ps.dicts.push(ps.dict()) },
  end: (ps) => { if (ps.dicts.length <= 3) throw new PsError('dictstackunderflow'); ps.dicts.pop() },
  def: (ps) => { const value = ps.pop(); ps.currentDict.map.set(keyOf(ps.pop()), value) },
  undef: (ps) => { const key = ps.pop(); ps.dict().map.delete(keyOf(key)) },
  load: (ps) => {
    const key = ps.pop()
    for (let i = ps.dicts.length - 1; i >= 0; i -= 1) {
      const value = ps.lookUp(ps.dicts[i], key)
      if (value !== undefined) {
        ps.push(value)
        return
      }
    }
    throw new PsError('undefined', textOf(key))
  },
  store: (ps) => {
    const value = ps.pop()
    const key = keyOf(ps.pop())
    const holder = [...ps.dicts].reverse().find((dict) => dict.map.has(key)) ?? ps.currentDict
    holder.map.set(key, value)
  },
  known: (ps) => { const key = ps.pop(); ps.push(ps.dict().map.has(keyOf(key))) },
  where: (ps) => {
    const key = keyOf(ps.pop())
    const holder = [...ps.dicts].reverse().find((dict) => dict.map.has(key))
    if (holder) ps.push(holder, true)
    else ps.push(false)
  },
  currentdict: (ps) => ps.push(ps.currentDict),
  countdictstack: (ps) => ps.push(ps.dicts.length),
  dictstack: (ps) => { const array = ps.array(); ps.dicts.forEach((dict, i) => array.set(i, dict)); ps.push(array.part(0, ps.dicts.length)) },
  cleardictstack: (ps) => { ps.dicts.length = 3 },

  // Kinds and conversions
  type: (ps) => ps.push(new PsName(typeName(ps.pop()), true)),
  cvlit: (ps) => {
    const value = ps.pop()
    if (value instanceof PsName) ps.push(new PsName(value.name))
    else if (value instanceof PsArray) ps.push(value.as(false))
    else if (value instanceof PsString) ps.push(new PsString(value.bytes))
    else ps.push(value instanceof PsProgram ? value.file : value)
  },
  cvx: (ps) => {
    const value = ps.pop()
    if (value instanceof PsName) ps.push(new PsName(value.name, true))
    else if (value instanceof PsArray) ps.push(value.as(true))
    else if (value instanceof PsString) ps.push(new PsString(value.bytes, true))
    else ps.push(value instanceof PsFile ? new PsProgram(value) : value)
  },
  xcheck: (ps) => {
    const value = ps.pop()
    ps.push(value instanceof PsOperator || value instanceof PsProgram
      || ((value instanceof PsName || value instanceof PsArray || value instanceof PsString) && value.exec))
  },
  cvi: (ps) => { const value = ps.pop(); ps.push(Math.trunc(typeof value === 'number' ? value : Number(textOf(value)) || 0)) },
  cvr: (ps) => { const value = ps.pop(); ps.push(typeof value === 'number' ? value : Number(textOf(value)) || 0) },
  cvn: (ps) => { const value = ps.string(); ps.push(new PsName(value.text, value.exec)) },
  cvs: (ps) => { const target = ps.string(); fill(ps, target, PsString.of(textOf(ps.pop())).bytes) },
  cvrs: (ps) => {
    const target = ps.string()
    const [value, radix] = ps.numbers(2)
    fill(ps, target, PsString.of(radix === 10 ? String(value) : (Math.trunc(value) >>> 0).toString(radix).toUpperCase()).bytes)
  },
  readonly: () => {},
  executeonly: () => {},
  noaccess: () => {},
  rcheck: (ps) => { ps.pop(); ps.push(true) },
  wcheck: (ps) => { ps.pop(); ps.push(true) },
  // Everything here lives in one memory, so nothing has to be copied to the global one.
  gcheck: (ps) => { ps.pop(); ps.push(true) },

  // Control
  exec: execOnce,
  if: (ps) => { const body = ps.pop(); if (ps.boolean()) ps.run(body) },
  ifelse: (ps) => { const [no, yes] = [ps.pop(), ps.pop()]; ps.run(ps.boolean() ? yes : no) },
  for: count,
  repeat: (ps) => { const body = ps.pop(); for (let n = ps.number(); n > 0; n -= 1) if (!ps.loop(body)) return },
  loop: (ps) => { const body = ps.pop(); while (ps.loop(body)); },
  exit: () => { throw new PsExit() },
  stop: () => { throw new PsStop() },
  stopped,
  quit: () => { throw new PsQuit() },
  countexecstack: give(1),
  execstack: () => {},
  bind: (ps) => { const value = ps.pop(); if (value instanceof PsArray) bind(ps, value, new Set()); ps.push(value) },
  save: (ps) => { ps.graphics.save(); ps.push(new PsSave(ps.graphics.depth)) },
  restore: (ps) => {
    const saved = ps.pop()
    if (!(saved instanceof PsSave)) throw new PsError('typecheck')
    ps.graphics.restoreTo(saved.depth)
  },
  setglobal: drop(1),
  currentglobal: give(false),
  vmstatus: give(1, 1e6, 1e9),
  vmreclaim: drop(1),
  setvmthreshold: drop(1),
  usertime: give(0),
  realtime: give(0),
  setuserparams: drop(1),
  setsystemparams: drop(1),
  currentuserparams: (ps) => ps.push(new PsDict()),
  currentsystemparams: (ps) => ps.push(new PsDict()),
  startjob: (ps) => { ps.pop(); ps.pop(); ps.push(false) },
  exitserver: drop(1),
  handleerror: () => {},

  // Resources
  findresource: (ps) => {
    const category = ps.name()
    const key = ps.pop()
    if (category === 'Font') {
      ps.push(key)
      ps.run(ps.system.get('findfont') ?? null)
      return
    }
    const found = ps.lookUp(resource(ps, category), key)
    if (found !== undefined) ps.push(found)
    else if (category === 'ProcSet' || category === 'Category') ps.push(ps.statusDict(textOf(key)))
    else if (category === 'Encoding') ps.push(ps.find(textOf(key)) ?? null)
    else throw new PsError('undefinedresource', textOf(key))
  },
  defineresource: (ps) => {
    const category = ps.name()
    if (category === 'Font') {
      ps.run(ps.system.get('definefont') ?? null)
      return
    }
    const value = ps.pop()
    resource(ps, category).map.set(keyOf(ps.pop()), value)
    ps.push(value)
  },
  undefineresource: (ps) => { const category = ps.name(); resource(ps, category).map.delete(keyOf(ps.pop())) },
  resourcestatus: (ps) => {
    const category = ps.name()
    if (resource(ps, category).map.has(keyOf(ps.pop()))) ps.push(0, 0, true)
    else ps.push(false)
  },
  resourceforall: drop(4),

  // Files
  currentfile: (ps) => ps.push(ps.files[ps.files.length - 1] ?? new PsFile(new Uint8Array())),
  filter: openWith,
  eexec,
  closefile: (ps) => { ps.file().close() },
  flushfile: (ps) => { ps.file().skip() },
  resetfile: drop(1),
  fileposition: (ps) => ps.push(ps.file().pos),
  setfileposition: (ps) => { const at = ps.number(); ps.file().pos = at },
  flush: () => {},
  status: (ps) => { const value = ps.pop(); ps.push(value instanceof PsFile && !value.closed) },
  bytesavailable: (ps) => { const file = ps.file(); ps.push(file.bytes.length - file.pos) },
  read: (ps) => { const byte = ps.file().read(); if (byte < 0) ps.push(false); else ps.push(byte, true) },
  readstring: (ps) => {
    const target = ps.string()
    const bytes = ps.file().take(target.bytes.length)
    fill(ps, target, bytes)
    ps.push(bytes.length === target.bytes.length)
  },
  readhexstring: (ps) => {
    const target = ps.string()
    const file = ps.file()
    let digits = ''
    for (let byte = 0; digits.length < target.bytes.length * 2 && (byte = file.read()) !== -1;) {
      const c = String.fromCharCode(byte)
      if (/[0-9a-fA-F]/.test(c)) digits += c
    }
    fill(ps, target, (digits.match(/../g) ?? []).map((pair) => parseInt(pair, 16)))
    ps.push(digits.length === target.bytes.length * 2)
  },
  readline: (ps) => {
    const target = ps.string()
    const file = ps.file()
    const line: number[] = []
    let byte = file.read()
    for (; byte !== -1 && !LINE_ENDS.includes(byte); byte = file.read()) line.push(byte)
    if (byte === 13 && file.bytes[file.pos] === 10) file.pos += 1
    fill(ps, target, line)
    ps.push(byte !== -1)
  },
  print: drop(1),
  '=': drop(1),
  '==': drop(1),
  stack: () => {},
  pstack: () => {},
  write: drop(2),
  writestring: drop(2),
  writehexstring: drop(2),
  echo: drop(1),
}
