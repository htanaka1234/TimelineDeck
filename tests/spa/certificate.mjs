import { createHash, generateKeyPairSync, randomBytes, sign } from 'node:crypto'

// Node cannot issue certificates. Encode the few DER structures a self-signed
// one needs so the harness does not depend on an OpenSSL executable on Windows.
function der(tag, ...parts) {
  const body = Buffer.concat(parts)
  const size = body.length
  const length = size < 128 ? [size] : size < 256 ? [0x81, size] : [0x82, size >> 8, size & 255]
  return Buffer.concat([Buffer.from([tag, ...length]), body])
}
const sequence = (...parts) => der(0x30, ...parts)
const ecdsaSha256 = sequence(der(0x06, Buffer.from('2a8648ce3d040302', 'hex')))
const time = (date) => der(0x17, Buffer.from(date.toISOString().replace(/^..|[-:T]|\.\d+/g, '')))

// The key lives only in memory. Browsers accept it solely through the hash
// passed to --ignore-certificate-errors-spki-list for this run.
export function selfSigned(name, now = Date.now()) {
  const { privateKey, publicKey } = generateKeyPairSync('ec', { namedCurve: 'P-256' })
  const spki = publicKey.export({ type: 'spki', format: 'der' })
  const issuer = sequence(
    der(0x31, sequence(der(0x06, Buffer.from('550403', 'hex')), der(0x0c, Buffer.from(name)))),
  )
  const serial = randomBytes(8)
  serial[0] = 1
  const day = 86400000
  const body = sequence(
    der(0xa0, der(0x02, Buffer.from([2]))),
    der(0x02, serial),
    ecdsaSha256,
    issuer,
    sequence(time(new Date(now - day)), time(new Date(now + 7 * day))),
    issuer,
    spki,
  )
  const signature = sign('sha256', body, privateKey)
  const certificate = sequence(body, ecdsaSha256, der(0x03, Buffer.from([0]), signature))
  return {
    key: privateKey.export({ type: 'pkcs8', format: 'pem' }),
    cert: `-----BEGIN CERTIFICATE-----\n${certificate.toString('base64').replace(/.{64}/g, '$&\n')}\n-----END CERTIFICATE-----\n`,
    spki: createHash('sha256').update(spki).digest('base64'),
  }
}
