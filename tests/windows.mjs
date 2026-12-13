import { setTimeout as wait } from 'node:timers/promises'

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
      if (page.isClosed() || page.url() !== 'about:blank') continue
      const ready = await page
        .evaluate(
          (key) =>
            (!key || window.name === 'deck-' + key || (key === 'edit' && window.name.startsWith('deck-edit-'))) &&
            !!document.querySelector('.panel-window > :is(dialog[open],.lightbox)'),
          name,
        )
        .catch(() => false)
      if (ready) {
        page.setDefaultTimeout(9000)
        return page
      }
    }
    await wait(60)
  }
  throw Error('Missing panel window ' + name)
}

export const panelClick = async (app, name, kind) =>
  (await panelWindow(app, kind)).getByRole('button', { name, exact: true }).first().click()

export const panelSwitch = async (app, name, on) =>
  (await panelWindow(app)).getByRole('switch', { name }).setChecked(on)
