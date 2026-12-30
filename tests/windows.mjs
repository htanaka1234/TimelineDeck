import assert from 'node:assert/strict'
import { setTimeout as wait } from 'node:timers/promises'

// A hidden Windows compositor can drop to one frame per second after
// pointer input, even with JS throttling disabled. Keep requesting changed
// frames for Playwright's hit tests without displaying or recording them.
export async function paintHiddenWindow(app, page, ready = '.app') {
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
  // firstWindow() can resolve before the initial navigation commits.
  await page.waitForSelector(ready)
}

// A committed navigation can still show the previous frame. Only send the
// native click once, after Chromium has painted and the target owns the point.
export async function clickGuest(app, url, selector, { x, y, shift = false }) {
  await until(
    () =>
      app.evaluate(
        async ({ webContents }, { url, selector, x, y, shift }) => {
          const wc = webContents.getAllWebContents().find((w) => w.getURL() === url)
          if (!wc || wc.isLoadingMainFrame()) return false
          const hit = await wc.executeJavaScript(`new Promise(resolve => {
            const timeout = setTimeout(() => resolve(false), 3000)
            requestAnimationFrame(() => requestAnimationFrame(() => {
              clearTimeout(timeout)
              resolve(!!document.elementFromPoint(${x}, ${y})?.closest(${JSON.stringify(selector)}))
            }))
          })`)
          if (!hit || wc.isDestroyed() || wc.getURL() !== url || wc.isLoadingMainFrame()) return false
          wc.focus()
          for (const type of ['mouseDown', 'mouseUp'])
            wc.sendInputEvent({ type, button: 'left', x, y, clickCount: 1, modifiers: shift ? ['shift'] : [] })
          return true
        },
        { url, selector, x: Math.round(x), y: Math.round(y), shift },
      ),
    `Expected ${selector} at (${x}, ${y}) in ${url}`,
  )
}

// Measure elapsed time including IPC. Counting polls gives very different
// deadlines on a busy Windows runner and on a local machine.
export async function until(check, message, ms = 12000, interval = 80) {
  const end = performance.now() + ms
  while (!(await check())) {
    if (performance.now() >= end) throw Error(message + ' (waited ' + ms + ' ms)')
    await wait(interval)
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
  await Promise.all([
    panel.waitForEvent('close'),
    button.click().catch((error) => {
      if (!panel.isClosed() || !error.message.includes('Target page, context or browser has been closed'))
        throw error
    }),
  ])
  // Windows share a renderer. The panel can disappear before the others have
  // drawn the change that it made, so give their queued updates a turn.
  await Promise.all(
    app.windows().map((page) =>
      page
        .evaluate(() => new Promise((resolve) => setTimeout(resolve, 50)))
        .catch((error) => {
          if (!page.isClosed()) throw error
        }),
    ),
  )
}

// Whether a tile or an account has a value of its own for this section.
export const changedHere = async (panel, key) =>
  (await panel.locator(`[data-setting="${key}"] .override-state[data-changed]`).count()) === 1
export const resetSection = (panel, key) =>
  panel.locator(`[data-setting="${key}"] .override-state[data-changed] .link`).click()

// Number fields save with Enter or when they lose the focus, not while typing.
export async function setNumber(input, value) {
  await input.fill(String(value))
  await input.press('Enter')
}

export const panelSwitch = async (app, name, on) =>
  (await panelWindow(app)).getByRole('switch', { name }).setChecked(on)

// Click a switch once and record its state until the change settles. A
// controlled switch must not show its previous value after the click while the
// main process commits the change and broadcasts it to every window.
export async function steadySwitch(panel, name, on) {
  const input = panel.getByRole('switch', { name })
  assert.equal(await input.isChecked(), !on)
  // Start sampling at the real pointer input, however long the runner takes to send it.
  await input.evaluate((el) => {
    const seen = [el.checked]
    window.switchStates = undefined
    const sample = (end) => {
      const now = el.isConnected ? el.checked : null
      if (seen.at(-1) !== now) seen.push(now)
      if (performance.now() < end) setTimeout(sample, 0, end)
      else window.switchStates = seen
    }
    document.addEventListener('pointerdown', () => sample(performance.now() + 600), { capture: true, once: true })
  })
  await input.click()
  await until(() => panel.evaluate(() => !!window.switchStates), name + ' was not sampled after a click')
  assert.deepEqual(
    await panel.evaluate(() => window.switchStates),
    [!on, on],
    name + ' should not flip back after a click',
  )
}

// A window that closes by a script can go before Playwright gets the reply to that script.
export async function closingWindow(page, action) {
  try {
    await action
  } catch (error) {
    if (!page.isClosed() || !error.message.includes('Target page, context or browser has been closed')) throw error
  }
}
