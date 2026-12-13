import { RE2JS } from 're2js'

export type BlockedWord = { id: string; pattern: string; ignoreCase: boolean }

// Keep the preview and post matching on the same engine. Compile once per
// immutable rule, never in the mutation observer's per-post loop.
const compiled = new WeakMap<BlockedWord, RE2JS>()
export function compileWord(word: BlockedWord) {
  const previous = compiled.get(word)
  if (previous) return previous
  const pattern = RE2JS.compile(word.pattern, word.ignoreCase ? RE2JS.CASE_INSENSITIVE : 0)
  compiled.set(word, pattern)
  return pattern
}

export function validWord(word: BlockedWord) {
  if (!word || typeof word.pattern !== 'string' || !word.pattern.trim() || typeof word.ignoreCase !== 'boolean')
    return false
  try {
    compileWord(word)
    return true
  } catch {
    return false
  }
}

export function matchWords(words?: BlockedWord[], ids?: string[]) {
  if (!words?.length || !ids?.length) return
  const enabled = new Set(ids)
  const patterns = words.filter((w) => enabled.has(w.id)).map(compileWord)
  return (text: string) => patterns.some((pattern) => pattern.test(text))
}
