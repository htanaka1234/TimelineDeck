import assert from 'node:assert/strict'
import { until } from './windows.mjs'

export async function checkActivation(app, page, timeline, sibling, guest) {
  const original = await app.evaluate(() => globalThis.testDeck.getBounds())
  await page.keyboard.press('Control+2')
  await page.waitForSelector('#col-' + sibling.id + '.active')
  const box = await page.locator('#web-' + timeline.id).boundingBox()
  assert.ok(box && box.width > 100)
  const mid = box.x + box.width / 2

  const { default: koffi } = await import('koffi')
  const user = koffi.load('user32.dll')
  const msg = user.func('intptr_t SendMessageW(void *hwnd, uint32_t msg, uintptr_t wParam, intptr_t lParam)')
  const child = user.func('void *FindWindowExW(void *parent, void *after, const char16_t *cls, void *text)')
  const pos = user.func('int SetWindowPos(void *hwnd, intptr_t after, int x, int y, int w, int h, uint32_t flags)')
  const cursor = user.func('int GetCursorPos(_Out_ int32_t *point)')
  const dpi = user.func('uint32_t GetDpiForWindow(void *hwnd)')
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
  function aim(x, y) {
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
  }
  const external = create(0x80088, 'STATIC', null, 0x80000000, 0, 0, 100, 80, null, null, null, null)
  try {
    assert.ok(external && transparent(external, 0, 0, 2))
    top(target, true)
    aim(mid, box.y + 120)
    assert.equal(check(), 1)
    const renderer = child(target, null, 'Chrome_RenderWidgetHostHWND', null)
    assert.ok(renderer, 'Missing Chromium window')
    const checkRenderer = () => Number(msg(renderer, 0x21, target, (0x201 << 16) | 1))
    assert.equal(checkRenderer(), 1)
    assert.ok(pos(external, 0, 0, 0, 0, 0, 0x57)) // Show without activation or a z-order change
    assert.ok(pos(target, external, 0, 0, 0, 0, 0x13))
    assert.ok(style(external, -20) & style(target, -20) & 8, 'Both windows must be topmost')
    assert.equal(previous(target, 3), external, 'External peer must be above the deck')
    for (let i = 0; i < 2; i++) {
      assert.equal(check(), 1, 'A passive topmost application blocked the active deck')
      assert.equal(checkRenderer(), 1, 'A passive topmost application blocked an X page')
    }
    await outline(true)
    top(other, true)
    await outline(false)
    // The outline can take a polling interval to update. Aim again in case
    // the user moved the pointer while we waited, without moving their cursor.
    aim(mid, box.y + 120)
    assert.equal(check(), 2, 'Click through to a background window')
    assert.equal(checkRenderer(), 2, 'Click through to a background Chromium page')
    assert.equal(check(0xa1, 2), 1, 'Background caption lost the first click')
    await page.waitForSelector('#col-' + timeline.id + '.active', { timeout: 4000 })
    await outline(false)
    top(target, true)
    await outline(true)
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
    top(other, true)
    aim(mid, box.y + 20)
    assert.equal(check(), 1, 'Visible up button blocked')
    aim(mid + 20, box.y + 20)
    assert.equal(check(), 2, 'Hover padding passed an unintended click into the page')
    aim(mid, box.y + 120)
    // An unrelated foreground app can prevent a non-activating HWND_TOP
    // from taking first place. Pinning the peer must not change the result.
    top(target)
    const normal = check()
    top(other, true)
    assert.equal(check(), normal, 'Pinned peer changed ordinary-window activation')
    top(other)
    assert.equal(check(), 2, 'Ordinary background deck passed the first click')
    await outline(false)
    await guest("window.dispatchEvent(new WheelEvent('wheel',{deltaY:80}))")
    aim(mid, box.y + 120)
    assert.equal(check(), 2, 'Scripted wheel activated a background deck')
    await page.keyboard.press('Control+2')
    await page.waitForSelector('#col-' + sibling.id + '.active')
    await outline(false)
    const before = await guest('scrollY')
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
    }, timeline.url)
    await until(async () => (await guest('scrollY')) > before, 'Wheel no longer scrolled the page')
    await outline(true)
    await page.waitForSelector('#col-' + timeline.id + '.active', { timeout: 4000 })
    assert.equal(check(), 1, 'A wheel over a background tile did not restore page clicks')
    assert.equal(checkRenderer(), 1, 'Chromium still blocked the click after scrolling')
    console.log('Wheel scrolling restored the tile outline and native page clicks')
    console.log('Only decks accepting page clicks highlighted the selected tile')
    console.log(
      'Passive topmost apps allowed clicks. Background decks selected the column and protected the page.',
    )
  } finally {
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
