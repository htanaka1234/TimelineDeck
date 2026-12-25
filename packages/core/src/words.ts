import { RE2JS } from 're2js'

// `scope: 'post'` also searches names, repost labels and link cards.
export type WordRule = { id: string; pattern: string; ignoreCase: boolean; scope?: 'post' }

// Plain words are stored as escaped patterns, so rules from older versions and
// new ones share one format and one matcher.
const special = /[\\^$.*+?()[\]{}|]/g
export function plainPattern(text: string) {
  return text.replace(special, '\\$&')
}
// The text a pattern stands for, or undefined when it needs regular expressions.
export function plainText(pattern: string) {
  const text = pattern.replace(/\\([\\^$.*+?()[\]{}|])/g, '$1')
  return plainPattern(text) === pattern ? text : undefined
}

export type WordList = 'blockedWords' | 'allowedWords'

// Keep the preview and post matching on the same engine. Compile once per
// immutable rule, never in the mutation observer's per-post loop.
const compiled = new WeakMap<WordRule, RE2JS>()
export function compileWord(word: WordRule) {
  const previous = compiled.get(word)
  if (previous) return previous
  const pattern = RE2JS.compile(word.pattern, word.ignoreCase ? RE2JS.CASE_INSENSITIVE : 0)
  compiled.set(word, pattern)
  return pattern
}

export function validWord(word: WordRule) {
  if (
    !word ||
    typeof word.pattern !== 'string' ||
    !word.pattern.trim() ||
    typeof word.ignoreCase !== 'boolean' ||
    (word.scope !== undefined && word.scope !== 'post')
  )
    return false
  try {
    compileWord(word)
    return true
  } catch {
    return false
  }
}

export function matchWords(words?: WordRule[], ids?: string[]) {
  if (!words?.length || !ids?.length) return
  const enabled = new Set(ids)
  const rules = words
    .filter((w) => enabled.has(w.id))
    .map((w) => ({ pattern: compileWord(w), whole: w.scope === 'post' }))
  // Bodies are matched one by one. The whole text is only built when a rule needs it.
  return (bodies: string[], whole: () => string) =>
    rules.some(
      (rule) => bodies.some((text) => rule.pattern.test(text)) || (rule.whole && rule.pattern.test(whole())),
    )
}

export type WordMatcher = NonNullable<ReturnType<typeof matchWords>>
