import { writeFile } from 'node:fs/promises'

export async function capturePicker(app, page, file) {
  const rect = await page.locator('.auth-chooser').evaluate((el) => ({
    x: el.offsetLeft,
    y: el.offsetTop,
    width: el.offsetWidth,
    height: el.offsetHeight,
  }))
  const png = await app.evaluate(async ({ BrowserWindow }, bounds) => {
    const wc = BrowserWindow.getAllWindows()[0].webContents
    // Let the host paint after the native login view has been hidden.
    wc.setBackgroundThrottling(false)
    wc.invalidate()
    await Promise.race([
      wc.executeJavaScript(
        'new Promise(done => requestAnimationFrame(() => requestAnimationFrame(() => done(true))))',
      ),
      new Promise((done) => setTimeout(done, 1500)),
    ])
    return (await wc.capturePage(bounds)).toDataURL()
  }, rect)
  await writeFile(file, Buffer.from(png.split(',')[1], 'base64'))
}
