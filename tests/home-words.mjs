import { executablePath } from './executable.mjs'
import { _electron } from 'playwright-core'
import { mkdtemp } from 'node:fs/promises'
import assert from 'node:assert/strict'
import path from 'node:path'
import { id, initialState, register, makeColumn, defaults } from '@timelinedeck/core/model'
import { paintHiddenWindow, panelWindow, closePanel, setIdleSeconds, until } from './windows.mjs'

const dir = await mkdtemp(path.resolve('.test-filter-'))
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
  const account = { id: id(), name: 'Sample', handle: 'sample', badge: 'S', color: '#0055ff' }
  const state = register(initialState(), account)
  state.prefs = { ...state.prefs, pinToolbar: true, widePostText: false, mediaViewer: true }
  const deck = state.decks[0]
  deck.pinSidebar = true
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
  assert.ok(await page.evaluate((s) => window.deck.capabilities.test.seed(s), state))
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
  const editor = async () => {
    const row = page.locator('.rail-column').first()
    await row.hover()
    await button(row, 'タイル設定').click()
    return panelWindow(app, 'edit')
  }
  const edit = await editor()
  await edit.getByRole('combobox', { name: 'ホームのタイムライン' }).selectOption('following')
  await button(edit, '禁止ワードを追加').click()
  const settings = await panelWindow(app, 'settings')
  const word = settings.getByRole('textbox', { name: 'ワード', exact: true })
  const pattern = settings.getByRole('textbox', { name: '正規表現' })
  const preview = settings.getByRole('textbox', { name: 'サンプル文字列' })
  const addWord = () => button(settings, '禁止ワードを追加').click()
  const useRegex = settings.getByRole('checkbox', { name: '正規表現を使う' })
  await until(() => word.evaluate((el) => el === document.activeElement), 'Missing blocked pattern focus')
  await word.fill('Sale4[')
  await preview.fill('Sale4[ Sale42')
  await settings.locator('.word-result mark').waitFor()
  assert.equal(await settings.locator('.word-result mark').innerText(), 'Sale4[')
  assert.equal(await settings.getByRole('combobox', { name: '検索範囲' }).inputValue(), 'body')
  await settings.getByText('高度な設定', { exact: true }).click()
  await useRegex.check()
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
  await settings.getByText('高度な設定', { exact: true }).click()
  await useRegex.check()
  await pattern.fill('🌸\\n桜')
  // From a tile's settings, a new word is meant for that tile. From Settings, it is meant for all.
  const everywhere = settings.getByRole('radio', { name: /全てのタイル/ })
  assert.ok(await everywhere.isChecked())
  await settings.getByRole('radio', { name: '選んだタイルだけ' }).check()
  assert.equal(await settings.locator('.word-tiles input[type=checkbox]:checked').count(), 0)
  await button(settings, '登録').click()
  const rules = settings.locator('.word-entry')
  await rules.nth(1).waitFor()
  await expect('forYou:bcd', all)
  assert.equal(await edit.getByRole('combobox', { name: 'ホームのタイムライン' }).inputValue(), 'following')
  assert.ok(await edit.locator('.column-words input').first().isChecked())
  await closePanel(app, '適用', 'edit')
  await expect('following:bcd', all)
  assert.deepEqual(await read('document.querySelector("nav").checkVisibility()'), [false, false])
  console.log('Live regex preview and independent hidden Home tabs passed')
  const opened = await editor()
  await button(rules.nth(1), '全タイルに適用（今後も含む）').click()
  await until(() => opened.locator('.column-words input').last().isChecked(), 'Open editor missed bulk enable')
  await closePanel(app, '適用', 'edit')
  await expect('following:bd', 'forYou:abdq')
  const applied = await saved()
  assert.deepEqual(applied.decks[1].columns[0].wordIds, [applied.prefs.blockedWords[1].id])
  await button(rules.first(), '編集').click()
  assert.ok(await useRegex.isChecked())
  await pattern.fill('青空')
  await button(settings, '変更を保存').click()
  await expect('following:adq', 'forYou:abdq')
  await read('document.querySelector("#b [data-testid=tweetText]").firstChild.data="海"')
  await expect('following:abdq', 'forYou:abdq')
  await button(rules.nth(1), '全タイルから外す').click()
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
  // A word that searches the whole post also finds the reposter and the account name.
  const wide = (pattern) => ({ id: id(), pattern, ignoreCase: false, scope: 'post' })
  const setWord = async (rule) => {
    const send = (change) => page.evaluate(([deck, change]) => window.deck.change(deck, change), [deck.id, change])
    await send({ type: 'save-word', list: 'blockedWords', word: rule })
    await send({ type: 'edit-column', id: deck.columns[0].id, patch: { wordIds: [rule.id] } })
  }
  await setWord(wide('Sale42'))
  await expect('forYou:bcq', all)
  await setWord(wide('Alex reposted'))
  await expect('forYou:acdq', all)
  await setWord({ ...wide('Alex reposted'), scope: undefined })
  await expect(all, all)
  // Action buttons are not part of the text.
  await setWord(wide('Undo repost'))
  await expect(all, all)
  await setWord(wide('You reposted'))
  await expect('forYou:abcd', all)
  await page.evaluate(
    ([deck, id]) => window.deck.change(deck, { type: 'edit-column', id, patch: { wordIds: [] } }),
    [deck.id, deck.columns[0].id],
  )
  await expect(all, all)
  console.log('Whole-post words matched names and repost labels, not action buttons')
  console.log('Per-column repost hiding kept quotes, pinned posts and original posts with a repost action')
  // Exercise a real X WebContentsView without involving the left page's scrollbar.
  const widths = () =>
    page.locator('.column').evaluateAll((els) => els.map((e) => Math.round(e.getBoundingClientRect().width)))
  const setWidth = (index, width) =>
    page.evaluate(
      ([deck, id, width]) => window.deck.change(deck, { type: 'edit-column', id, patch: { width } }),
      [deck.id, deck.columns[index].id, width],
    )
  await setWidth(1, 360)
  await setWidth(0, 380)
  await until(async () => (await widths()).join() === '380,360', 'Fixed widths not applied')
  const dragAt = (type, x) =>
    app.evaluate(
      (_, [type, x]) => {
        const host = globalThis.testDeck.contentView.children
          .filter((h) => h.getVisible() && h.children[0]?.webContents.getURL() === 'https://x.com/home')
          .sort((a, b) => a.getBounds().x - b.getBounds().x)[1]
        // The active outline clips the host by 1 DIP. Input coordinates
        // are relative to the full page, whose origin stays fixed inside it.
        const view = host.children[0]
        const windowBounds = globalThis.testDeck.getContentBounds()
        const clip = host.getBounds()
        const page = view.getBounds()
        const y = 136
        const wc = view.webContents
        wc.sendInputEvent({
          type,
          x,
          y,
          globalX: windowBounds.x + clip.x + page.x + x,
          globalY: windowBounds.y + clip.y + page.y + y,
          button: 'left',
          clickCount: 1,
          modifiers: type === 'mouseMove' ? ['leftButtonDown'] : [],
        })
      },
      [type, x],
    )
  const viewWidths = async () => (await read('innerWidth')).join()
  await until(async () => (await viewWidths()) === '380,360', 'X views did not adopt starting widths')
  await dragAt('mouseDown', 2)
  await dragAt('mouseMove', 74)
  await until(
    async () => (await viewWidths()) === '452,360',
    'Moving the native boundary did not resize the left column',
  )
  assert.equal((await saved()).decks[0].columns[0].width, 380)
  await dragAt('mouseUp', 2)
  await until(async () => (await saved()).decks[0].columns[0].width === 452, 'New width was not saved')
  assert.equal((await saved()).decks[0].columns[1].width, 360)
  const grip = await page.locator('.resize-grip').boundingBox()
  await page.mouse.move(grip.x + 2, grip.y + 1)
  await page.mouse.down()
  await page.mouse.move(grip.x - 20, grip.y + 2)
  await until(async () => (await widths())[0] === 430, 'Shell boundary did not resize')
  await page.keyboard.press('Escape')
  await page.mouse.up()
  await until(async () => (await widths())[0] === 452, 'Escape did not revert the preview')
  console.log('Boundary resize preserved fixed neighbors, saved on release and reverted on Escape')

  await read(`document.querySelector('#a').insertAdjacentHTML('beforeend',
    '<div style="width:240px"><div id="photos" style="position:relative"><div style="padding-bottom:50%"></div><div data-testid="tweetPhoto" style="position:absolute;inset:0"><img src="data:image/gif;base64,R0lGODlhAQABAIAAAAAAAP///ywAAAAAAQABAAACAUwAOw=="></div></div></div>'+
    '<div data-testid="tweetPhoto" id="movie"><video></video></div>'+
    '<div style="width:268px;display:flex;flex-direction:column" id="tile">'+
    '<div data-testid="tweetText">Clip</div><div style="width:100%"><div id="clip" style="aspect-ratio:2" data-testid="videoComponent"><div data-testid="tweetPhoto"></div></div></div>'+
    '<div role="group">Actions</div></div>'+
    '<div style="width:268px;display:flex;flex-direction:row"><div id="link-text" data-testid="tweetText">Link</div><div data-testid="card.wrapper"><a id="preview" href="https://example.org" style="display:flex;flex-direction:row">'+
    '<div><div data-testid="card.layoutLarge.media" style="aspect-ratio:2"><img></div></div><div data-testid="card.layoutLarge.detail">Example</div></a></div></div>'+
    '<div style="width:268px"><div data-testid="card.wrapper" id="simple"><a><div data-testid="tweetPhoto" style="aspect-ratio:2"><img></div></a></div></div>')`)
  const sizes = () =>
    read(`(()=>{
    const photo = document.querySelector('#photos')
    const blurred = el => getComputedStyle(el, '::after').backdropFilter !== 'none'
    return [photo.offsetWidth,photo.offsetHeight,blurred(photo.lastChild),blurred(document.getElementById('movie'))].join()
  })()`)
  const media = await editor()
  await media.getByRole('switch', { name: '画像を縮小' }).check()
  await media.getByRole('switch', { name: '画像をぼかす' }).check()
  await closePanel(app, '適用', 'edit')
  await until(
    async () => (await sizes()).join('|') === '120,60,true,false|240,120,false,false',
    'Photo frame, blur or video exclusion failed',
  )
  const enlarge = (selector) =>
    read(`(()=>{
    const button=document.querySelector('${selector} .deck-enlarge')
    if(!button)return null
    const photo=button.parentElement.getBoundingClientRect(), icon=button.getBoundingClientRect()
    return [Math.round(icon.top-photo.top),Math.round(photo.right-icon.right),icon.width]
  })()`)
  await until(
    async () => (await enlarge('#photos')).join('|') === '2,2,24|2,2,28',
    'Single-image controls missed their compact or original positions',
  )
  await read('document.querySelector("#photos [data-testid=tweetPhoto]").append(document.createElement("video"))')
  await until(async () => (await sizes())[0] === '120,60,false,false', 'Video lost its scale or was blurred')
  const geometry = await read(`(()=>{
    const rect = s=>document.querySelector(s).getBoundingClientRect()
    const clip = rect('#clip'), text = rect('#tile > div'), actions = rect('#tile [role=group]')
    const preview = rect('#preview [data-testid="card.layoutLarge.media"]'), headline = rect('#preview > div:last-child')
    const caption = rect('#link-text')
    const below = (media,body) => media.top>=body.bottom && Math.abs(media.left+media.width/2-body.left-body.width/2)<1
    return [clip.width,clip.height,below(clip,text),text.width,actions.width,
      preview.width,below(preview,caption),headline.top>=preview.bottom,rect('#simple [data-testid=tweetPhoto]').width]
  })()`)
  assert.deepEqual(geometry[0], [134, 67, true, 268, 268, 134, true, true, 134])
  assert.equal(geometry[1][0], 268)
  // A fixed-width wrapper can itself be widened to include the avatar. Its
  // child must not compensate for the same indent a second time.
  await read(`document.querySelector('main').insertAdjacentHTML('afterbegin',
    '<article data-testid="tweet" id="wide-photo" style="width:360px;display:flex">'+
    '<div><div data-testid="Tweet-User-Avatar" style="width:40px;height:40px;margin-right:8px"></div></div>'+
    '<div style="flex:1;min-width:0"><div data-testid="User-Name">Sample</div><div data-testid="tweetText">Caption</div>'+
    '<div style="width:312px"><div data-testid="tweetPhoto" style="aspect-ratio:2"><img></div></div></div></article>')`)
  for (const widePostText of [false, true, false]) {
    await page.evaluate(
      ([id, widePostText]) => window.deck.change(id, { type: 'preferences', patch: { widePostText } }),
      [deck.id, widePostText],
    )
    await until(
      async () =>
        (
          await read(`(()=>{
      const rect = s=>document.querySelector('#wide-photo [data-testid='+s+']').getBoundingClientRect()
      const text = rect('tweetText'), photo = rect('tweetPhoto')
      return text.width===${widePostText ? 360 : 312} && photo.top>=text.bottom && photo.width===text.width/2 &&
        Math.abs(photo.left+photo.width/2-text.left-text.width/2)<1
    })()`)
        )[0],
      'Single photo did not follow the caption center',
    )
  }
  await read('document.querySelector("#wide-photo").remove()')

  // Reuse the same post with a mosaic, a native horizontal carousel, then a single image.
  await read(`document.querySelector('#a').insertAdjacentHTML('beforeend',
    '<div id="album" style="width:300px;display:flex;flex-direction:column">'+
    '<div data-testid="tweetText">Full-width caption</div><div id="mosaic" style="position:relative"></div></div>')`)
  const expectSlides = (back, forward) =>
    until(
      async () => {
        const [visible] = await read(
          `[...document.querySelectorAll('#mosaic > .deck-slide')].map(el=>!!el.offsetWidth)`,
        )
        return visible.join() === [back, forward].join()
      },
      'Incorrect compact slide controls, expected ' + [back, forward],
    )
  const slide = async (direction) => {
    const [moved] = await read(`(()=>{
      const row=document.querySelector('#mosaic')
      const button=row.querySelector('.deck-slide[data-deck-shrink=${direction}]')
      if(!button)return null
      row.scrollIntoView({block:'center',behavior:'instant'})
      const box=button.getBoundingClientRect(), prior=row.scrollLeft
      if(document.elementFromPoint(box.x+box.width/2,box.y+box.height/2)!==button)return 'covered'
      button.click()
      return row.scrollLeft-prior
    })()`)
    assert.ok(direction === 'back' ? moved < 0 : moved > 0, direction + ' slide failed: ' + moved)
  }
  for (const count of [1, 2, 3, 4, 8, 1]) {
    await read(`document.querySelector('#mosaic').innerHTML = ${count}===8
      ? '<div style="display:flex;overflow-x:auto">'+
        '<a style="width:150px;flex:none"><div data-testid="tweetPhoto" style="aspect-ratio:1"><img></div></a>'.repeat(8)+'</div>'
      : '<div style="padding-bottom:50%"></div><div style="position:absolute;inset:0">'+
        Array.from({length:${count}},(_,i)=>'<a href="/user/status/1/photo/'+(i+1)+'" style="position:absolute;inset:0">'+
          '<div data-testid="tweetPhoto" style="position:absolute;inset:0"><img></div></a>').join('')+'</div>'`)
    const album = () =>
      read(`(()=>{
      const album=document.querySelector('#album')
      const caption=album.firstChild.getBoundingClientRect()
      const boxes=[...album.querySelectorAll('[data-testid=tweetPhoto]')].map(el=>el.getBoundingClientRect())
      const visible=boxes.filter(b=>b.left>=caption.left-1 && b.right<=caption.right+1)
      return [caption.width,boxes[0].top>=caption.bottom,boxes[0].left-caption.left,visible.length,
        boxes.every((b,i)=>b.top===boxes[0].top && b.height>0 && b.width>70 && (!i || boxes[i-1].right<b.left))]
    })()`)
    const expected = [300, true, count === 1 ? 75 : 0, Math.min(count, 3), true]
    await until(
      async () => (await album())[0].join() === expected.join(),
      'Compact photo layout failed for ' + count,
    )
    if (count === 8) {
      assert.equal((await album())[1][3], 2)
      await expectSlides(false, true)
      await slide('forward')
      await expectSlides(true, true)
      await slide('forward')
      await slide('back')
      const scroll = await read(`(()=>{
        const root=document.querySelector('#mosaic')
        const text=root.previousElementSibling
        const x=text.getBoundingClientRect().left
        const wheel=(options)=>root.querySelector('img').dispatchEvent(new WheelEvent('wheel',{bubbles:true,cancelable:true,...options}))
        wheel({deltaX:1000})
        const end=root.scrollLeft>0 && root.scrollLeft===root.scrollWidth-root.clientWidth &&
          Math.abs(root.querySelector('a:last-child [data-testid=tweetPhoto]').getBoundingClientRect().right-root.getBoundingClientRect().right)<1
        wheel({deltaY:-1000,shiftKey:true})
        return [end,root.scrollLeft,text.getBoundingClientRect().left===x]
      })()`)
      assert.deepEqual(scroll[0], [true, 0, true])
    }
  }
  // The same three photos can fit or overflow without X replacing any DOM.
  await read(`document.querySelector('#mosaic').innerHTML =
    '<style>#mosaic [data-deck-shrink=tile]{flex-basis:92px!important;width:92px!important}</style>'+
    '<div data-testid="ScrollSnap-List" style="display:flex;overflow-x:auto">'+
    '<a><div data-testid="tweetPhoto" style="min-width:40px"><img></div></a>'.repeat(3)+'</div>'+
    '<button aria-label="前のスライド" style="position:absolute;left:0">←</button>'+
    '<div role="button" aria-label="Next" style="position:absolute;right:0">→</div>'+
    '<button aria-label="More" style="position:absolute;right:0;bottom:0">…</button>'`)
  await expectSlides(false, false)
  const buttons = await read(
    `[...document.querySelectorAll('#mosaic > [aria-label]:not(.deck-slide)')].map(el=>el.checkVisibility())`,
  )
  assert.deepEqual(buttons, [
    [false, false, true],
    [true, true, true],
  ])
  await until(
    async () => (await enlarge('#mosaic'))[0]?.join() === '2,2,24',
    'Compact tile control missed its corner',
  )
  await read('document.querySelector("#album").style.width="240px"')
  await expectSlides(false, true)
  await slide('forward')
  await expectSlides(true, false)
  await slide('back')
  await expectSlides(false, true)
  await read('document.querySelector("#album").style.width="300px"')
  await expectSlides(false, false)
  console.log(
    'Compact slide controls followed overflow on resize, preserving other actions and full-size controls',
  )
  await read('document.querySelector("#album").remove()')
  await read('document.querySelector("#preview").parentElement.replaceChildren("plain link")')
  await until(
    async () =>
      (
        await read('document.querySelector("#tile").nextElementSibling.querySelector("[data-deck-shrink]")===null')
      )[0],
    'A text link retained preview sizing',
  )
  console.log('Compact image, video, link preview, text and action geometry remained scoped to the chosen column')

  await button(page, '設定').click()
  const preferences = await panelWindow(app, 'settings')
  const source = await editor()
  await button(source, '許可ワードを追加').click()
  const allow = preferences.getByRole('region', { name: '許可ワード' })
  await allow.getByText('高度な設定', { exact: true }).click()
  await allow.getByRole('checkbox', { name: '正規表現を使う' }).check()
  await allow.getByRole('textbox', { name: '正規表現' }).fill('青空|SALE7')
  await closePanel(app, '閉じる', 'edit')
  await allow.getByRole('textbox', { name: 'サンプル文字列' }).fill('今日は青空')
  assert.equal(await allow.locator('mark').innerText(), '青空')
  await button(allow, '登録').click()
  await button(allow, '全タイルに適用（今後も含む）').click()
  await button(allow, '全タイルから外す').waitFor()
  const changed = await saved()
  assert.deepEqual(changed.decks[1].columns[0].wordIds, [changed.prefs.allowedWords[0].id])
  await read(
    'document.getElementById("q").insertAdjacentHTML("afterbegin",\'<div data-testid="promotedIndicator"></div>\')',
  )
  await preferences.getByRole('switch', { name: /タイムラインと返信欄の広告を非表示/ }).check()
  const filter = { languages: ['ja'], regions: ['JP'], showRegion: false }
  assert.ok(
    await page.evaluate(
      ([deck, id, filter]) =>
        window.deck.change(deck, { type: 'edit-column', id, patch: { filter, showReposts: false } }),
      [deck.id, deck.columns[0].id, filter],
    ),
  )
  // Only the allowed repost and the promoted quote survive these filters.
  await expect('forYou:bq', all)
  const both = await editor()
  await both.locator('.column-words input').first().check()
  await closePanel(app, '適用', 'edit')
  await expect('forYou:q', all)
  const priority = allow.getByRole('checkbox', { name: '禁止ワードより優先する' })
  for (const on of [true, false]) {
    await button(allow, '編集').click()
    assert.equal(await priority.isChecked(), !on)
    await priority.setChecked(on)
    await button(allow, '変更を保存').click()
    await expect(on ? 'forYou:bq' : 'forYou:q', all)
  }
  assert.equal(
    await preferences
      .getByRole('region', { name: '禁止ワード' })
      .getByRole('checkbox', { name: '禁止ワードより優先する' })
      .count(),
    0,
  )
  await button(allow, '全タイルから外す').click()
  await expect('forYou:', 'forYou:abcd')
  await closePanel(app, '閉じる', 'settings')
  console.log(
    'Allow rules bypass ads, repost, language and region filters, but blocked words win unless the allowed word has priority',
  )
} finally {
  await app.close()
}
