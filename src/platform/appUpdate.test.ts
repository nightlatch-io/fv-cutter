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

/** Run with: npx tsx src/platform/appUpdate.test.ts */

import { createUpdateFlow, type PendingUpdate, type UpdateState } from './appUpdate'

function assert(cond: boolean, msg: string) {
  if (!cond) throw new Error('FAIL: ' + msg)
}

function setup(options: { update?: Partial<PendingUpdate> | null; checkError?: string; dirty?: boolean; discard?: boolean } = {}) {
  const states: UpdateState[] = []
  const calls: string[] = []
  const world = { dirty: options.dirty ?? false, discard: options.discard ?? false }
  const update: PendingUpdate | null = options.update === null ? null : {
    version: '0.2.8',
    notes: 'Faster 3D view',
    download: async (onProgress) => { calls.push('download'); onProgress(50) },
    install: async () => { calls.push('install') },
    ...options.update,
  }
  const flow = createUpdateFlow({
    currentVersion: async () => '0.2.7',
    check: async () => {
      calls.push('check')
      if (options.checkError) throw new Error(options.checkError)
      return update
    },
    hasUnsavedChanges: () => world.dirty,
    confirmDiscardChanges: async () => { calls.push('confirm'); return world.discard },
    restart: async () => { calls.push('restart') },
  }, (state) => states.push(state))
  return { flow, states, calls, world, last: () => states[states.length - 1]?.kind }
}

async function testChecks() {
  const quietNone = setup({ update: null })
  await quietNone.flow.check({ quiet: true })
  assert(quietNone.states.length === 0, 'launch check says nothing when up to date')

  const quietOffline = setup({ checkError: 'offline' })
  await quietOffline.flow.check({ quiet: true })
  assert(quietOffline.states.length === 0, 'launch check says nothing when offline')

  const manualNone = setup({ update: null })
  await manualNone.flow.check({ quiet: false })
  assert(JSON.stringify(manualNone.states) === JSON.stringify([{ kind: 'checking' }, { kind: 'current', version: '0.2.7' }]), 'manual check reports the running version')

  const manualOffline = setup({ checkError: 'offline' })
  await manualOffline.flow.check({ quiet: false })
  assert(manualOffline.last() === 'failed', 'manual check reports a failure')

  const found = setup()
  await found.flow.check({ quiet: true })
  assert(found.last() === 'available', 'launch check announces an update')
  assert(found.calls.join() === 'check', 'nothing is downloaded before the user asks')
}

async function testInstall() {
  const clean = setup()
  await clean.flow.check({ quiet: true })
  await clean.flow.install()
  assert(clean.calls.join() === 'check,download,install,restart', 'saved project: download, install, restart')

  const failing = setup({ update: { install: async () => { throw new Error('bad signature') } } })
  await failing.flow.check({ quiet: true })
  await failing.flow.install()
  const state = failing.states[failing.states.length - 1]
  assert(state.kind === 'failed' && state.message === 'bad signature', 'a failed install is reported')
  assert(!failing.calls.includes('restart'), 'a failed install does not restart the app')
}

async function testUnsavedChanges() {
  const t = setup({ dirty: true })
  await t.flow.check({ quiet: true })
  await t.flow.install()
  assert(t.last() === 'ready' && !t.calls.includes('install'), 'unsaved work holds the install back')

  await t.flow.restartNow()
  assert(t.calls.includes('confirm') && !t.calls.includes('install'), 'declining to discard keeps the app open')

  t.flow.dismiss()
  await t.flow.check({ quiet: false })
  assert(t.last() === 'ready', 'a downloaded update is offered again without downloading twice')

  t.world.dirty = false
  await t.flow.restartNow()
  assert(t.calls.filter((c) => c === 'download').length === 1, 'downloaded once')
  assert(t.calls.slice(-2).join() === 'install,restart', 'installs once the work is saved')

  const discard = setup({ dirty: true, discard: true })
  await discard.flow.check({ quiet: true })
  await discard.flow.install()
  await discard.flow.restartNow()
  assert(discard.calls.slice(-3).join() === 'confirm,install,restart', 'agreeing to discard installs')
}

async function testBusy() {
  let finish = () => {}
  const t = setup({ update: { download: () => new Promise<void>((resolve) => { finish = resolve }) } })
  await t.flow.check({ quiet: true })
  const installing = t.flow.install()
  t.flow.dismiss()
  await t.flow.check({ quiet: false })
  assert(t.last() === 'downloading', 'a running download is not interrupted')
  finish()
  await installing
  assert(t.calls.filter((c) => c === 'install').length === 1, 'installs once')
}

await testChecks()
await testInstall()
await testUnsavedChanges()
await testBusy()
console.log('All appUpdate tests passed.')
