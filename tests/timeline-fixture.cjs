// A notice reappears only after the guest has clicked the previous one.
// Page loads, timers and freeze/resume events never issue refresh requests.
exports.timeline = (q, benchmark = false) => `<!doctype html>
<main data-testid="primaryColumn" style="height:3200px">
  <article data-testid="tweet"><a href="/fixture/status/123"><time>Timeline</time></a></article>
</main>
<script>
  ${benchmark ? "document.addEventListener('mouseenter', event => event.stopPropagation(), true)" : ''}
  function offer() {
    const notice = document.querySelector('main').appendChild(document.createElement('button'))
    notice.textContent = 'Show new posts'
    notice.onclick = async () => {
      notice.remove()
      const response = await fetch('/fixture/refresh?q=${encodeURIComponent(q)}', {
        cache: 'no-store', headers: { 'X-Fixture-Start': String(Date.now()) }
      })
      if (!response.ok) throw Error('Fixture refresh failed')
      document.querySelector('time').textContent = await response.text()
      setTimeout(offer, 4000)
    }
  }
  offer()
</script>`

exports.performanceColumns = (profile, count) => {
  const { makeColumn, defaults, queryUrl } = require('@timelinedeck/core/model')
  const columns = []
  for (let i = 0; i < count; i++) {
    const url = queryUrl(count + '-' + i, true)
    const column = makeColumn(profile, 'url', { ...defaults, refreshSeconds: 120 }, url)
    columns.push(column)
    if (i >= 2) column.stack = columns[i - ((i - 2) % 4)].id
  }
  return columns
}
