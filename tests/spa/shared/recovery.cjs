const position = require('../../../apps/electron/shared/position.cjs')
const align = require('../../../apps/electron/shared/restart.cjs')
module.exports = async ({ wc, run, log, boot, paths, mode, waitForIdle, until }) => {
  const execute = (_, code) => run(code)
  const stop = await position.track(wc, execute, paths.length)
  return new Promise((resolve, reject) => {
    wc.once('render-process-gone', async (_, details) => {
      const saved = stop()
      log(
        'gone',
        details.reason,
        paths.slice(),
        saved.map((p) => p?.items?.[0] ?? p),
      )
      try {
        if (mode.includes('arrival')) {
          const ack = new Promise((r) => process.once('message', r))
          process.send([Date.now(), 'advance', 60000, 2, 1])
          await ack
        }
        await boot()
        log('mountedAgain', wc.getOSProcessId())
        for (const [i, pos] of saved.entries()) {
          const key = pos?.items?.[0]?.key
          if (!key) continue
          for (let n = 0; n < Math.min(6, Math.ceil(pos.scroll / 2000)); n++) {
            const ids = await run('__mixed.ids(' + i + ')')
            if (ids.includes(key)) break
            // An automatic background poll can already hold the router after the
            // previous response, even though the Redux dispatch has completed.
            await waitForIdle()
            await run('__mixed.more(' + i + ')')
            const after = await run('__mixed.ids(' + i + ')')
            log('page', i, ids.length, after.length, key, after.indexOf(key))
            if (after.length <= ids.length) break
          }
        }
        await waitForIdle()
        await run('showRestoredRows()')
        await until('cols().length===7&&cols().every(c=>c.querySelector("article"))')
        await run('(' + require('fs').readFileSync(__dirname + '/../../../apps/electron/shared/recovery-frame.js', 'utf8') + ')()')
        const ids = await align(wc, execute, saved)
        await run('window.finishRecoveryFrames?.();window.restoreBuffer?.()')
        await run('window.confirmReadingPosition?.()')
        log('ready', ids, await run('window.columnRecovery'))
        resolve()
      } catch (e) {
        if (!wc.isDestroyed()) await run('window.restoreBuffer?.()').catch(() => {})
        reject(e)
      }
    })
  })
}
