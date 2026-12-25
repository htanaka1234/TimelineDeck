import assert from 'node:assert/strict'
import { mkdir, mkdtemp, rm, readFile, writeFile } from 'node:fs/promises'
import { PNG } from 'pngjs'
import { createServer } from 'node:http'
import path from 'node:path'
import { test } from 'node:test'
import { setTimeout as wait } from 'node:timers/promises'
import { build } from 'esbuild'
import { _electron } from 'playwright-core'
import { initialState } from '@timelinedeck/core/model'
import { unpackStore } from '@timelinedeck/platform/chrome-store'
import { paintHiddenWindow, until } from './windows.mjs'

const extensions = {
  DarkReader: 'eimadpbcbfnmbkopoojfekhnkhdbieeh',
  uBOL: 'ddkjiahejlhfcafbddmgiahcphecmpfh',
  Vimium: 'dbepggeogbaibhgnhhndojpepiihcmeb',
  VideoSpeedController: 'nffaoalbilbmmfgbnbgppjihopabppdk',
  Stylus: 'clngdbkpkpeebahjckkjfobafhncgmne',
  GoogleTranslate: 'aapbdbdomjkkjkaonfhkkikfgjllcleb',
  Linguist: 'gbefmodhlophhakmoecijeppjblibmie',
  ReactDevTools: 'fmkadmapgofadopljbjfkapdkoienihi',
  GoFullPage: 'fdpohaocaechififmbbbbbknoalclacl',
  PrivacyBadger: 'pkehgijcmpdhfbdbbnkijodmdjhbjlgp',
  ImageDownloader: 'cnpniohnfphhjihaiiggeabnkjhpaldj',
}

const react = await build({
  stdin: {
    contents:
      "import {createRoot} from 'react-dom/client';createRoot(document.querySelector('main')).render('Hello')",
    resolveDir: process.cwd(),
  },
  bundle: true,
  write: false,
})

// A seekable source is necessary for playbackRate. Live streams ignore it.
const audio = Buffer.alloc(160044, 128)
audio.write('RIFF')
audio.writeUInt32LE(audio.length - 8, 4)
audio.write('WAVEfmt ', 8)
audio.writeUInt32LE(16, 16)
audio.writeUInt16LE(1, 20)
audio.writeUInt16LE(1, 22)
audio.writeUInt32LE(8000, 24)
audio.writeUInt32LE(8000, 28)
audio.writeUInt16LE(1, 32)
audio.writeUInt16LE(8, 34)
audio.write('data', 36)
audio.writeUInt32LE(audio.length - 44, 40)

