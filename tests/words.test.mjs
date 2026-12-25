import { test } from 'node:test'
import assert from 'node:assert/strict'
import { compileWord, judgeWords, matchWords, plainPattern, plainText, validWord } from '@timelinedeck/core/words'
import { defaults, demo, id, initialState, makeColumn, validState } from '@timelinedeck/core/model'
import { applyChange } from '@timelinedeck/core/workspace'

const word = (pattern, ignoreCase = false) => ({ id: id(), pattern, ignoreCase })

test('the preview and the column match the same Unicode patterns, including line breaks', () => {
  const sale = word('セール|sale[0-9]+', true)
  const emoji = word('🌸\\n桜')
  const text = '今月の Sale42 をお見逃しなく'
  const preview = compileWord(sale).matcher(text)
  assert.ok(preview.find())
  assert.equal(preview.group(0), 'Sale42')
  const matches = (words, ids) => (text) =>
    matchWords(words, ids)([text], () => assert.fail('Read the whole post'))
  const enabled = matches([sale, emoji], [sale.id, emoji.id])
  assert.ok(enabled(text))
  assert.ok(enabled('テスト🌸\n桜'))
  assert.equal(enabled('sale'), false)
  assert.equal(matches([sale, emoji], [emoji.id])(text), false)
  assert.equal(matchWords([sale], []), undefined)
  assert.equal(validWord(word('[')), false)
  assert.equal(validWord(word('   ')), false)
})

test('plain words match literally and saved patterns keep their meaning', () => {
  for (const text of ['C++', '(株)サンプル', 'a.b\\d|[x]^$*?{1}', 'プレゼント']) {
    const rule = word(plainPattern(text))
    assert.ok(validWord(rule))
    assert.equal(plainText(rule.pattern), text)
    assert.ok(compileWord(rule).test('前' + text + '後'))
  }
  assert.equal(compileWord(word(plainPattern('a.b'))).test('axb'), false)
  // Rules saved before plain words existed stay regular expressions.
  for (const pattern of ['懸賞|抽選', 'sale[0-9]+', '^PR', '\\d', '\\n', '\\bAI\\b', 'a\\'])
    assert.equal(plainText(pattern), undefined)
})

test('only words set to the whole post search beyond the text', () => {
  const body = word('太郎')
  const whole = { ...body, id: id(), scope: 'post' }
  const bodies = ['おはよう']
  const post = () => '太郎さんがリポスト\n花子\nおはよう'
  assert.equal(matchWords([body, whole], [body.id])(bodies, post), false)
  assert.ok(matchWords([body, whole], [whole.id])(bodies, post))
  // A post that matches by its text also matches in the wider scope.
  assert.ok(matchWords([{ ...whole, pattern: '^おはよう$' }], [whole.id])(bodies, post))
  assert.ok(validWord(whole))
  assert.equal(validWord({ ...body, scope: 'author' }), false)
})

test('an allowed word wins over blocked words only when it has priority', () => {
  const block = word('セール')
  const allow = word('運転再開')
  const judge = (allowed, text, ids = [block.id, allow.id]) =>
    judgeWords({ blockedWords: [block], allowedWords: [allowed] }, ids)?.([text], () => text)
  const first = { ...allow, priority: true }
  assert.equal(judge(allow, 'セール 運転再開'), 'hide')
  assert.equal(judge(first, 'セール 運転再開'), 'show')
  assert.equal(judge(first, 'セール'), 'hide')
  assert.equal(judge(first, '運転再開'), 'show')
  assert.equal(judge(first, 'おはよう'), undefined)
  // Tiles that did not select the allowed word are unaffected.
  assert.equal(judge(first, 'セール 運転再開', [block.id]), 'hide')
  assert.equal(judge(first, 'セール', []), undefined)
  assert.ok(validWord(first))
  assert.equal(validWord({ ...allow, priority: 'yes' }), false)
})

test('edits preserve per-column selections, including disabled columns and unopened decks', () => {
  let state = initialState()
  const [deck] = state.decks
  state.decks.push({ ...deck, id: id(), columns: [makeColumn(demo, 'home', defaults)] })
  const apply = (action) => {
    state = applyChange(state, deck.id, action)
    assert.ok(validState(state))
  }
  const a = word('一つ目'),
    b = word('二つ目')
  for (const w of [a, b]) apply({ type: 'save-word', list: 'blockedWords', word: w })
  const home = deck.columns[0]
  apply({ type: 'edit-column', id: home.id, patch: { wordIds: [a.id], homeTab: 'following' } })
  apply({ type: 'apply-word', id: b.id, enabled: true })
  const columns = () => state.decks.flatMap((d) => d.columns)
  assert.deepEqual(columns()[0].wordIds, [a.id, b.id])
  assert.ok(
    columns()
      .slice(1)
      .every((c) => c.wordIds.join() === b.id),
  )
  const copy = { ...columns()[0], id: id() }
  apply({ type: 'add-column', column: copy, below: home.id })
  apply({ type: 'save-word', list: 'blockedWords', word: { ...a, pattern: '変更後' } })
  assert.equal(columns()[1].homeTab, 'following')
  assert.ok(matchWords(state.prefs.blockedWords, columns()[1].wordIds)(['変更後'], String))
  apply({ type: 'apply-word', id: b.id, enabled: false })
  assert.deepEqual(columns()[0].wordIds, [a.id])
  assert.ok(
    columns()
      .slice(2)
      .every((c) => !c.wordIds.length),
  )
  apply({ type: 'remove-word', id: a.id })
  assert.ok(columns().every((c) => !c.wordIds.length))
  assert.equal(
    validState(applyChange(state, deck.id, { type: 'edit-column', id: home.id, patch: { wordIds: [a.id] } })),
    false,
  )
  assert.equal(
    validState(applyChange(state, deck.id, { type: 'edit-column', id: home.id, patch: { homeTab: 'other' } })),
    false,
  )
  assert.equal(
    validState(applyChange(state, deck.id, { type: 'save-word', list: 'blockedWords', word: word('[') })),
    false,
  )
})
