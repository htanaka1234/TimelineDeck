import assert from 'node:assert/strict'
import { createHash, generateKeyPairSync, sign } from 'node:crypto'
import test from 'node:test'
import { chromeStoreId } from '@timelinedeck/core/model'
import { verifyStoreCrx } from '@timelinedeck/platform/chrome-store'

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
