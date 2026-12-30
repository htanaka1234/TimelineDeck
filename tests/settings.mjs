import { executablePath } from './executable.mjs'
import assert from 'node:assert/strict'
import { mkdtemp, readFile, writeFile } from 'node:fs/promises'
import path from 'node:path'
import { _electron } from 'playwright-core'
import { id, initialState, register, queryUrl } from '@timelinedeck/core/model'
import { closePanel, closingWindow, paintHiddenWindow, panelWindow, setNumber, until } from './windows.mjs'

const dir = await mkdtemp(path.resolve('.test-settings-'))
const state = initialState()
state.prefs = { ...state.prefs, pinSidebar: true, pinToolbar: true }
state.decks.push({ id: id(), title: '仕事', primary: '', columns: [] })
await writeFile(path.join(dir, 'deck.json'), JSON.stringify(state))
const { ELECTRON_RUN_AS_NODE: unused, ...env } = process.env
const app = await _electron.launch({
  executablePath,
  args: [...(executablePath ? [] : ['.']), '--test-deck', '--user-data-dir=' + dir],
  env,
})
const button = (p, name) => p.getByRole('button', { name, exact: true })
try {
  const page = await app.firstWindow()
  await paintHiddenWindow(app, page)
  const saved = () => page.evaluate(async () => (await window.deck.boot()).state)
  // Keep the pointer outside the sidebar. A row's controls must survive each focus change.
  const rows = page.locator('.rail-column')
  await page.mouse.move(500, 300)
  await button(rows.first(), 'ホーム').focus()
  const activeButton = () => page.evaluate(() => document.activeElement.getAttribute('aria-label'))
  for (const name of ['再読み込み', 'タイル設定']) {
    await page.keyboard.press('Tab')
    assert.equal(await activeButton(), name)
  }
  await page.keyboard.press('Enter')
  await closePanel(app, 'キャンセル', 'edit')
  assert.equal(await activeButton(), 'タイル設定')
  for (const name of ['再読み込み', 'ホーム']) {
    await page.keyboard.press('Shift+Tab')
    assert.equal(await activeButton(), name)
  }
  await button(page, '設定').first().click()
  const settings = await panelWindow(app, 'settings')
  const shared = settings.getByRole('switch', { name: 'タイムラインの画面を共有する（試験機能）' })
  assert.equal((await saved()).prefs.sharedSpa, false)
  await shared.click()
  await until(async () => (await saved()).prefs.sharedSpa, 'Shared SPA setting was not saved')
  await shared.click()
  await until(async () => !(await saved()).prefs.sharedSpa, 'Individual tile setting was not saved')

  // Every searchable setting leads to its own item.
  const source = await readFile('packages/web/src/settings-search.tsx', 'utf8')
  const labels = Array.from(source.matchAll(/\[\s*pages\.\w+,\s*'([^']+)'/g), (match) => match[1])
  assert.ok(labels.length > 30)
  const query = settings.getByRole('searchbox', { name: '設定を検索' })
  const results = settings.getByRole('group', { name: '検索結果' }).getByRole('button')
  const headings = () => results.evaluateAll((all) => all.map((el) => el.firstChild.firstChild.data))
  for (const label of labels) {
    await query.fill(label)
    assert.equal((await headings())[0], label)
    await query.press('Enter')
    await until(
      async () =>
        (await settings.locator('.settings-body .found:focus-within').allTextContents()).some((t) =>
          t.includes(label),
        ),
      'The search did not reveal ' + label,
      3000,
    )
  }
  for (const [term, label] of [
    ['差分更新', '自動更新する'],
    ['GPU', 'ハードウェアアクセラレーションを使用する'],
    ['HTTP 429', 'X のレート制限のうち手動操作用に残す割合（%）'],
    ['CRX', 'GitHub Releases から追加'],
    ['GitHub リポジトリの URL', 'GitHub Releases から追加'],
    ['ブラウザの実行ファイル（.exe）を選択', '外部ブラウザの種類'],
    ['Cookie', '設定ファイル'],
    ['JSON', '設定ファイル'],
    ['セッションの保存先', '設定ファイル'],
    ['Profile folder', '設定ファイル'],
    ['Export settings (JSON)', '設定ファイル'],
  ]) {
    await query.fill(term)
    assert.equal((await headings())[0], label, term)
  }
  for (const term of ['正規表現', '正規表現を使う', 'regex', 'regular expression', 'RE2', '記号を使った検索']) {
    await query.fill(term)
    assert.deepEqual(await headings(), ['禁止ワード', '許可ワード'], term)
  }
  await query.press('Enter')
  await button(settings, '禁止ワードを追加').and(settings.locator(':focus')).waitFor()
  await button(settings, '全般').click()
  const language = settings.getByRole('combobox', { name: '言語' })
  await language.selectOption('en')
  const englishSearch = settings.getByRole('searchbox', { name: 'Search settings' })
  const matches = settings.getByRole('group', { name: 'Search results' })
  for (const term of ['正規表現', 'regular expressions', 'Use a regular expression', 'regex']) {
    await englishSearch.fill(term)
    await matches.getByRole('button', { name: /Blocked words/ }).waitFor()
    await matches.getByRole('button', { name: /Allowed words/ }).waitFor()
  }
  await matches.getByRole('button', { name: /Allowed words/ }).click()
  const addAllowed = button(settings, 'Add allowed word')
  await addAllowed.and(settings.locator(':focus')).waitFor()
  await addAllowed.click()
  await settings.getByText('Advanced', { exact: true }).click()
  await settings.getByRole('checkbox', { name: 'Use a regular expression' }).check()
  await settings.getByRole('textbox', { name: 'Regular expression', exact: true }).waitFor()
  await button(settings, 'Cancel').click()
  await button(settings, 'General').click()
  await settings.getByRole('combobox', { name: 'Language' }).selectOption('ja')
  await query.fill('削除')
  assert.deepEqual(await headings(), ['アカウントを削除', 'デッキを削除'])
  await query.press('Tab')
  await settings.keyboard.press('Escape')
  assert.equal(await query.inputValue(), '')
  assert.ok(await query.evaluate((el) => el === document.activeElement))
  for (const term of ['更新間隔', '自動更新間隔', '更新 間隔']) {
    await query.fill(term)
    await query.press('Enter')
    await settings.locator('#refresh-seconds:focus').waitFor()
  }
  await button(settings, '更新と通信').click()
  await button(settings, 'タイルの既定値で変更').click()
  await settings.locator('#refresh-seconds:focus').waitFor()
  const auto = settings.getByRole('switch', { name: '自動更新する' })
  await auto.uncheck()
  await query.fill('更新間隔')
  await query.press('Enter')
  await auto.and(settings.locator(':focus')).waitFor()
  await auto.check()
  await query.fill('該当なし')
  await settings.getByText('該当する設定はありません').waitFor()
  await query.press('Escape')
  assert.equal(await query.inputValue(), '')
  assert.equal(settings.isClosed(), false)
  console.log('Search found and revealed all', labels.length, 'settings')

  // Numbers are checked when they are saved, not while they are typed.
  await button(settings, '更新と通信').click()
  const reserve = settings.locator('#rate-reserve')
  const reserved = async () => (await saved()).prefs.rateReservePercent
  await reserve.fill('')
  assert.equal(await settings.getByRole('alert').count(), 0)
  await reserve.blur()
  assert.equal(await reserve.inputValue(), '50')
  await reserve.fill('500')
  assert.equal(await settings.getByRole('alert').count(), 0)
  await reserve.press('Enter')
  assert.match(await settings.getByRole('alert').innerText(), /0〜100/)
  assert.equal(await reserve.inputValue(), '50')
  assert.equal(await reserved(), 50)
  await setNumber(reserve, 20)
  await until(async () => (await reserved()) === 20, 'The number was not saved')
  await button(settings, 'このページの設定を既定に戻す').click()
  await until(async () => (await reserved()) === 50, 'The page did not return to its defaults')
  await settings.locator('.toast').getByRole('button', { name: '元に戻す' }).click()
  await until(async () => (await reserved()) === 20, 'The reset was not undone')
  console.log('Number fields and the page reset passed')

  // An unfinished word survives other pages, and the gear does not leave the current one.
  await button(settings, 'フィルター').click()
  await button(settings, '禁止ワードを追加').click()
  const word = settings.getByRole('textbox', { name: 'ワード', exact: true })
  await word.fill('書きかけ')
  await button(settings, '表示').click()
  await button(settings, 'フィルター').click()
  assert.equal(await word.inputValue(), '書きかけ')
  await button(page, '設定').first().click()
  await page.waitForTimeout(300)
  assert.equal(await word.inputValue(), '書きかけ')
  await button(settings, '登録').click()
  await until(
    async () => (await saved()).decks[0].columns.every((c) => c.wordIds?.length === 1),
    'A word for all tiles was not enabled everywhere',
  )
  await closePanel(app, '閉じる', 'settings')
  console.log('Settings kept the page and the unfinished word')

  // Choose an item from a native menu by its labels.
  await app.evaluate(({ Menu }) => {
    Menu.prototype.popup = function () {
      globalThis.shown = this
    }
  })
  const menu = async (open, ...labels) => {
    await app.evaluate(() => {
      globalThis.shown = undefined
    })
    await open()
    await until(() => app.evaluate(() => !!globalThis.shown), 'No menu')
    return app.evaluate((_, labels) => {
      const root = globalThis.shown
      let items = root.items
      const names = items.map((item) => item.label)
      for (const label of labels) {
        const item = items.find((i) => i.label === label)
        if (item?.submenu) items = item.submenu.items
        else item?.click()
      }
      root.emit('menu-will-close')
      return names
    }, labels)
  }
  const ids = async () => (await saved()).decks[0].columns.map((c) => c.id)
  // The sidebar can lag a save, even when a reorder leaves the count unchanged.
  const tiles = (check, message) =>
    until(async () => {
      const list = await ids()
      if (!check(list)) return false
      const rendered = await rows.evaluateAll((els) => els.map((el) => el.dataset.column))
      return rendered.join() === list.join()
    }, message)
  const tileMenu = (id, ...labels) =>
    menu(() => page.locator(`.rail-column[data-column="${id}"]`).click({ button: 'right' }), ...labels)
  const before = await ids()
  const second = (...labels) => tileMenu(before[1], ...labels)
  const names = await second()
  for (const label of ['タイル設定…', 'タイルを複製', '別のデッキへ移動', 'タイルを閉じる'])
    assert.ok(names.includes(label), 'Missing ' + label)

  await second('タイルを閉じる')
  await tiles((list) => list.join() === before.toSpliced(1, 1).join(), 'The second tile was not closed')
  const toast = page.locator('.toast')
  assert.match(await toast.innerText(), /を閉じました/)
  await button(toast, '元に戻す').click()
  await tiles((list) => list.join() === before.join(), 'The tile did not return to its place')

  await second('タイルを複製')
  await tiles((list) => list.length === before.length + 1, 'The tile was not duplicated')
  const copy = (await ids())[2]
  assert.ok(!before.includes(copy), 'The copy is not beside its original')
  await tileMenu(copy, '別のデッキへ移動', '仕事')
  await until(async () => (await saved()).decks[1].columns[0]?.id === copy, 'The tile did not move')
  assert.deepEqual(await ids(), before)
  assert.equal(await toast.filter({ hasText: 'を閉じました' }).count(), 0)
  console.log('Tile menu, undo, duplicate and move passed')

  // Closing the tile settings asks only when something changed.
  // An Escape that arrives as the window's first content appears must work too.
  await page.evaluate(() => localStorage.setItem('early-escape', '1'))
  await app.context().addInitScript(() => {
    if (!localStorage.getItem('early-escape')) return
    new MutationObserver((_, observer) => {
      if (!document.querySelector('.panel-window > dialog[open]')) return
      observer.disconnect()
      localStorage.removeItem('early-escape')
      window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }))
    }).observe(document, { childList: true, subtree: true })
  })
  const early = app.waitForEvent('window')
  await second('タイル設定…')
  const first = await early
  await until(() => first.isClosed(), 'An early Escape was lost')
  assert.equal(await page.evaluate(() => localStorage.getItem('early-escape')), null)

  await second('タイル設定…')
  let edit = await panelWindow(app, 'edit')
  await closingWindow(edit, edit.keyboard.press('Escape'))
  await until(() => edit.isClosed(), 'Unchanged settings did not close')
  await second('タイル設定…')
  edit = await panelWindow(app, 'edit')
  const title = edit.getByRole('textbox', { name: 'タイル名', exact: true })
  const original = await title.inputValue()
  const fields = await menu(() => title.click({ button: 'right' }))
  assert.deepEqual(fields, ['切り取り', 'コピー', '貼り付け', '', 'すべて選択'])
  await title.fill('変更中')
  await edit.keyboard.press('Escape')
  await edit.getByText('変更を破棄しますか？').waitFor()
  await button(edit, '編集を続ける').click()
  assert.equal(await title.inputValue(), '変更中')
  await button(edit, '閉じる').click()
  await closePanel(app, '破棄', 'edit')
  assert.notEqual((await saved()).decks[0].columns[1].title, '変更中')
  console.log('Tile settings asked before discarding a change to', original)

  await page.locator('.deck-select').click()
  const deckRows = page.locator('.deck-row')
  assert.ok((await menu(() => deckRows.first().click({ button: 'right' }))).includes('常に手前に表示'))
  await menu(() => deckRows.nth(1).click({ button: 'right' }), '名前を変更…')
  const decks = await panelWindow(app, 'settings')
  const name = decks.locator('.manage-deck').getByRole('textbox', { name: 'デッキ名' })
  assert.equal(await name.inputValue(), '仕事')
  await closePanel(app, '閉じる', 'settings')
  console.log('Deck menu passed')

  const profile = { id: id(), handle: 'home_user', name: '個人', badge: '個', color: '#004488' }
  const accounts = register(register(initialState(), profile), {
    ...profile,
    id: id(),
    name: '仕事',
    handle: 'work_user',
  })
  accounts.profiles[1].searches = [queryUrl('富士山 写真', true)]
  assert.ok(await page.evaluate((s) => window.deck.capabilities.test.seed(s), accounts))
  await page.reload()
  await button(page, '設定').first().click()
  const profiles = await panelWindow(app, 'settings')
  const lookup = profiles.getByRole('searchbox', { name: '設定を検索' })
  await lookup.fill('保存済み検索')
  await lookup.press('Enter')
  await profiles.getByRole('button', { name: /@work/ }).press('Enter')
  await profiles.getByRole('textbox', { name: '検索条件' }).and(profiles.locator(':focus')).waitFor()
  await profiles.getByText('富士山 写真').waitFor()
  await lookup.fill('アカウント 削除')
  await lookup.press('Enter')
  await profiles.getByRole('button', { name: /@home/ }).press('Enter')
  await button(profiles, 'アカウントを削除').and(profiles.locator(':focus')).waitFor()
  assert.equal((await saved()).profiles.length, 2)
  await closePanel(app, '閉じる', 'settings')
} finally {
  await app.close()
}