const server = createServer((req, res) => {
  res.setHeader('Cache-Control', 'no-store')
  if (req.url === '/audio.wav') return res.writeHead(200, { 'Content-Type': 'audio/wav' }).end(audio)
  if (req.url === '/react.js')
    return res.writeHead(200, { 'Content-Type': 'text/javascript' }).end(react.outputFiles[0].contents)
  if (req.url === '/photo.svg')
    return res
      .writeHead(200, { 'Content-Type': 'image/svg+xml' })
      .end(
        '<svg xmlns="http://www.w3.org/2000/svg" width="128" height="128"><rect width="128" height="128" fill="blue"/></svg>',
      )
  res
    .writeHead(200, { 'Content-Type': 'text/html' })
    .end(
      '<!doctype html><title>Fixture</title><body style="background:white;height:4000px;margin:0"><main></main><img src="/photo.svg"><video muted controls src="/audio.wav"></video><div style="position:absolute;top:3900px;height:100px;width:100%;background:red"></div><script src="/react.js"></script>',
    )
})
const dir = await mkdtemp(path.resolve('.test-store-'))
const systemFolder = path.join(dir, 'Downloads')
const customFolder = path.join(dir, 'custom')
await mkdir(systemFolder)
await mkdir(customFolder)
await mkdir(path.join(dir, 'extensions'))
await writeFile(
  path.join(dir, 'extensions', 'settings.json'),
  JSON.stringify(
    Object.fromEntries(
      Object.values(extensions).map((storeId) => [
        storeId,
        { storeId, defaultOn: false, autoUpdate: false, profiles: {} },
      ]),
    ),
  ),
)
const { ELECTRON_RUN_AS_NODE: unused, ...env } = process.env
const app = await _electron.launch({ env, args: ['.', '--user-data-dir=' + dir, '--test-deck', '--lang=en-US'] })
try {
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve))
  const base = 'http://127.0.0.1:' + server.address().port
  const chrome = await app.evaluate(() => process.versions.chrome)
  const page = await app.firstWindow()
  await paintHiddenWindow(app, page)
  await app.evaluate(({ shell, app }, folder) => {
    app.setPath('downloads', folder)
    shell.openExternal = async () => {}
  }, systemFolder)
  assert.deepEqual(await page.evaluate(() => window.deck.capabilities.downloads.downloads('get')), {
    folder: systemFolder,
    system: true,
    ask: false,
  })
  const state = initialState()
  state.decks[0].columns = []
  state.prefs = { ...state.prefs, preferredBrowser: 'web', idleMinutes: 0 }
  await page.evaluate((s) => window.deck.capabilities.test.seed(s), state)
  await page.reload()
  await page.locator('.app').waitFor()
  await page.evaluate((url) => window.deck.link(url), base + '/')
  const guest = (code) =>
    app.evaluate(
      ({ webContents }, [url, code]) =>
        webContents
          .getAllWebContents()
          .find((w) => w.getURL() === url && !w.isLoading())
          ?.executeJavaScript(code, true),
      [base + '/', code],
    )
  await until(() => guest('document.title==="Fixture"'), 'Missing Web tile')
  const ad = () => guest('fetch("/ads/creative/banner.js").then(r=>r.status,()=>0)')
  assert.equal(await ad(), 200)
  for (const [name, key] of Object.entries(extensions)) {
    await test(name, async (t) => {
      await unpackStore(key, path.join(dir, 'extensions', key), chrome)
      const toggle = (value) =>
        page.evaluate((cmd) => window.deck.capabilities.extensions.extensions(cmd), {
          action: 'toggle',
          key,
          profile: 'web',
          value,
        })
      const item = (await toggle(true)).find((i) => i.key === key)
      t.after(() => toggle(false))
      t.diagnostic(item.name + ' ' + item.version)
      assert.equal(item.error, undefined)
      assert.equal(item.webAction?.id, key)
      const reload = () =>
        app.evaluate(async ({ webContents }, url) => {
          const tile = webContents.getAllWebContents().find((w) => w.getURL() === url)
          await tile.loadURL(url)
        }, base + '/')
      await reload()
      // Workers register document-start scripts asynchronously after installation.
      if (name === 'ReactDevTools' || name === 'PrivacyBadger') {
        await until(async () => {
          if (
            await guest(
              name === 'ReactDevTools'
                ? '!!window.__REACT_DEVTOOLS_GLOBAL_HOOK__'
                : 'navigator.globalPrivacyControl===true',
            )
          )
            return true
          await reload()
          return false
        }, 'Document-start script did not activate')
      }
      await until(() => guest('document.querySelector("main")?.innerText==="Hello"'), 'Test page did not render')
      if (name === 'Linguist') {
        const menu = (label) =>
          app.evaluate(
            async ({ Menu, webContents }, [url, label]) => {
              const tile = webContents.getAllWebContents().find((w) => w.getURL() === url)
              const original = Menu.prototype.popup
              try {
                return await new Promise((resolve) => {
                  const timeout = setTimeout(() => resolve([]), 2000)
                  Menu.prototype.popup = function () {
                    clearTimeout(timeout)
                    const labels = this.items.map((item) => item.label)
                    this.items.find((item) => item.label === label)?.click()
                    this.emit('menu-will-close')
                    resolve(labels)
                  }
                  if (!label) tile.emit('context-menu', {}, { linkURL: url })
                  else
                    for (const type of ['mouseDown', 'mouseUp'])
                      tile.sendInputEvent({ type, button: 'right', x: 20, y: 15, clickCount: 1 })
                })
              } finally {
                Menu.prototype.popup = original
              }
            },
            [base + '/', label],
          )
        const original = 'The library opens at nine every morning.'
        await guest(`document.querySelector('main').textContent = "${original}"`)
        const content = () => guest('document.querySelector("main").innerText')
        await until(async () => (await menu()).includes('日本語に翻訳'), 'Missing translation action')
        assert.equal((await menu('日本語に翻訳')).at(-1), '日本語に翻訳')
        await until(async () => /[ぁ-んァ-ン一-龯]/.test(await content()), 'No Japanese translation')
        assert.equal((await menu('原文を表示')).at(-1), '原文を表示')
        await until(async () => (await content()) === original, 'Original text not restored')
        await toggle(false)
        assert.deepEqual(await menu(), ['リンクを開く', '別の場所で開く', '', 'リンクをコピー'])
        return
      }
      if (name === 'Vimium') {
        await guest('scrollTo(0,0)')
        await until(async () => {
          await app.evaluate(({ webContents }, url) => {
            const w = webContents.getAllWebContents().find((w) => w.getURL() === url)
            w.focus()
            for (const type of ['keyDown', 'char', 'keyUp']) w.sendInputEvent({ type, keyCode: 'j' })
          }, base + '/')
          await wait(350)
          if (await guest('scrollY>0')) return true
          await reload()
          return false
        }, 'j did not scroll')
      }
      if (name === 'VideoSpeedController') await guest('document.querySelector("video").play().then(()=>true)')
      await page
        .locator('.web-column')
        .getByRole('button', { name: item.name, exact: true })
        .click({ timeout: 5000 })
      const find = () => app.windows().find((w) => w.url().startsWith('chrome-extension://' + key + '/'))
      await until(() => !!find(), 'No action popup')
      const popup = find()
      popup.setDefaultTimeout(8000)
      t.after(async () => {
        if (!popup.isClosed()) await popup.close()
      })
      switch (name) {
        case 'DarkReader':
          await popup.getByText(new URL(base).host, { exact: false }).first().waitFor()
          await until(
            () => guest('getComputedStyle(document.body).backgroundColor!=="rgb(255, 255, 255)"'),
            'Light page',
          )
          break
        case 'uBOL':
          await popup.locator('#hostname').waitFor()
          await until(async () => (await ad()) === 0, 'Ad request was allowed')
          assert.equal(await guest('fetch("/control.js").then(r=>r.status)'), 200)
          break
        case 'VideoSpeedController':
          await popup.locator('[data-speed="1.5"]').evaluate((button) => button.click())
          await until(() => guest('document.querySelector("video").playbackRate===1.5'), 'Speed did not change')
          break
        case 'PrivacyBadger':
          await until(
            () => guest('navigator.globalPrivacyControl===true && navigator.doNotTrack==="1"'),
            'Privacy signals missing',
          )
          break
        case 'ReactDevTools':
          await popup.getByText(/using the development build of React/).waitFor()
          break
        case 'Stylus':
          await popup.locator('#write-style a[href="edit.html?domain=127.0.0.1"]').waitFor()
          break
        case 'GoogleTranslate':
          await popup.locator('#search-bar [role=button]').waitFor()
          await until(
            () =>
              popup.evaluate(
                async () => !!(await chrome.storage.local.get('gtxTargetLangList')).gtxTargetLangList?.en,
              ),
            'Translation languages did not load',
            30000,
          )
          await popup.reload()
          await popup.locator('#search-bar [role=button]').waitFor()
          await popup.locator('#text-input').fill('Das ist ein Apfel.')
          await popup.locator('#text-input').press('Enter')
          await popup
            .locator('#translation .gtx-body')
            .filter({ hasText: /apple|リンゴ|りんご/i })
            .waitFor()
          break
        case 'ImageDownloader':
        case 'GoFullPage': {
          const capture = name === 'GoFullPage'
          const result = () =>
            app.windows().find((w) => w.url().startsWith('chrome-extension://' + key + '/capture.html?'))
          if (capture) await until(() => !!result(), 'Capture preview did not open')
          const view = capture ? result() : popup
          view.setDefaultTimeout(8000)
          const image = view.locator('img[src$="/photo.svg"]:visible')
          if (capture) {
            await until(
              () =>
                view.evaluate(() =>
                  [...document.images].some((img) => img.src.startsWith('blob:') && img.naturalHeight >= 4000),
                ),
              'Incomplete preview',
            )
          } else {
            await image.waitFor()
            assert.equal(await image.evaluate((img) => img.naturalHeight), 128)
          }
          const file = path.join(dir, name + '.png')
          await app.evaluate(
            ({ dialog }, [filePath, folder]) => {
              globalThis.originalSaveDialog = dialog.showSaveDialog
              globalThis.originalOpenDialog = dialog.showOpenDialog
              dialog.showOpenDialog = async () => ({ canceled: false, filePaths: [folder] })
              globalThis.saves = 0
              dialog.showSaveDialog = async (_, options) => {
                globalThis.defaultPath = options.defaultPath
                return { canceled: ++globalThis.saves === 1, filePath }
              }
            },
            [file, customFolder],
          )
          t.after(() =>
            app.evaluate(({ dialog }) => {
              dialog.showSaveDialog = globalThis.originalSaveDialog
              dialog.showOpenDialog = globalThis.originalOpenDialog
            }),
          )
          const stem = capture ? 'screenshot' : 'image'
          const destination = capture ? systemFolder : customFolder
          if (!capture) await page.evaluate(() => window.deck.capabilities.downloads.downloads('choose'))
          await page.evaluate(() => window.deck.capabilities.downloads.downloads('direct'))
          const original = path.join(destination, stem + '.png')
          const next = path.join(destination, stem + ' (1).png')
          await writeFile(original, 'existing')
          if (capture) {
            await view.evaluate(() => document.getElementById('btn-download').click())
          } else {
            await view.evaluate(() => document.querySelector('button[title="Download"]').click())
          }
          assert.equal(await app.evaluate(() => globalThis.saves), 0)
          await assert.rejects(readFile(next), { code: 'ENOENT' })
          const click = async () => {
            if (capture) {
              const [x, y] = await view.evaluate(() => {
                const b = document.getElementById('btn-download').getBoundingClientRect()
                return [b.x + b.width / 2, b.y + b.height / 2]
              })
              await view.mouse.click(x, y)
            } else {
              await image.hover()
              await view.locator('button[title="Download"]').click()
            }
          }
          await click()
          await until(
            async () =>
              readFile(next).then(
                (bytes) => bytes.length > 0,
                () => false,
              ),
            'No direct download',
          )
          assert.equal(await readFile(original, 'utf8'), 'existing')
          assert.equal(await app.evaluate(() => globalThis.saves), 0)
          await page.evaluate(() => window.deck.capabilities.downloads.downloads('ask'))
          await click()
          await until(() => app.evaluate(() => globalThis.saves === 1), 'No save dialog')
          assert.equal(await app.evaluate(() => globalThis.defaultPath), original)
          await assert.rejects(readFile(file), { code: 'ENOENT' })
          await click()
          let png
          await until(async () => {
            try {
              png = PNG.sync.read(await readFile(file))
              return true
            } catch {
              return false
            }
          }, 'No complete PNG saved')
          if (capture) {
            assert.ok(png.height >= 4000)
            const bottom = (png.height - 10) * png.width * 4
            assert.deepEqual([...png.data.subarray(bottom, bottom + 4)], [255, 0, 0, 255])
          } else {
            assert.deepEqual([png.width, png.height], [128, 128])
            assert.deepEqual([...png.data.subarray(0, 4)], [0, 0, 255, 255])
          }
          if (capture) await view.close()
          break
        }
      }
    })
  }
} finally {
  await app.close()
  server.close()
  await rm(dir, { recursive: true, force: true, maxRetries: 5 })
}
