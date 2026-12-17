import { BrowserWindow, dialog, shell, type Session } from 'electron'
import fs from 'node:fs'
import path from 'node:path'
import { extract, fetchBytes, githubRepo } from '@timelinedeck/platform/archive'
import { permissionChanges, unpackStore } from '@timelinedeck/platform/chrome-store'
import { showPopup, webAction } from './extension-popup'
import {
  chromeStoreId,
  webExtensionProfile,
  webUrl,
  type Addon,
  type Box,
  type AddonCommand,
} from '@timelinedeck/core/model'

type Settings = {
  feedback?: string
  storeId?: string
  repo?: string
  tag?: string
  defaultOn?: boolean
  profiles: Record<string, boolean>
}
type Source = { storeId: string } | { repo: string }
const feedbackFolder = /^\.feedback-[a-zA-Z0-9]{6}$/
type Release = { tag_name: string; assets: { name: string; browser_download_url: string }[] }

function manifest(dir: string) {
  const m = JSON.parse(fs.readFileSync(path.join(dir, 'manifest.json'), 'utf8'))
  if (!m.version || !m.name || ![2, 3].includes(m.manifest_version)) throw Error('manifest.json')
  const permissions = [
    ...(m.permissions || []),
    ...(m.optional_permissions || []),
    ...(m.optional_host_permissions || []),
    ...(m.host_permissions || []),
    ...(m.content_scripts || []).flatMap((c: { matches: string[] }) => c.matches || []),
  ]
  let name = String(m.name)
  const key = name.match(/^__MSG_(\w+)__$/)?.[1]
  if (key && /^\w+$/.test(m.default_locale)) {
    try {
      name = JSON.parse(fs.readFileSync(path.join(dir, '_locales', m.default_locale, 'messages.json'), 'utf8'))[
        key
      ].message
    } catch {}
  }
  return {
    name,
    manifest: m,
    canCount:
      !!m.key &&
      !!m.background?.service_worker &&
      !m.permissions?.includes('declarativeNetRequestFeedback') &&
      (m.permissions?.includes('declarativeNetRequest') ||
        m.permissions?.includes('declarativeNetRequestWithHostAccess')),
    version: String(m.version),
    permissions: [...new Set<string>(permissions)].join(', '),
    store: !!m.key && !!m.update_url?.includes('google.com'),
    homepage: webUrl(m.homepage_url)?.href,
    options: String(m.options_ui?.page || m.options_page || m.action?.default_popup || ''),
  }
}

export class Extensions {
  private actions = new Map<string, NonNullable<Addon['webAction']>>()
  private currentPopup?: BrowserWindow

