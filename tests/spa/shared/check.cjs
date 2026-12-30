const assert = require('node:assert/strict')
const position = require('../../../apps/electron/shared/position.cjs')
module.exports = async (ctx) => {
  const { wc, run, wait, until, log, mode, idle } = ctx
  const recovered = require('./recovery.cjs')(ctx)
  const meta = () =>
    run(
      `({paths:paths.slice(),ids:__mixed.detail(),forms:[...document.querySelectorAll('[data-form]')].map(f=>[f.elements.term.value,f.elements.sort.value]),counts:[4,3].map(i=>Number(document.querySelector('[data-count="'+i+'"]').innerText)),remote:__mixed.count()})`,
    )
  await until('cols().length===7&&cols().every(c=>c.querySelector("article"))')
  log('initial', await meta())
  for (const [i, q, sort] of [
    [1, 'space news', 'top'],
    [2, 'banana', 'live'],
  ]) {
    await run('__mixed.change(' + i + ',' + JSON.stringify(q) + ',' + JSON.stringify(sort) + ')')
    await until('__mixed.state()[' + i + '].id&&__mixed.state()[' + i + '].id===__mixed.ids(' + i + ')[0]')
  }
  await wait(600)
  if (mode.includes('partial')) assert(await run('__mixed.read(3)'))
  if (mode.includes('clear')) assert(await run('__mixed.read(4)'))
  const deep = mode.includes('deep')
  const mixedDepth = mode.includes('blend') ? (mode.includes('arrival') ? [1, 3, 5] : [0, 2, 4, 6]) : null
  for (const y of deep ? [1800, 3600, 5400, 7200] : [850]) {
    const targets = ctx.paths.map((_, i) => (!mixedDepth || mixedDepth.includes(i) ? y : 850) + i * 145)
    await run('cols().forEach((c,i)=>c.scrollTop=' + JSON.stringify(targets) + '[i])')
    await wait(1200)
  }
  await wait(1300)
  if (!deep) {
    // Also exercise an aggregate notification without a post permalink.
    await run(
      `(()=>{const c=cols()[4],a=__mixed.measure(c).filter(x=>x.key.startsWith('notification-')).sort((a,b)=>Math.abs(a.top-400)-Math.abs(b.top-400))[0];c.scrollTop+=(a.top+a.bottom-innerHeight)/2})()`,
    )
    await wait(950)
  }
  for (let j = 0; j < 120 && !idle(); j++) await wait(50)
  assert(idle())
  const before = await meta()
  const items = await run(
    'cols().map(c=>(' + position.single.replace('document.scrollingElement', 'c') + ').items[0])',
  )
  const scroll = await run('cols().map(c=>c.scrollTop)')
  log('before', before, items, scroll)
  if (mixedDepth)
    assert.deepEqual(
      scroll.flatMap((y, i) => (y >= 2700 ? [i] : [])),
      mixedDepth,
    )
  assert.deepEqual(before.forms, [
    ['space news', 'top'],
    ['banana', 'live'],
  ])
  assert.deepEqual(
    before.counts,
    mode.includes('partial') ? [2, 0] : mode.includes('clear') ? [0, 0] : [3, 1],
  )
  if (!deep) assert(items[4].key.startsWith('notification-'))
  assert(items.every((x) => x && x.top < 900 && x.bottom > 54))
  // Reading the DOM can start another pagination request after the first idle check.
  if (!idle()) {
    log('awaitingPagination')
    await ctx.waitForIdle()
  }
  const pid = wc.getOSProcessId()
  log('inject', pid)
  wc.forcefullyCrashRenderer()
  await recovered
  assert.notEqual(wc.getOSProcessId(), pid)
  const inspect = async (label) => {
    const after = await meta()
    const positions = await run(
      'cols().map((c,i)=>{const a=__mixed.find(c,' +
        JSON.stringify(items.map((x) => x.key)) +
        '[i]),r=a?.getBoundingClientRect();return [r?.top,r?.bottom,c.scrollTop]})',
    )
    const delta = positions.map((p, i) => (Number.isFinite(p[0]) ? p[0] - items[i].top : null))
    log(label, after, delta, positions)
    return { after, delta }
  }
  const first = await inspect('immediate')
  await wait(5500)
  const last = await inspect('settled')
  for (const { after, delta } of [first, last]) {
    const expected = mode.includes('arrival') ? { ...before, counts: [2, 1], remote: 2 } : before
    assert.deepEqual(after, expected)
    assert(delta.every((v) => Number.isFinite(v) && Math.abs(v) <= 1))
  }
  if (mode.includes('arrival')) {
    await wc.capturePage()
    await wait(500)
    require('fs').writeFileSync('seven-restored.png', (await wc.capturePage()).toPNG())
  }
  await run("cols().forEach(c=>{c.dispatchEvent(new WheelEvent('wheel',{deltaY:-120}));c.scrollTop=0})")
  await wait(1800)
  log('returned', await run('__mixed.state()'))
  for (const i of [3, 4]) {
    const b = await meta()
    const ok = await run('__mixed.read(' + i + ')')
    log('readAfter', i, ok, await meta())
    assert.equal(ok, b.counts[i === 3 ? 1 : 0] > 0)
  }
  assert.deepEqual((await meta()).counts, [0, 0])
  log('done')
}
