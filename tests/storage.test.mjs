import assert from 'node:assert/strict'
import test from 'node:test'
import path from 'node:path'
import fs from 'node:fs'
import { initialState } from '../src/model.ts'
import { prepareStorage, readSettings, writeSettings } from '../src/storage.ts'

test('old exports use the selected folders and a bad restore cannot overwrite settings', () => {
  const dir = fs.mkdtempSync(path.resolve('.test-config-'))
  const file = path.join(dir, 'deck.json')
  const paths = { profile: dir, session: path.join(dir, 'sessions') }
  const state = initialState()
  const original = '\uFEFF' + JSON.stringify(state)
  fs.writeFileSync(file, original)
  assert.deepEqual(readSettings(file, paths), { state, storage: paths, hasStorage: false })
  assert.throws(() => writeSettings(file, { ...state, active: 'missing' }, paths, true))
  assert.equal(fs.readFileSync(file, 'utf8'), original)
  writeSettings(file, state, paths, true)
  assert.deepEqual(readSettings(file, { profile: dir, session: dir }), { state, storage: paths, hasStorage: true })
  const backup = fs.readdirSync(dir).find((name) => name.endsWith('.bak'))
  assert.equal(fs.readFileSync(path.join(dir, backup), 'utf8'), original)
  fs.unlinkSync(path.join(dir, backup))
  fs.unlinkSync(file)
  fs.rmdirSync(dir)
})

test('storage rejects relative paths, drive roots and files inside the installation', () => {
  const install = path.resolve('out', 'MyTweetDeck-win32-x64')
  for (const value of ['relative', path.parse(install).root, install, path.join(install, 'data')]) {
    assert.throws(() => prepareStorage({ profile: value, session: value }, install))
  }
})
