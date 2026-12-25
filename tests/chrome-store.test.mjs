import assert from 'node:assert/strict'
import { createHash, generateKeyPairSync, sign } from 'node:crypto'
import test from 'node:test'
import { chromeStoreId } from '@timelinedeck/core/model'
import { permissionChanges, verifyStoreCrx } from '@timelinedeck/platform/chrome-store'

test('feedback survives reordered grants but not changes to permission types or site access', () => {
  const script = { matches: ['https://example.org/*'], exclude_matches: ['https://example.org/private/*'] }
  const installed = {
    permissions: ['storage', 'declarativeNetRequest'],
    optional_permissions: ['tabs'],
    host_permissions: ['https://example.org/*'],
    optional_host_permissions: ['https://example.net/*'],
    content_scripts: [script],
  }
  assert.equal(
    permissionChanges(
      installed,
      { ...installed, version: '2', permissions: ['declarativeNetRequest', 'storage', 'storage'] },
      false,
    ),
    '',
  )
  for (const change of [
    { permissions: [...installed.permissions, 'tabs'], optional_permissions: [] },
    { optional_permissions: [] },
    { host_permissions: ['<all_urls>'] },
    { optional_host_permissions: [] },
    { content_scripts: [{ ...script, exclude_matches: [] }] },
    { content_scripts: [{ ...script, all_frames: true }] },
    { content_scripts: [{ ...script, world: 'MAIN' }] },
    { externally_connectable: { matches: ['https://example.com/*'] } },
    { externally_connectable: { ids: ['*'], matches: ['https://example.com/*'] } },
  ])
    assert.notEqual(permissionChanges(installed, { ...installed, ...change }, false), '')
})

test('update dialog separates added and removed grants and omits unchanged ones', () => {
  const old = {
    permissions: ['storage'],
    optional_permissions: ['tabs'],
    host_permissions: ['https://example.org/*'],
  }
  const next = { permissions: ['tabs', 'storage'], host_permissions: ['<all_urls>'] }
  assert.equal(
    permissionChanges(old, next, false),
    [
      '追加される権限',
      '• 必須権限　tabs',
      '• サイトへのアクセス（必須）　すべてのサイト (<all_urls>)',
      '',
      '削除される権限',
      '• 任意権限　tabs',
      '• サイトへのアクセス（必須）　https://example.org/*',
    ].join('\n'),
  )
  assert.equal(
    permissionChanges({}, { permissions: ['storage'] }, true),
    'Added permissions\n• Required permission　storage',
  )
  assert.equal(permissionChanges({ permissions: ['storage'] }, {}, false), '削除される権限\n• 必須権限　storage')
  const script = (matches) => ({ content_scripts: [{ matches }] })
  assert.equal(
    permissionChanges(script(['https://a.test/*']), script(['https://a.test/*', 'https://b.test/*']), false),
    '追加される権限\n• スクリプト実行先　https://b.test/*',
  )
})

test('only Chrome Web Store detail URLs identify an extension', () => {
  const id = 'ddkjiahejlhfcafbddmgiahcphecmpfh'
  const store = 'https://chromewebstore.google.com'
  assert.equal(chromeStoreId(store + '/detail/ublock-origin-lite/' + id + '?hl=ja'), id)
  assert.equal(chromeStoreId(store + '/detail/' + id + '/'), id)
  assert.equal(chromeStoreId('https://chrome.google.com/webstore/detail/example/' + id), id)
  for (const url of [
    store + '.example.org/detail/' + id,
    store + '/category/' + id,
    store + '/detail/' + id + '/reviews',
    store + '/detail/' + id.slice(1),
    store + '/detail/' + 'q'.repeat(32),
    'http://chromewebstore.google.com/detail/' + id,
    'https://example.org@chromewebstore.google.com/detail/' + id,
  ])
    assert.equal(chromeStoreId(url), undefined, url)
})

test('a developer-signed CRX3 alone cannot be installed as a store release', () => {
  const { privateKey, publicKey } = generateKeyPairSync('ec', { namedCurve: 'prime256v1' })
  const key = publicKey.export({ type: 'spki', format: 'der' })
  const hash = createHash('sha256').update(key).digest().subarray(0, 16)
  const id = Array.from(hash, (byte) => String.fromCharCode(97 + (byte >> 4), 97 + (byte & 15))).join('')
  const signed = Buffer.concat([Buffer.from([10, 16]), hash])
  const archive = Buffer.from('PK')
  const signature = sign(
    'sha256',
    Buffer.concat([Buffer.from('CRX3 SignedData\0'), Buffer.from([signed.length, 0, 0, 0]), signed, archive]),
    privateKey,
  )
  const proof = Buffer.concat([Buffer.from([10, key.length]), key, Buffer.from([18, signature.length]), signature])
  const header = Buffer.concat([
    Buffer.from([26, (proof.length & 127) | 128, 1]),
    proof,
    Buffer.from([130, 241, 4, signed.length]),
    signed,
  ])
  const data = Buffer.concat([
    Buffer.from('Cr24'),
    Buffer.from([3, 0, 0, 0, header.length, 0, 0, 0]),
    header,
    archive,
  ])
  assert.throws(() => verifyStoreCrx(data, id), /Missing Chrome Web Store/)
  assert.throws(() => verifyStoreCrx(data, 'a'.repeat(32)), /ID mismatch/)
  data[data.length - 1] ^= 1
  assert.throws(() => verifyStoreCrx(data, id), /Invalid CRX3 signature/)
})
