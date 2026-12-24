let cached: { css: string; sheet: CSSStyleSheet } | undefined

export function releaseCoverStyles() {
  cached = undefined
}

function coverStyles() {
  // Read the live rules even on a cache hit: insertRule doesn't update textContent.
  const css = [...document.styleSheets]
    .filter((sheet) => !sheet.disabled && (!sheet.media.length || matchMedia(sheet.media.mediaText).matches))
    .flatMap((sheet) => [...sheet.cssRules].map((rule) => rule.cssText))
    .join('\n')
  if (cached?.css === css) return cached.sheet
  const sheet = new CSSStyleSheet()
  sheet.replaceSync(css)
  cached = { css, sheet }
  return sheet
}

function show(host: HTMLElement) {
  host.dataset.deckCover = ''
  const background = getComputedStyle(document.documentElement).backgroundColor
  host.style.cssText = `position:fixed;inset:0;overflow:hidden;z-index:2147483646;
      background:${background === 'rgba(0, 0, 0, 0)' ? '#10151c' : background}`
  document.documentElement.append(host)
}

// A capture of the page from the host, for pages that cannot be copied. A canvas
// needs no image request, which X's content security policy could refuse.
export async function decodeCover(jpeg: string) {
  const bytes = Uint8Array.from(atob(jpeg), (c) => c.charCodeAt(0))
  const bitmap = await createImageBitmap(new Blob([bytes], { type: 'image/jpeg' }))
  const canvas = document.createElement('canvas')
  canvas.width = bitmap.width
  canvas.height = bitmap.height
  canvas.getContext('2d')!.drawImage(bitmap, 0, 0)
  bitmap.close()
  canvas.style.cssText = 'display:block;width:100%;height:100%'
  return () => {
    const host = document.createElement('div')
    host.attachShadow({ mode: 'closed' }).append(canvas)
    show(host)
    return host
  }
}

export function timelineCover(): HTMLElement | undefined {
  const host = document.createElement('div')
  try {
    const visible = (el: Element) => {
      const rect = el.getBoundingClientRect()
      return rect.width && rect.height && rect.bottom > 0 && rect.top < innerHeight
    }
    const posts = [...document.querySelectorAll('article')]
    const index = posts.findIndex(visible)
    if (index < 0 || [...document.querySelectorAll('video,canvas,iframe,object,embed')].some(visible)) return

    const styles = coverStyles()

    const body = document.implementation.createHTMLDocument().importNode(document.body, true)
    const strips = '[data-deck-shrink^="strip"]'
    const originals = document.body.querySelectorAll(strips)
    const copies = body.querySelectorAll(strips)
    for (const el of body.querySelectorAll('script,style,link,iframe,object,embed,video,audio,source,meta,base'))
      el.remove()
    const images = document.body.querySelectorAll('img')
    for (const [i, image] of body.querySelectorAll('img').entries()) {
      const source = images[i]
      if (!source.complete && visible(source)) return
      image.removeAttribute('srcset')
      if (source.complete && source.naturalWidth) image.src = source.currentSrc
      else image.removeAttribute('src')
    }
    for (const el of [body, ...body.querySelectorAll('*')]) {
      if (el.localName.includes('-') || el.hasAttribute('is')) return
      for (const name of el.getAttributeNames())
        if (name.startsWith('on') || name === 'autofocus') el.removeAttribute(name)
    }
    body.inert = true
    const shadow = host.attachShadow({ mode: 'closed' })
    shadow.adoptedStyleSheets = [styles]
    shadow.append(body)
    show(host)
    originals.forEach((strip, i) => {
      if (strip.scrollLeft) copies[i].scrollTo({ left: strip.scrollLeft, behavior: 'instant' })
    })
    host.scrollTo({ left: scrollX, top: scrollY, behavior: 'instant' })
    const original = posts[index].getBoundingClientRect()
    const copy = body.querySelectorAll('article')[index]?.getBoundingClientRect()
    if (
      copy &&
      copy.top === original.top &&
      copy.left === original.left &&
      copy.width === original.width &&
      copy.height === original.height
    )
      return host
  } catch {
    // Cross-origin stylesheets can deny access to cssRules.
  }
  host.remove()
}
