import { executablePath } from './executable.mjs'
import assert from 'node:assert/strict'
import { mkdtemp } from 'node:fs/promises'
import path from 'node:path'
import { _electron } from 'playwright-core'
import { closePanel, paintHiddenWindow, panelWindow, steadySwitch } from './windows.mjs'

const dir = await mkdtemp(path.resolve('.test-hardware-'))
const { ELECTRON_RUN_AS_NODE: unused, ...env } = process.env
const label = 'ハードウェアアクセラレーションを使用する'

async function launch(expected, flags = [], change) {
  const app = await _electron.launch({
    executablePath,
    args: [
      ...(executablePath ? [] : ['.']),
      '--test-deck',
      '--user-data-dir=' + dir,
      // Without a GPU, Chromium would report acceleration as off by itself.
      '--use-angle=swiftshader',
      '--enable-unsafe-swiftshader',
      '--ignore-gpu-blocklist',
      ...flags,
    ],
    env,
  })
  const enabled = () => app.evaluate(({ app }) => app.isHardwareAccelerationEnabled())
  try {
    const page = await app.firstWindow()
    await paintHiddenWindow(app, page)
    assert.equal(await enabled(), expected)
    if (change === undefined) return
    await page.getByRole('button', { name: '設定', exact: true }).first().click()
    const settings = await panelWindow(app, 'settings')
    await steadySwitch(settings, label, change)
    // The browser is already running, so the choice waits for the next launch.
    assert.equal(await enabled(), expected)
    await closePanel(app, '閉じる', 'settings')
  } finally {
    await app.close()
  }
}

await launch(true, [], false)
await launch(false)
await launch(true, ['--hardware'])
await launch(false, [], true)
await launch(true)
await launch(false, ['--software'])
console.log('Hardware acceleration follows the setting after a restart')
