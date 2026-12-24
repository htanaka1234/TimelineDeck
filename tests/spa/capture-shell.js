// Paste into the DevTools console of a signed-in https://x.com/home tab.
// Saves only what the web client needs to start: build scripts, feature flags
// and the shape of its state. Account data is removed and checked before saving.
;(async () => {
  const html = await (await fetch('/home', { credentials: 'include' })).text()
  const doc = new DOMParser().parseFromString(html, 'text/html')
  const script = [...doc.scripts].find((el) => el.textContent.includes('__INITIAL_STATE__='))
  if (!script) throw Error('X did not return its signed-in page. Sign in and try again.')
  const text = script.textContent
  const begin = text.indexOf('__INITIAL_STATE__=') + '__INITIAL_STATE__='.length
  const next = ';window.__META_DATA__='
  const end = text.lastIndexOf(next)
  const initial = JSON.parse(text.slice(begin, end))
  const meta = JSON.parse(text.slice(end + next.length).replace(/;\s*$/, ''))

  // Replace every value by its type. Numeric keys can be account IDs.
  const types = (value) => {
    if (Array.isArray(value)) return []
    if (value === null) return null
    if (typeof value !== 'object') return '<' + typeof value + '>'
    const entries = Object.entries(value).filter(([key]) => !/^\d+$/.test(key))
    return Object.fromEntries(entries.map(([key, item]) => [key, types(item)]))
  }
  const flags = (config = {}) =>
    Object.fromEntries(Object.entries(config).map(([key, flag]) => [key, { value: flag?.value }]))
  const state = types({ ...initial, featureSwitch: null })
  state.entities.users = { entities: {}, errors: {}, fetchStatus: {} }
  state.featureSwitch = {
    defaultConfig: flags(initial.featureSwitch.defaultConfig),
    user: { config: flags(initial.featureSwitch.user?.config) },
  }
  const { env, sha, isCanary, isTwoffice, uaParserTags } = meta

  script.textContent = '/*STATE*/'
  for (const el of doc.querySelectorAll('[nonce]')) el.removeAttribute('nonce')
  for (const el of [...doc.scripts]) if (/cdn-cgi|__CF\$cv/.test(el.textContent + el.src)) el.remove()
  const shell = JSON.stringify({
    format: 1,
    capturedAt: new Date().toISOString(),
    page: doc.documentElement.outerHTML,
    state,
    meta: { ...types(meta), env, sha, isCanary, isTwoffice, uaParserTags },
  })

  const user = initial.entities.users.entities[initial.session.user_id] ?? {}
  const decode = (value) => {
    try {
      return decodeURIComponent(value)
    } catch {
      return value
    }
  }
  const secrets = {
    'user ID': initial.session.user_id,
    'user name': user.screen_name ?? user.core?.screen_name,
    'display name': user.name ?? user.core?.name,
    'guest ID': initial.session.guestId,
    'user hash': meta.userHash,
  }
  for (const cookie of document.cookie.split('; ')) {
    const at = cookie.indexOf('=')
    secrets['cookie ' + cookie.slice(0, at)] = decode(cookie.slice(at + 1)).replace(/^"|"$/g, '')
  }
  if (!secrets['user ID'] || !secrets['user name'])
    throw Error('Could not identify the account to remove. Nothing was saved.')
  for (const [name, value] of Object.entries(secrets))
    if (value && String(value).length >= 5 && shell.includes(String(value)))
      throw Error('The result still contains the ' + name + '. Nothing was saved.')

  const link = document.createElement('a')
  link.href = URL.createObjectURL(new Blob([shell], { type: 'application/json' }))
  link.download = 'x-shell.json'
  link.click()
  console.log('Saved x-shell.json (' + Math.round(shell.length / 1024) + ' KiB)')
})().catch((error) => console.error(error.message))
