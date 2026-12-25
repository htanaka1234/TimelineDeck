import assert from 'node:assert/strict'
import { until } from './windows.mjs'

export async function checkActivation(app, page, timeline, sibling, guest) {
  const original = await app.evaluate(() => globalThis.testDeck.getBounds())
  await page.keyboard.press('Control+2')
  await page.waitForSelector('#col-' + sibling.id + '.active')
  const box = await app.evaluate(
    (_, url) =>
      globalThis.testDeck.contentView.children
        .find((host) => host.getVisible() && host.children[0]?.webContents?.getURL() === url)
        ?.getBounds(),
    timeline.url,
  )
  assert.ok(box && box.width > 100)
  const mid = box.x + box.width / 2

  const { default: koffi } = await import('koffi')
  const user = koffi.load('user32.dll')
  const msg = user.func('intptr_t SendMessageW(void *hwnd, uint32_t msg, uintptr_t wParam, intptr_t lParam)')
  const child = user.func('void *FindWindowExW(void *parent, void *after, const char16_t *cls, void *text)')
  const pos = user.func('int SetWindowPos(void *hwnd, intptr_t after, int x, int y, int w, int h, uint32_t flags)')
  const cursor = user.func('int GetCursorPos(_Out_ int32_t *point)')
  const dpi = user.func('uint32_t GetDpiForWindow(void *hwnd)')
  const client = user.func('int ClientToScreen(void *hwnd, _Inout_ int32_t *point)')
  // A second process can leave a topmost window above the deck without
  // taking focus. Reproduce that with an invisible popup owned by this test.
  const create = user.func(
    'void *CreateWindowExW(uint32_t ex, const char16_t *cls, const char16_t *name, uint32_t style, int x, int y, int w, int h, void *parent, void *menu, void *instance, void *param)',
  )
  const transparent = user.func(
    'int SetLayeredWindowAttributes(void *h, uint32_t color, uint8_t alpha, uint32_t flags)',
  )
  const destroy = user.func('int DestroyWindow(void *h)')
  const previous = user.func('void *GetWindow(void *hwnd, uint32_t command)')
  const style = user.func('uint32_t GetWindowLongW(void *hwnd, int index)')
  const foreground = user.func('uintptr_t GetForegroundWindow()')
  const [target, other] = await app
    .evaluate(({ BrowserWindow }) => {
      const w = globalThis.testDeck
      const other = (globalThis.peer = new BrowserWindow({
        show: false,
        opacity: 0,
        frame: false,
        width: 300,
        height: 200,
        skipTaskbar: true,
      }))
      w.setOpacity(0)
      w.setSkipTaskbar(true)
      w.show()
      return [w, other].map((x) => String(x.getNativeWindowHandle().readBigUInt64LE()))
    })
    .then((values) => values.map(BigInt))
  // Query WM_MOUSEACTIVATE directly on our own HWNDs. No system mouse or
  // keyboard input is generated. 1 = MA_ACTIVATE, 2 = MA_ACTIVATEANDEAT.
  const check = (button = 0x201, hit = 1) => Number(msg(target, 0x21, target, (button << 16) | hit))
  const outline = async (expected) => {
    await until(
      () =>
        page
          .locator('.column.active')
          .evaluate(
            (el, expected) =>
              (getComputedStyle(el, '::before').boxShadow !== 'none') === expected &&
              parseFloat(getComputedStyle(el).getPropertyValue('--active-edge')) > 0 === expected,
            expected,
          ),
      'Tile outline did not follow the first-click guard',
    )
  }
  const top = (h, pin = false) => {
    const flags = 0x1 | 0x2 | 0x10 | 0x40 // Show without activating, moving or resizing
    if (!pin) pos(h, -2, 0, 0, 0, 0, flags)
    assert.equal(pos(h, pin ? -1 : 0, 0, 0, 0, 0, flags), 1)
  }
  // Move our transparent test window under the pointer. Never move the system cursor.
  function aim(x, y, coverage = 'half') {
    const pt = Buffer.alloc(8)
    assert.ok(cursor(pt))
    const scale = dpi(target) / 96
    assert.ok(
      pos(
        target,
        0,
        pt.readInt32LE() - Math.round(x * scale),
        pt.readInt32LE(4) - Math.round(y * scale),
        0,
        0,
        0x15,
      ),
    )
    const origin = Buffer.alloc(8)
    assert.ok(client(target, origin))
    const left = Math.round(box.x * scale)
    const width = Math.round((box.x + box.width) * scale) - left
    const start = Math.round(box.y * scale)
    const end = Math.round((box.y + box.height) * scale)
    const height = Math.ceil((end - start) / 2) - Number(coverage === 'below')
    const coverTop = y < box.y + box.height / 2 ? end - height : start
    assert.ok(
      pos(
        cover,
        -1,
        origin.readInt32LE() + left,
        origin.readInt32LE(4) + coverTop,
        width,
        height,
        coverage === 'none' ? 0x90 : 0x50,
      ),
    )
    return pt
  }
  const external = create(0x80088, 'STATIC', null, 0x80000000, 0, 0, 100, 80, null, null, null, null)
  const cover = create(0x88, 'STATIC', null, 0x80000000, 0, 0, 1, 1, null, null, null, null)
  try {
    assert.ok(cover)
    assert.ok(external && transparent(external, 0, 0, 2))
    top(target, true)
    const rect = Buffer.alloc(16)
    assert.ok(user.func('int GetWindowRect(void *hwnd, _Out_ int32_t *rect)')(target, rect))
    const [x, y, right, bottom] = [0, 4, 8, 12].map((offset) => rect.readInt32LE(offset))
    const inset = Math.floor((6 * dpi(target)) / 96)
    const hit = (px, py) => Number(msg(target, 0x84, 0, (py << 16) | (px & 0xffff)))
    assert.equal(hit(x + inset, y + 100), 10) // HTLEFT
    assert.equal(hit(right - 1 - inset, bottom - 1 - inset), 17) // HTBOTTOMRIGHT
    assert.equal(hit(x + 30, y + 100), 1) // HTCLIENT
    // Simulate a Control press whose release never reached the guest.
    await page.evaluate(() => {
      const observer = new MutationObserver(() => {
        if (document.querySelector('.tile-number')) {
          window.sawNumbers = true
          observer.disconnect()
        }
      })
      observer.observe(document.body, { childList: true, subtree: true })
      window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Control' }))
    })
    await page.waitForFunction(() => window.sawNumbers)
    await page.waitForSelector('.tile-number', { state: 'detached' })
    aim(mid, box.y + 120)
    const renderer = child(target, null, 'Chrome_RenderWidgetHostHWND', null)
    assert.ok(renderer, 'Missing Chromium window')
    const checkRenderer = () => Number(msg(renderer, 0x21, target, (0x201 << 16) | 1))
    top(external, true)
    assert.ok(style(external, -20) & style(target, -20) & 8, 'Both windows must be topmost')
    // IME and shell windows can sit between the two test windows.
    let above = previous(target, 3)
    for (let i = 0; above && above !== external && i < 256; i++) above = previous(above, 3)
    assert.equal(above, external, 'External peer must be above the deck')
    // A background test process cannot assume that Windows allows foreground focus.
    if (BigInt(foreground()) === target) {
      assert.equal(check(), 1, 'A passive topmost application blocked the active deck')
      assert.equal(checkRenderer(), 1, 'A passive topmost application blocked an X page')
      await outline(true)
    }
    // WM_MOUSEACTIVATE also schedules focus of the selected WebContents.
    // Re-establish the background condition before each independent hit test.
    const blurDeck = async () => {
      await app.evaluate(async () => {
        await new Promise((resolve) => setImmediate(resolve))
        globalThis.peer.show()
        globalThis.peer.focus()
      })
      await outline(false)
    }
    await blurDeck()
    top(target, true)
    assert.notEqual(BigInt(foreground()), target)
    assert.ok(style(target, -20) & 8 && !(style(other, -20) & 8))
    await outline(false)
    // The outline can take a polling interval to update. Aim again in case
    // the user moved the pointer while we waited, without moving their cursor.
    aim(mid, box.y + 120, 'below')
    assert.equal(check(), 1, 'Less than half the page was covered')
    assert.equal(checkRenderer(), 1, 'Chromium blocked a mostly visible page')
    await blurDeck()
    aim(mid, box.y + 120)
    assert.equal(check(), 2, 'Click through to a background window')
    await blurDeck()
    aim(mid, box.y + 120)
    assert.equal(checkRenderer(), 2, 'Click through to a background Chromium page')
    assert.equal(check(0xa1, 2), 1, 'Background caption lost the first click')
    await page.waitForSelector('#col-' + timeline.id + '.active', { timeout: 4000 })
    await blurDeck()
    // Bringing the deck to the top without focus must leave it guarded.
    top(target, true)
    await outline(false)
    assert.equal(await page.locator('.column.active').getAttribute('id'), 'col-' + timeline.id)
    top(other, true)
    aim(mid, 20)
    assert.equal(check(), 1, 'Title bar blocked')
    aim(mid, box.y + box.height - 28)
    assert.equal(check(), 1, 'Visible down button blocked')
    aim(mid, box.y + 20)
    assert.equal(check(), 2, 'Click went through an invisible up button')
    aim(mid, box.y + 120)
    assert.equal(check(0x204), 1, 'Right click should still pass')
    await guest("window.scrollTo({top:160,behavior:'instant'})")
    await until(() => guest("!!document.querySelector('.deck-head-up')?.offsetWidth"), 'Missing up button')
    await blurDeck()
    top(other, true)
    aim(mid, box.y + 20)
    assert.equal(check(), 1, 'Visible up button blocked')
    aim(mid + 20, box.y + 20)
    assert.equal(check(), 2, 'Hover padding passed an unintended click into the page')
    top(target)
    await blurDeck()
    aim(mid, box.y + 120)
    assert.equal(check(), 2, 'Pinned peer changed ordinary-window activation')
    top(other)
    await blurDeck()
    aim(mid, box.y + 120)
    assert.equal(check(), 2, 'Ordinary background deck passed the first click')
    await blurDeck()
    await guest("window.dispatchEvent(new WheelEvent('wheel',{deltaY:80}))")
    aim(mid, box.y + 120)
    assert.equal(check(), 2, 'Scripted wheel activated a background deck')
    await page.keyboard.press('Control+2')
    await page.waitForSelector('#col-' + sibling.id + '.active')
    await blurDeck()
    top(target, true)
    assert.ok(style(target, -20) & 8)
    const wheel = async (tile) => {
      const before = await guest('scrollY', tile.url)
      await app.evaluate(({ webContents }, url) => {
        const wc = webContents.getAllWebContents().find((w) => w.getURL() === url)
        wc.sendInputEvent({
          type: 'mouseWheel',
          x: 80,
          y: 120,
          deltaX: 0,
          deltaY: -100,
          canScroll: true,
          hasPreciseScrollingDeltas: true,
        })
      }, tile.url)
      await until(async () => (await guest('scrollY', tile.url)) > before, 'Wheel no longer scrolled the page')
      await page.waitForSelector('#col-' + tile.id + '.active', { timeout: 4000 })
    }
    aim(mid, box.y + 120, 'below')
    await wheel(timeline)
    assert.notEqual(BigInt(foreground()), target, 'Scrolling a mostly visible tile raised the deck')
    await outline(false)
    await page.keyboard.press('Control+2')
    await page.waitForSelector('#col-' + sibling.id + '.active')
    await blurDeck()
    const peerFocused = BigInt(foreground()) === other
    aim(mid, box.y + 120)
    await wheel(timeline)
    if (peerFocused) await until(() => BigInt(foreground()) === target, 'Pinned deck did not regain OS focus')
    const active = BigInt(foreground()) === target
    await outline(active)
    aim(mid, box.y + 120)
    assert.ok(style(target, -20) & 8, 'Wheel dropped the always-on-top setting')
    assert.equal(check(), active ? 1 : 2, 'The click guard did not follow actual foreground focus')
    assert.equal(checkRenderer(), active ? 1 : 2, 'Chromium guard disagreed with its owner')
    console.log('Pinned deck wheel scrolled and selected the tile. Windows foreground transferred:', active)
    if (active) {
      const focused = () => app.evaluate(({ webContents }) => webContents.getFocusedWebContents()?.getURL())
      await until(async () => (await focused()) === timeline.url, 'Wheel did not focus the scrolled tile')
      await wheel(sibling)
      await until(async () => (await focused()) === sibling.url, 'Wheel left keyboard focus on the first tile')
      await wheel(timeline)
      await until(async () => (await focused()) === timeline.url, 'Wheel failed to return to the first tile')
      // Exercise the earlier WM_MOUSEWHEEL path as well as Chromium input.
      await app.evaluate(() => globalThis.peer.focus())
      await outline(false)
      aim(mid, box.y + 120, 'below')
      msg(target, 0x20a, 120 << 16, 0)
      assert.notEqual(BigInt(foreground()), target, 'Native wheel raised a mostly visible deck')
      aim(mid, box.y + 120)
      msg(target, 0x20a, 120 << 16, 0)
      await until(() => BigInt(foreground()) === target, 'Native wheel did not activate the pinned deck')
      await outline(true)
      assert.equal(checkRenderer(), 1)
    }

    // The peer above shares Electron's input queue. This HWND belongs to
    // the test runner, so Chromium focus alone cannot satisfy this check.
    const activate = user.func('int SetForegroundWindow(void *hwnd)')
    const post = user.func('int PostMessageW(void *hwnd, uint32_t msg, uintptr_t w, intptr_t l)')
    const scrollTile = async () => {
      const before = await guest('scrollY')
      const pt = aim(mid, box.y + 120)
      const coords = (pt.readInt32LE(4) << 16) | (pt.readInt32LE() & 0xffff)
      assert.ok(post(target, 0x20a, (-120 << 16) >>> 0, coords))
      await until(async () => (await guest('scrollY')) > before, 'Window activation swallowed the scroll')
    }
    const setActivation = (activateOnScroll) =>
      page.evaluate(async (activateOnScroll) => {
        const { state } = await window.deck.boot()
        return window.deck.change(state.active, { type: 'preferences', patch: { activateOnScroll } })
      }, activateOnScroll)
    assert.ok(await setActivation(false))
    await page.keyboard.press('Control+2')
    await page.waitForSelector('#col-' + sibling.id + '.active')
    await blurDeck()
    // A fully transparent window is excluded from Windows hit testing.
    await app.evaluate(() => globalThis.testDeck.setOpacity(0.01))
    top(target, true)
    // DOM hover can open the drawer before Windows samples its resize band.
    // Wait for both signals and keep the window aligned if the pointer moves.
    await page.evaluate(() => {
      window.stopEdgeCheck = window.deck.onSignal(({ type, value }) => {
        if (type === 'drawer-edge') window.lastEdge = value
      })
    })
    try {
      const checkEdge = async (x, expected) => {
        let point = aim(x, box.y + 120, 'none')
        const current = Buffer.alloc(8)
        await until(
          async () => {
            assert.ok(cursor(current))
            if (!current.equals(point)) point = aim(x, box.y + 120, 'none')
            return page.evaluate(
              (expected) =>
                window.lastEdge === expected && !!document.querySelector('#navigation') === (expected === 'enter'),
              expected,
            )
          },
          'Drawer did not follow native ' + expected,
          3000,
        )
        return point
      }
      const edge = await checkEdge(3, 'enter')
      assert.equal(hit(edge.readInt32LE(), edge.readInt32LE(4)), 10)
      await checkEdge(-20, 'leave')
      await checkSidebarExits(page, checkEdge, (x, y) => aim(x, y, 'none'))
    } finally {
      await page.evaluate(() => window.stopEdgeCheck())
    }
    await scrollTile()
    await outline(false)
    assert.notEqual(BigInt(foreground()), target)
    assert.equal(await page.locator('.column.active').getAttribute('id'), 'col-' + sibling.id)
    assert.ok(await setActivation(true))

    const peek = user.func('int PeekMessageW(void *msg, void *hwnd, uint32_t min, uint32_t max, uint32_t flags)')
    const buffer = Buffer.alloc(64)
    const pump = setInterval(() => peek(buffer, external, 0, 0, 0), 5)
    try {
      top(target, true)
      if (!activate(external)) {
        console.log('Cross-process test skipped because Windows denied focus to the test runner')
        return
      }
      await until(() => BigInt(foreground()) === external, 'Test runner did not receive foreground focus')
      await outline(false)
      await scrollTile()
      await until(() => BigInt(foreground()) === target, 'Wheel left keyboard focus in the other process', 3000)
      await page.waitForSelector('#col-' + timeline.id + '.active', { timeout: 4000 })
      await outline(true)
      assert.equal(checkRenderer(), 1)
      assert.ok(style(target, -20) & 8)
      console.log('Wheel transferred Windows focus from another process')
    } finally {
      clearInterval(pump)
    }
  } finally {
    if (cover) destroy(cover)
    if (external) destroy(external)
    await app.evaluate((_, bounds) => {
      globalThis.peer.destroy()
      const w = globalThis.testDeck
      w.hide()
      w.setAlwaysOnTop(false)
      w.setBounds(bounds)
      w.setOpacity(1)
      w.setSkipTaskbar(false)
      // Return to --test-deck's original hidden but unpaused state.
      w.emit('show')
    }, original)
  }
}