  popup(key: string, owner: BrowserWindow, tab: Electron.WebContents | undefined, anchor: Box) {
    const profile = webExtensionProfile
    const session = this.sessions.get(profile)
    const id = this.loaded.get(profile)?.get(key)
    const extension = id && session?.extensions.getExtension(id)
    if (!session || !extension || !this.actions.get(key)?.popup) return
    if (this.currentPopup && !this.currentPopup.isDestroyed()) this.currentPopup.destroy()
    this.currentPopup = showPopup(owner, session, extension, tab, anchor, () => {
      if (extension.manifest.options_ui || extension.manifest.options_page)
        void this.run({ action: 'options', key, profile }, true, owner).catch(console.error)
    })
  }
  private config: Record<string, Settings> = Object.create(null)
  private loaded = new Map<string, Map<string, string>>()
  private sessions = new Map<string, Session>()
  private errors = new Map<string, string>()
  private available = new Map<string, string>()
  private file: string
  private changing = false
  constructor(
    private root: string,
    private parent: () => BrowserWindow,
  ) {
    fs.mkdirSync(root, { recursive: true })
    this.file = path.join(root, 'settings.json')
    if (fs.existsSync(this.file)) Object.assign(this.config, JSON.parse(fs.readFileSync(this.file, 'utf8')))
  }
  private folders() {
    return fs
      .readdirSync(this.root, { withFileTypes: true })
      .filter(
        (f) =>
          f.isDirectory() &&
          !f.isSymbolicLink() &&
          !f.name.startsWith('.') &&
          fs.existsSync(path.join(this.root, f.name, 'manifest.json')),
      )
      .map((f) => f.name)
  }
  private save() {
    fs.writeFileSync(this.file, JSON.stringify(this.config, null, 2))
  }
  private options(key: string) {
    return (this.config[key] ??= { profiles: {} })
  }
  private async apply(key: string, profile: string, reload = false) {
    const session = this.sessions.get(profile)!
    const state = this.options(key)
    const on = state.profiles[profile] ?? (profile !== webExtensionProfile && (state.defaultOn ?? true))
    const installed = this.loaded.get(profile)!
    const id = installed.get(key)
    if (id && (!on || reload)) {
      session.extensions.removeExtension(id)
      installed.delete(key)
      if (profile === webExtensionProfile) this.actions.delete(key)
    }
    if ((!id || reload) && on) {
      try {
        const copy = profile === webExtensionProfile && state.feedback
        const ext = await session.extensions.loadExtension(
          path.join(this.root, copy && feedbackFolder.test(copy) ? copy : key),
        )
        installed.set(key, ext.id)
        if (profile === webExtensionProfile) this.actions.set(key, { id: ext.id, ...webAction(ext) })
        this.errors.delete(key)
      } catch (e) {
        this.errors.set(key, String(e))
      }
    }
  }
  async attach(profile: string, ses: Session) {
    ses.registerPreloadScript({
      id: 'ubol-worker',
      type: 'service-worker',
      matches: ['chrome-extension://*/*'],
      filePath: path.join(__dirname, 'ubol-worker.cjs'),
    })
    this.sessions.set(profile, ses)
    this.loaded.set(profile, new Map())
    for (const key of this.folders()) await this.apply(key, profile)
  }
  detach(profile: string) {
    this.sessions.get(profile)?.unregisterPreloadScript('ubol-worker')
    for (const id of this.loaded.get(profile)?.values() || [])
      this.sessions.get(profile)?.extensions.removeExtension(id)
    this.sessions.delete(profile)
    this.loaded.delete(profile)
    for (const opt of Object.values(this.config)) delete opt.profiles[profile]
    this.save()
  }
  private unload(key: string) {
    this.actions.delete(key)
    for (const [profile, map] of this.loaded) {
      const id = map.get(key)
      if (id) this.sessions.get(profile)!.extensions.removeExtension(id)
      map.delete(key)
    }
  }
  private list(): Addon[] {
    return this.folders().map((key) => {
      let info
      try {
        info = manifest(path.join(this.root, key))
      } catch {
        this.errors.set(key, 'manifest.json')
      }
      const opt = this.options(key)
      const id =
        opt.storeId ??
        (info?.store && [...this.loaded.values()].map((installed) => installed.get(key)).find(Boolean))
      return {
        key,
        name: info?.name || key,
        version: info?.version || '?',
        permissions: info?.permissions || '',
        homepage: info?.homepage,
        storeId: opt.storeId,
        feedback: opt.feedback ? true : opt.storeId && info?.canCount ? false : undefined,
        webAction: this.actions.get(key),
        store: id ? 'https://chromewebstore.google.com/detail/' + id : undefined,
        options: !!info?.options,
        repo: opt.repo,
        available: this.available.get(key),
        profiles: opt.profiles,
        defaultOn: opt.defaultOn ?? true,
        error: this.errors.get(key),
      }
    })
  }
  private async release(repo: string) {
    if (githubRepo('https://github.com/' + repo) !== repo) throw Error('https://github.com/owner/repo')
    const bytes = await fetchBytes('https://api.github.com/repos/' + repo + '/releases/latest', 2 * 1024 * 1024)
    return JSON.parse(bytes.toString()) as Release
  }
  private async githubAsset(repo: string, en: boolean) {
    const release = await this.release(repo)
    const files = release.assets.filter(
      (a) =>
        /\.(zip|crx)$/i.test(a.name) &&
        a.browser_download_url.startsWith('https://github.com/' + repo + '/releases/download/'),
    )
    if (!files.length) throw Error(en ? 'No ZIP or CRX release assets' : 'リリースに ZIP / CRX がありません')
    const cancel = en ? 'Cancel' : 'キャンセル'
    const pick =
      files.length === 1
        ? 0
        : (
            await dialog.showMessageBox(this.parent(), {
              message: repo,
              buttons: [...files.map((f) => f.name), cancel],
              cancelId: files.length,
            })
          ).response
    if (files[pick]) return { file: files[pick], tag: release.tag_name }
  }
  private async install(
    source: Source,
    update: string | undefined,
    en: boolean,
    owner: BrowserWindow,
    check = false,
  ) {
    const storeId = 'storeId' in source ? source.storeId : undefined
    const key = update || ('repo' in source ? source.repo.replace('/', '-') : source.storeId)
    const dir = path.join(this.root, key)
    if (!update && fs.existsSync(dir)) throw Error(en ? 'Already installed' : '追加済みです')
    const tmp = fs.mkdtempSync(path.join(this.root, '.install-'))
    try {
      let unpacked = path.join(tmp, 'unpacked')
      let origin: string
      let tag: string | undefined
      if ('storeId' in source) {
        await unpackStore(source.storeId, unpacked, process.versions.chrome)
        origin = 'Chrome Web Store • ' + source.storeId
      } else {
        const asset = await this.githubAsset(source.repo, en)
        if (!asset) return
        tag = asset.tag
        origin = source.repo + ' • ' + asset.file.name
        unpacked = await extract(await fetchBytes(asset.file.browser_download_url, 48 * 1024 * 1024), unpacked)
      }
      const info = manifest(unpacked)
      const state = this.options(key)
      const installed = update ? manifest(dir) : undefined
      if (storeId && installed) {
        const previous = installed.version.split('.').map(Number)
        const next = info.version.split('.').map(Number)
        const delta = [0, 1, 2, 3].map((i) => (next[i] ?? 0) - (previous[i] ?? 0))
        const newer = (delta.find((v) => v !== 0) ?? 0) > 0
        this.available.set(key, newer ? info.version : '')
        if (check || !newer) return
      }
      const changes = installed ? permissionChanges(installed.manifest, info.manifest, en) : ''
      const keepFeedback = !!state.feedback && !!storeId && state.storeId === storeId && info.canCount && !changes
      const cancel = en ? 'Cancel' : 'キャンセル'
      if (owner.isDestroyed()) return
      const decision = await dialog.showMessageBox(owner, {
        type: 'warning',
        message: info.name + ' ' + info.version,
        detail:
          origin +
          '\n\n' +
          (changes || info.permissions) +
          '\n\n' +
          (en
            ? 'Extensions can read pages and access your session where enabled. Only install trusted code.'
            : '拡張機能は有効にした閲覧先の内容やログイン状態にアクセスできます。配布元と権限を確認してください。') +
          (state.feedback && !keepFeedback
            ? en
              ? '\n\nThis update will reset permission for per-extension block counts.'
              : '\n\nこの更新で拡張機能別の遮断件数の許可は解除されます。'
            : ''),
        checkboxLabel:
          storeId && !update
            ? en
              ? 'Enable in all Web browsing tiles'
              : 'すべてのWebブラウジングタイルで有効にする'
            : undefined,
        buttons: [cancel, update ? (en ? 'Update' : '更新') : en ? 'Install' : 'インストール'],
        cancelId: 0,
        defaultId: 0,
      })
      if (decision.response !== 1) return
      const replacement = keepFeedback ? await this.createFeedbackCopy(unpacked) : undefined
      const backup = path.join(tmp, 'previous-version')
      try {
        if (update) {
          this.unload(key)
          fs.renameSync(dir, backup)
        }
        fs.renameSync(unpacked, dir)
      } catch (e) {
        await this.removeCopy(replacement)
        if (fs.existsSync(backup)) fs.renameSync(backup, dir)
        if (update) for (const profile of this.sessions.keys()) await this.apply(key, profile)
        throw e
      }
      const previous = state.feedback
      state.feedback = replacement
      if (storeId && !update) {
        state.defaultOn = false
        state.profiles = { [webExtensionProfile]: decision.checkboxChecked }
      }
      Object.assign(state, source)
      state.tag = tag
      this.available.delete(key)
      this.save()
      await this.removeCopy(previous)
      for (const profile of this.sessions.keys()) await this.apply(key, profile)
    } finally {
      fs.rmSync(tmp, { recursive: true, force: true })
    }
  }
  private async removeCopy(copy?: string) {
    if (copy && feedbackFolder.test(copy))
      await fs.promises
        .rm(path.join(this.root, copy), { recursive: true, force: true, maxRetries: 3 })
        .catch(console.error)
  }
  private async enableFeedback(dir: string, state: Settings, en: boolean, owner: BrowserWindow) {
    const info = manifest(dir)
    if (!state.storeId || !info.canCount || state.feedback) return
    const { response } = await dialog.showMessageBox(owner, {
      type: 'warning',
      message: en
        ? 'Allow per-extension block counts for ' + info.name + '?'
        : info.name + ' に遮断件数の集計を許可しますか？',
      detail: en
        ? 'This extension will be able to read URLs and other request details that match its rules in all Web browsing tiles. A separate copy gets declarativeNetRequestFeedback. Updates retain this grant only if requested permissions stay the same.'
        : 'この拡張機能は、すべてのWebブラウジングタイルでルールに一致した通信のURLなどを取得できるようになります。専用コピーに declarativeNetRequestFeedback 権限を付与し、更新時は要求権限に変更がない場合のみ許可を引き継ぎます。',
      buttons: en ? ['Cancel', 'Allow'] : ['キャンセル', '許可'],
      defaultId: 0,
      cancelId: 0,
    })
    if (response !== 1) return
    state.feedback = await this.createFeedbackCopy(dir)
  }
  private async createFeedbackCopy(dir: string) {
    const copy = await fs.promises.mkdtemp(path.join(this.root, '.feedback-'))
    try {
      await fs.promises.cp(dir, copy, {
        recursive: true,
        filter: async (file) => !(await fs.promises.lstat(file)).isSymbolicLink(),
      })
      const file = path.join(copy, 'manifest.json')
      const m = JSON.parse(await fs.promises.readFile(file, 'utf8'))
      m.permissions.push('declarativeNetRequestFeedback')
      m.optional_permissions = m.optional_permissions?.filter((p: string) => p !== 'declarativeNetRequestFeedback')
      await fs.promises.writeFile(file, JSON.stringify(m))
      return path.basename(copy)
    } catch (e) {
      await fs.promises.rm(copy, { recursive: true, force: true })
      throw e
    }
  }
  async run(cmd: AddonCommand, en: boolean, owner: BrowserWindow) {
    const { action, key = '', profile = '', value } = cmd
    if (action === 'list') return this.list()
    if (this.changing) throw Error(en ? 'Please wait' : '処理中です')
    this.changing = true
    try {
      if (action === 'folder') await shell.openPath(this.root)
      else if (action === 'install') {
        const repo = githubRepo(key)
        const storeId = chromeStoreId(key)
        if (storeId) await this.install({ storeId }, undefined, en, owner)
        else if (repo) await this.install({ repo }, undefined, en, owner)
        else
          throw Error(
            en
              ? 'Enter a Chrome Web Store or GitHub URL'
              : 'Chrome ウェブストアまたは GitHub の URL を指定してください',
          )
      } else {
        if (!this.folders().includes(key)) throw Error('Unknown extension')
        const state = this.options(key)
        const dir = path.join(this.root, key)
        if (action === 'remove') {
          const result = await dialog.showMessageBox(this.parent(), {
            type: 'warning',
            message:
              (en ? 'Remove this extension and its files?' : '拡張機能とそのフォルダーを削除しますか？') +
              '\n' +
              dir,
            buttons: en ? ['Cancel', 'Remove'] : ['キャンセル', '削除'],
            defaultId: 0,
            cancelId: 0,
          })
          if (result.response === 1) {
            this.unload(key)
            await shell.trashItem(dir)
            await this.removeCopy(state.feedback)
            delete this.config[key]
          }
        } else if (action === 'feedback') {
          if (!!value === !!state.feedback) return this.list()
          const previous = state.feedback
          if (value) {
            await this.enableFeedback(dir, state, en, owner)
            if (!state.feedback) return this.list()
          } else delete state.feedback
          this.save()
          if (this.sessions.has(webExtensionProfile)) await this.apply(key, webExtensionProfile, true)
          await this.removeCopy(previous)
          return this.list()
        } else if (action === 'toggle') {
          state.profiles[profile] = !!value
          if (this.sessions.has(profile)) await this.apply(key, profile)
        } else if (action === 'default') {
          for (const id of this.sessions.keys()) {
            if (id !== webExtensionProfile) state.profiles[id] ??= state.defaultOn ?? true
          }
          state.defaultOn = !!value
        } else if ((action === 'check' || action === 'update') && state.storeId) {
          await this.install({ storeId: state.storeId }, key, en, owner, action === 'check')
        } else if (action === 'check' && state.repo) {
          const latest = await this.release(state.repo)
          this.available.set(key, latest.tag_name === state.tag ? '' : latest.tag_name)
        } else if (action === 'update' && state.repo) await this.install({ repo: state.repo }, key, en, owner)
        else if (action === 'options') {
          const id = this.loaded.get(profile)?.get(key)
          if (!id)
            throw Error(
              en ? 'Enable the extension for this profile first.' : '対象のアカウントで有効にしてください',
            )
          const target = new URL(manifest(dir).options, 'chrome-extension://' + id + '/')
          if (target.protocol !== 'chrome-extension:' || target.hostname !== id)
            throw Error('Invalid extension URL')
          const options = new BrowserWindow({
            parent: this.parent(),
            alwaysOnTop: this.parent().isAlwaysOnTop(),
            width: 840,
            height: 660,
            webPreferences: {
              session: this.sessions.get(profile),
              nodeIntegration: false,
              contextIsolation: true,
              sandbox: true,
            },
          })
          options.webContents.setWindowOpenHandler(() => ({ action: 'deny' }))
          options.webContents.on('will-navigate', (e, u) => {
            if (!u.startsWith('chrome-extension://' + id + '/')) e.preventDefault()
          })
          await options.loadURL(target.href)
        }
        this.save()
      }
      return this.list()
    } finally {
      this.changing = false
    }
  }
}
