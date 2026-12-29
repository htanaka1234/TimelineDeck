// Paste into DevTools on https://x.com/home. The watcher calls the same function in-page.
async function captureShell(mode) {
  if (location.origin !== 'https://x.com') return { auth: true }
  let doc = document
  if (mode !== 'check') {
    const response = await fetch('/home', { credentials: 'include' })
    if (!response.ok || response.redirected) return { auth: true }
    doc = new DOMParser().parseFromString(await response.text(), 'text/html')
  }
  const marker = '__INITIAL_STATE__='
  const next = ';window.__META_DATA__='
  const script = [...doc.scripts].find((el) => el.textContent.includes(marker))
  if (!script) return { auth: true }
  const text = script.textContent
  const end = text.lastIndexOf(next)
  const initial = JSON.parse(text.slice(text.indexOf(marker) + marker.length, end))
  const meta = JSON.parse(text.slice(end + next.length).replace(/;\s*$/, ''))
  const id = initial.session?.user_id
  const user = initial.entities?.users?.entities?.[id]
  const handle = user?.screen_name ?? user?.core?.screen_name
  if (!meta.isLoggedIn || initial.session?.isRestrictedSession || !id || !handle) return { auth: true }

  if (mode !== 'manual') {
    const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(String(id)))
    const key = 'TimelineDeck.spa-watch'
    const account = btoa(String.fromCharCode(...new Uint8Array(digest)))
    if (mode === 'login') localStorage.setItem(key, account)
    if (localStorage.getItem(key) !== account) return { auth: true }
    if (mode !== 'capture') return {}
  }

  const types = (value) => {
    if (Array.isArray(value)) return []
    if (value === null) return null
    if (typeof value !== 'object') return '<' + typeof value + '>'
    const entries = Object.entries(value).filter(([key]) => /^[a-zA-Z_]{1,96}$/.test(key))
    return Object.fromEntries(entries.map(([key, item]) => [key, types(item)]))
  }
  const flags = (config) =>
    Object.fromEntries(
      Object.entries(config).map(([key, flag]) => {
        const value = flag.value
        const scalar = (item) => ['number', 'boolean', 'string'].includes(typeof item)
        if (!/^[\w]{1,128}$/.test(key) || !(Array.isArray(value) ? value.every(scalar) : scalar(value)))
          throw Error('Unexpected feature switch')
        return [key, { value }]
      }),
    )
  const state = types({ ...initial, featureSwitch: null })
  state.entities.users = { entities: {}, errors: {}, fetchStatus: {} }
  for (const entity of Object.values(state.entities)) {
    for (const key of ['entities', 'errors', 'fetchStatus']) if (key in entity) entity[key] = {}
  }
  state.featureSwitch = {
    defaultConfig: flags(initial.featureSwitch.defaultConfig),
    user: { config: flags(initial.featureSwitch.user.config) },
  }
  const { env, sha, isCanary, isTwoffice, uaParserTags } = meta
  if (
    !/^[a-f0-9]{40}$/.test(sha) ||
    env !== 'prod' ||
    typeof isCanary !== 'boolean' ||
    typeof isTwoffice !== 'boolean' ||
    !uaParserTags.every((tag) => /^[\w-]{1,32}$/.test(tag))
  )
    throw Error('Unexpected metadata')

  // Build a fresh document. Drop rendered content, verification tags and unrelated inline scripts.
  const clean = document.implementation.createHTMLDocument('')
  const lang = doc.documentElement.lang
  if (!/^[a-z]{2,3}(-[A-Za-z]{2,4})?$/.test(lang)) throw Error('Unexpected language')
  clean.documentElement.lang = lang
  clean.documentElement.dir = doc.documentElement.dir === 'rtl' ? 'rtl' : 'ltr'
  clean.head.innerHTML =
    '<meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">'
  const style = clean.createElement('style')
  style.textContent = 'html,body{height:100%}'
  const sheet = clean.createElement('style')
  sheet.id = 'react-native-stylesheet'
  sheet.textContent = doc.getElementById(sheet.id).textContent
  clean.head.append(style, sheet)
  clean.body.innerHTML = '<div id="react-root" style="height:100%;display:flex"></div><script>/*STATE*/</script>'
  const runtimes = [...doc.scripts].filter((el) => el.textContent.includes('window.__SCRIPTS_LOADED__.runtime='))
  if (runtimes.length !== 1) throw Error('Unexpected runtime')
  const runtime = clean.createElement('script')
  runtime.textContent = runtimes[0].textContent
  clean.body.append(runtime)
  for (const el of doc.scripts) {
    if (!el.src || /cdn-cgi/.test(el.src)) continue
    if (!/^https:\/\/abs\.twimg\.com\/responsive-web\/client-web\/(?:i18n\/)?[\w.-]+\.js$/.test(el.src))
      throw Error('Unexpected entry script')
    const entry = clean.createElement('script')
    entry.defer = true
    entry.crossOrigin = 'anonymous'
    entry.src = el.src
    clean.body.append(entry)
  }
  const shell = {
    format: 1,
    capturedAt: new Date().toISOString(),
    page: clean.documentElement.outerHTML,
    state,
    meta: { ...types(meta), env, sha, isCanary, isTwoffice, uaParserTags },
  }

  const secrets = [id, handle, user.name ?? user.core?.name, initial.session.guestId, meta.userHash, user.email]
  for (const cookie of document.cookie.split('; ')) {
    const raw = cookie.slice(cookie.indexOf('=') + 1)
    secrets.push(raw, decodeURIComponent(raw).replace(/^"|"$/g, ''))
  }
  const serialized = JSON.stringify(shell)
  for (const value of secrets)
    if (value && String(value).length >= 5 && serialized.includes(String(value)))
      throw Error('Account information remains')
  if (mode === 'capture') return { shell }
  const link = document.createElement('a')
  link.href = URL.createObjectURL(new Blob([serialized], { type: 'application/json' }))
  link.download = 'x-shell.json'
  link.click()
  return {}
}

if (typeof spaCaptureMode === 'undefined')
  captureShell('manual')
    .then(({ auth }) => console.log(auth ? 'Sign in and try again.' : 'Saved x-shell.json'))
    .catch(() => console.error('Could not anonymize the page. Nothing was saved.'))
