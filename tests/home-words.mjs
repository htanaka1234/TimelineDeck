import { _electron } from 'playwright-core'
import { mkdtemp } from 'node:fs/promises'
import assert from 'node:assert/strict'
import path from 'node:path'
import { id, initialState, register, makeColumn, defaults } from '../src/model.ts'
import { paintHiddenWindow, panelWindow, closePanel, setIdleSeconds, until } from './windows.mjs'

const dir = await mkdtemp(path.resolve('.test-filter-'))
const executablePath = process.argv.includes('--packaged')
  ? path.resolve('out/TimelineDeck-win32-x64/TimelineDeck.exe')
  : undefined
const { ELECTRON_RUN_AS_NODE: unused, ...env } = process.env
const app = await _electron.launch({
  env,
  executablePath,
  args: [...(executablePath ? [] : ['.']), '--test-deck', '--user-data-dir=' + dir],
})
try {
  const page = await app.firstWindow()
  await setIdleSeconds(app, 0)
  await paintHiddenWindow(app, page)
  await page.waitForSelector('.app')
  const account = { id: id(), name: 'Sample', handle: 'sample', badge: 'S', color: '#0055ff' }
  const state = register(initialState(), account)
  state.prefs = { ...state.prefs, pinSidebar: true, pinToolbar: true, widePostText: false }
  const deck = state.decks[0]
  const home = () => makeColumn(account, 'home', { ...defaults, refreshSeconds: 0, header: false })
  deck.columns = [home(), home()]
  state.decks.push({ ...deck, id: id(), columns: [makeColumn(account, 'bookmarks', defaults)] })
  await app.evaluate(({ session }, profile) => {
    globalThis.testDeck.setContentSize(1120, 700)
    let visits = 0
    session.fromPartition('persist:deck-' + profile).protocol.handle('https', (req) => {
      if (new URL(req.url).pathname !== '/home') return new Response('', { status: 404 })
      const labels = ++visits <= 2 ? ['おすすめ', 'フォロー中'] : ['For you', 'Following']
      const post = (id, text) =>
        '<article data-testid="tweet" id="' + id + '"><div data-testid="tweetText">' + text + '</div></article>'
      return new Response(
        '<!doctype html><meta charset="utf-8"><main><nav><div role="tablist">' +
          '<button role="tab" aria-selected="true">' +
          labels[0] +
          '</button><button role="tab" aria-selected="false">' +
          labels[1] +
          '</button></div></nav>' +
          post('a', '本日 <span>Sale</span>42') +
          post('b', '青空') +
          post('c', '春<img alt="🌸"><br>桜') +
          '<article data-testid="tweet" id="d"><div data-testid="User-Name">Sale42</div><div data-testid="tweetText">海</div></article>' +
          post('q', '引用') +
          '<script>document.querySelector("#q").insertAdjacentHTML("beforeend",\'<div data-testid="quoteTweet"><div data-testid="tweetText">SALE7</div></div>\');' +
          'document.body.dataset.feed="forYou";for(const [i,tab] of document.querySelectorAll("[role=tab]").entries())tab.onclick=()=>{' +
          'const old=document.querySelector("[aria-selected=true]");if(tab===old){document.body.dataset.feed="repeated";return}' +
          'old.setAttribute("aria-selected","false");tab.setAttribute("aria-selected","true");document.body.dataset.feed=i?"following":"forYou"}</script></main>',
        { headers: { 'content-type': 'text/html' } },
      )
    })
  }, account.id)
  assert.ok(await page.evaluate((s) => window.deck.seed(s), state))
  await page.reload()
  const button = (page, name) => page.getByRole('button', { name, exact: true })
  const saved = () => page.evaluate(async () => (await window.deck.boot()).state)
  const read = async (script) =>
    app.evaluate((_, script) => {
      const hosts = globalThis.testDeck.contentView.children
        .filter(
          (h) =>
            h.getVisible() && h.getBounds().x >= 0 && h.children[0]?.webContents.getURL() === 'https://x.com/home',
        )
        .sort((a, b) => a.getBounds().x - b.getBounds().x)
      return Promise.all(hosts.map((h) => h.children[0].webContents.executeJavaScript(script)))
    }, script)
  const expect = async (first, second) => {
    const expected = [first, second].join(',')
    await until(
      async () =>
        (
          await read(
            'document.body.dataset.feed+":"+[...document.querySelectorAll("article")].filter(el=>el.checkVisibility()).map(el=>el.id).join("")',
          )
        ).join(',') === expected,
      'Missing Home rows ' + expected,
    )
  }
  const all = 'forYou:abcdq'
  await expect(all, all)
  await button(page, '設定').click()
  const settings = await panelWindow(app, 'settings')
  await button(settings, '表示').click()
  const pattern = settings.getByRole('textbox', { name: '正規表現' })
  const preview = settings.getByRole('textbox', { name: 'サンプル文字列' })
  const addWord = () => button(settings, '禁止ワードを追加').click()
  await addWord()
  await pattern.fill('[')
  await settings.getByRole('alert').waitFor()
  assert.ok(await button(settings, '登録').isDisabled())
  await pattern.fill('sale[0-9]+')
  await preview.fill('本日 Sale42')
  await settings.getByText('一致しません', { exact: true }).waitFor()
  await settings.getByRole('checkbox', { name: '大文字と小文字を区別しない' }).check()
  await settings.locator('.word-result mark').waitFor()
  assert.equal(await settings.locator('.word-result mark').innerText(), 'Sale42')
  await button(settings, '登録').click()
  await addWord()
  await pattern.fill('🌸\\n桜')
  await button(settings, '登録').click()
  const rules = settings.locator('.word-entry')
  await rules.nth(1).waitFor()
  await expect(all, all)
  const editor = async () => {
    const row = page.locator('.rail-column').first()
    await row.hover()
    await button(row, 'カラム設定').click()
    return panelWindow(app, 'edit')
  }
  const edit = await editor()
  await edit.getByRole('combobox', { name: 'ホームのタイムライン' }).selectOption('following')
  await edit.locator('.column-words input').first().check()
  await closePanel(app, '適用', 'edit')
  await expect('following:bcd', all)
  assert.deepEqual(await read('document.querySelector("nav").checkVisibility()'), [false, false])
  console.log('Live regex preview and independent hidden Home tabs passed')
  const opened = await editor()
  await button(rules.nth(1), '全てのカラムに適用').click()
  await until(() => opened.locator('.column-words input').last().isChecked(), 'Open editor missed bulk enable')
  await closePanel(app, '適用', 'edit')
  await expect('following:bd', 'forYou:abdq')
  const applied = await saved()
  assert.deepEqual(applied.decks[1].columns[0].wordIds, [applied.prefs.blockedWords[1].id])
  await button(rules.first(), '編集').click()
  await pattern.fill('青空')
  await button(settings, '変更を保存').click()
  await expect('following:adq', 'forYou:abdq')
  await read('document.querySelector("#b [data-testid=tweetText]").firstChild.data="海"')
  await expect('following:abdq', 'forYou:abdq')
  await button(rules.nth(1), '全てのカラムから解除').click()
  await expect('following:abcdq', all)
  await closePanel(app, '閉じる', 'settings')
  // Reload the native Home, not just the surrounding deck renderer.
  await page.mouse.move(30, 60)
  const firstView = () =>
    app.evaluate(
      () =>
        globalThis.testDeck.contentView.children
          .filter((host) => host.getVisible() && host.children[0]?.webContents.getURL() === 'https://x.com/home')
          .sort((a, b) => a.getBounds().x - b.getBounds().x)[0]?.children[0].webContents.id,
    )
  const previous = await firstView()
  await page.evaluate((id) => window.deck.command(id, 'reload'), deck.columns[0].id)
  await until(async () => (await firstView()) !== previous, 'Native Home was not replaced')
  await expect('following:acdq', all)
  const back = await editor()
  await back.getByRole('combobox', { name: 'ホームのタイムライン' }).selectOption('forYou')
  await back.locator('.column-words input').first().uncheck()
  const reposts = back.getByRole('switch', { name: 'リポストを表示' })
  assert.ok(await reposts.isChecked())
  await reposts.uncheck()
  await closePanel(app, '適用', 'edit')
  await expect(all, all)
  console.log(
    'Quotes, emoji, recycled text, all-deck enable and disable, English Home tabs and restored selections passed',
  )
  await read(`{
    const context=(selector,label)=>document.querySelector(selector).insertAdjacentHTML('afterbegin','<span data-testid="socialContext">'+label+'</span>')
    context('#a','太郎さんがリポスト')
    context('#b','Alex reposted')
    context('#c','固定')
    context('#q [data-testid=quoteTweet]','You reposted')
    document.querySelector('#d [data-testid=tweetText]').textContent='リポストしました'
    document.querySelector('#d').insertAdjacentHTML('beforeend','<button data-testid="unretweet">Undo repost</button>')
  }`)
  await expect('forYou:cdq', all)
  await read('document.querySelector("#a [data-testid=socialContext]").textContent="Pinned"')
  await expect('forYou:acdq', all)
  const show = await editor()
  await show.getByRole('switch', { name: 'リポストを表示' }).check()
  await closePanel(app, '適用', 'edit')
  await expect(all, all)
  console.log('Per-column repost hiding kept quotes, pinned posts and original posts with a repost action')
} finally {
  await app.close()
}
