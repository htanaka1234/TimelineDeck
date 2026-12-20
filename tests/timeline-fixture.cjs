// A notice reappears only after the guest has clicked the previous one.
// Page loads, timers and freeze/resume events never issue refresh requests.
exports.timeline = (q) => `<!doctype html>
<main data-testid="primaryColumn" style="height:3200px">
  <article data-testid="tweet"><a href="/fixture/status/123"><time>Timeline</time></a></article>
</main>
<script>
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
