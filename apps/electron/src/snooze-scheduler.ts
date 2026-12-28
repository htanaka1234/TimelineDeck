import { WebContentsView, type Session } from 'electron'
import path from 'node:path'
import type { Topic } from '@timelinedeck/core/model'

const minute = 60000
const day = 24 * 60 * minute
type Account = { topics: Topic[]; next: number; renewal?: number; view?: WebContentsView }
export class Snoozes {
  private accounts = new Map<string, Account>()
  private active = new Set<string>()
  private timer?: ReturnType<typeof setTimeout>
  constructor(private sessionFor: (profile: string) => Session) {}

  sync(requested: Map<string, Topic[]>, visible: Set<string>) {
    this.active = visible
    for (const [id, account] of this.accounts) {
      if (account.topics.join() !== requested.get(id)?.join()) {
        account.view?.webContents.close()
        this.accounts.delete(id)
      } else if (!visible.has(id) && account.view) {
        if (account.next === Infinity) account.next = Date.now()
        account.view.webContents.close()
      }
    }
    for (const [id, topics] of requested) {
      if (!this.accounts.has(id)) this.accounts.set(id, { topics, next: Date.now() + 1000 })
    }
    this.schedule()
  }
  recheck(profile: string) {
    const account = this.accounts.get(profile)
    if (!account) return
    account.next = Date.now() + 2500
    this.schedule()
  }
  private schedule() {
    clearTimeout(this.timer)
    let due = Infinity
    for (const [id, account] of this.accounts) {
      if (this.active.has(id) && !account.view) due = Math.min(due, account.next)
    }
    if (!Number.isFinite(due)) return
    this.timer = setTimeout(
      () => {
        for (const [id, account] of this.accounts) {
          if (this.active.has(id) && !account.view && account.next <= Date.now()) this.check(id, account)
        }
        this.schedule()
      },
      Math.max(0, due - Date.now()),
    )
  }
  // A temporary isolated Home page keeps the interactive column, its
  // selected tab, focus and scroll position intact. Share only its session.
  private check(profile: string, account: Account) {
    const view = new WebContentsView({
      webPreferences: {
        session: this.sessionFor(profile),
        sandbox: true,
        contextIsolation: true,
        nodeIntegration: false,
        preload: path.join(__dirname, 'snooze.cjs'),
        backgroundThrottling: false,
      },
    })
    view.setBounds({ x: 0, y: 0, width: 900, height: 800 })
    const wc = view.webContents
    account.view = view
    account.next = Infinity
    const retry = Date.now() + 5 * minute
    const timeout = setTimeout(() => wc.close(), 35000)
    wc.once('destroyed', () => {
      clearTimeout(timeout)
      account.view = undefined
      if (account.next === Infinity) account.next = retry
      this.schedule()
    })
    wc.setAudioMuted(true)
    wc.setWindowOpenHandler(() => ({ action: 'deny' }))
    wc.on('will-navigate', (e) => e.preventDefault())
    wc.once('dom-ready', () => {
      if (wc.getURL() === 'https://x.com/home') wc.send('snooze', account.topics)
      else wc.close()
    })
    wc.on('ipc-message', (event, channel, ok, changed) => {
      if (channel !== 'snoozed' || event.senderFrame !== wc.mainFrame) return
      if (ok) {
        const now = Date.now()
        // An already-enabled switch may have been set from a different
        // client, so also check for earlier expiry or manual changes.
        if (!account.renewal || now >= account.renewal || changed) account.renewal = now + day + 5000
        account.next = Math.min(account.next, account.renewal, now + 15 * minute)
      }
      wc.close()
    })
    void wc.loadURL('https://x.com/home').catch(() => {
      if (!wc.isDestroyed()) wc.close()
    })
  }
}
