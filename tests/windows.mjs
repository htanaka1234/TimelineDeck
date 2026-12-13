import { setTimeout as wait } from 'node:timers/promises'

// A hidden Windows compositor can drop to one frame per second after
// pointer input, even with JS throttling disabled. Keep requesting changed
// frames for Playwright's hit tests without displaying or recording them.
export async function paintHiddenWindow(app, page) {
  const win = await app.browserWindow(page)
  await app.evaluate(
    ({ app, BrowserWindow }, id) => {
      const paint = (win) => {
        win.webContents.setBackgroundThrottling(false)
        win.webContents.beginFrameSubscription(true, () => {})
      }
      const deck = BrowserWindow.fromId(id)
      globalThis.testDeck = deck
      paint(deck)
      app.on('browser-window-created', (_, win) => paint(win))
    },
    await win.evaluate((win) => win.id),
  )
}

// Measure elapsed time including IPC. Counting polls gives very different
// deadlines on a busy Windows runner and on a local machine.
export async function until(check, message, ms = 12000) {
  const end = performance.now() + ms
  while (!(await check())) {
    if (performance.now() >= end) throw Error(message + ' (waited ' + ms + ' ms)')
    await wait(80)
  }
}

// Only replace the idle reading. Keep real Electron timers and all
// WebContents running even on a build machine with no physical input.
export async function setIdleSeconds(app, seconds) {
  await app.evaluate(({ powerMonitor }, seconds) => {
    powerMonitor.getSystemIdleTime = () => seconds
  }, seconds)
}

export async function panelWindow(app, name = '') {
  const deadline = Date.now() + 10000
  while (Date.now() < deadline) {
    for (const page of app.windows().reverse()) {
      if (page.isClosed() || !page.url().startsWith('file:')) continue
      const ready = await page
        .evaluate(
          (key) =>
            (!key || window.name === 'deck-' + key || (key === 'edit' && window.name.startsWith('deck-edit-'))) &&
            !!document.querySelector('.panel-window > :is(dialog[open],.lightbox)'),
          name,
        )
        .catch(() => false)
      if (ready) {
        return page
      }
    }
    await wait(60)
  }
  throw Error('Missing panel window ' + name)
}

export const panelClick = async (app, name, kind) =>
  (await panelWindow(app, kind)).getByRole('button', { name, exact: true }).first().click()

// Wait for native teardown before sending input or reopening the same panel.
export async function closePanel(app, name, kind) {
  const panel = await panelWindow(app, kind)
  const button = panel.getByRole('button', { name, exact: true }).first()
  await Promise.all([panel.waitForEvent('close'), button.click()])
}

export const panelSwitch = async (app, name, on) =>
  (await panelWindow(app)).getByRole('switch', { name }).setChecked(on)