// Windows sends no DOM leave while the pointer is on the frame or the title
// bar, so an exit through either can leave the sidebar matching :hover.
async function checkSidebarExits(page, checkEdge, aim) {
  const inside = 100
  const height = await page.evaluate(() => innerHeight)
  const hovered = () => page.evaluate(() => !!document.querySelector('.drawer-zone:hover'))
  const failures = []
  for (const [name, ...path] of [
    ['left frame', [3, 220], [-20, 220]],
    ['bottom frame', [inside, height - 3], [inside, height + 30]],
    ['title bar', [inside, 20], [inside, -30]],
    ['resting on the title bar', [inside, 20]],
  ]) {
    await checkEdge(3, 'enter')
    aim(inside, 220)
    await until(hovered, 'Pointer did not reach the open sidebar before the exit by the ' + name)
    for (const [x, y] of path) {
      aim(x, y)
      await new Promise((resolve) => setTimeout(resolve, 120))
    }
    const hidden = await until(
      () => page.evaluate(() => !document.querySelector('#navigation')),
      'Sidebar stayed open',
      2000,
    ).then(
      () => true,
      () => false,
    )
    console.log(
      'Sidebar exit by the ' + name + ':',
      hidden ? 'hidden' : 'STAYED OPEN',
      'stale hover:',
      await hovered(),
    )
    if (!hidden) failures.push(name)
    aim(-20, 220)
    await page.evaluate(() => window.dispatchEvent(new Event('blur')))
  }
  assert.deepEqual(failures, [], 'Sidebar stayed open after these exits')
}
