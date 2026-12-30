// Writes WinGet manifests for a published release (the newest one by default):
//   node scripts/winget.mjs [tag]
// Copy out/winget/manifests into a fork of microsoft/winget-pkgs to submit them.
import { mkdir, rm, writeFile } from 'node:fs/promises'

const repo = 'https://github.com/htanaka1234/TimelineDeck'
const api = 'https://api.github.com/repos/htanaka1234/TimelineDeck/releases'
const id = 'htanaka1234.TimelineDeck'
const schema = '1.28.0'

const tag = process.argv[2]
const token = process.env.GH_TOKEN
const response = await fetch(tag ? `${api}/tags/${encodeURIComponent(tag)}` : `${api}?per_page=10`, {
  headers: token ? { authorization: `Bearer ${token}` } : {},
})
if (!response.ok) throw new Error(`GitHub answered ${response.status}`)
const found = await response.json()
const release = tag ? found : found.find((item) => !item.draft)
const version = /^v(\d+\.\d+\.\d+(?:-(?:alpha|beta|rc)(?:\.\d+)+)?)$/.exec(release?.tag_name)?.[1]
if (!version) throw new Error(`Unexpected release tag: ${release?.tag_name}`)

// Prereleases say so in both descriptions.
const channel = /-([a-z]+)/.exec(version)?.[1]
const note = channel
  ? { en: `This is a prerelease (${channel}) version. `, ja: `現在は開発中のテスト版（${channel}）です。` }
  : { en: '', ja: '' }

const installers = ['x64', 'arm64'].map((arch) => {
  const name = `TimelineDeck-Setup-${version}-${arch}.exe`
  const asset = release.assets.find((item) => item.name === name)
  const hash = /^sha256:([0-9a-f]{64})$/.exec(asset?.digest)?.[1]
  if (!hash) throw new Error(`No SHA-256 for ${name}`)
  return `- Architecture: ${arch}
  InstallerUrl: ${asset.browser_download_url}
  InstallerSha256: ${hash.toUpperCase()}`
})

const file = (
  type,
  body,
) => `# yaml-language-server: $schema=https://aka.ms/winget-manifest.${type}.${schema}.schema.json

PackageIdentifier: ${id}
PackageVersion: ${version}
${body}
ManifestType: ${type}
ManifestVersion: ${schema}
`

const files = {
  [`${id}.yaml`]: file('version', 'DefaultLocale: en-US'),
  [`${id}.installer.yaml`]: file(
    'installer',
    `Platform:
- Windows.Desktop
MinimumOSVersion: 10.0.0.0
InstallerType: inno
Scope: user
UpgradeBehavior: install
ProductCode: '{705AEC2A-2553-42B3-90BC-E4A5933A7FB1}_is1'
ReleaseDate: ${release.published_at.slice(0, 10)}
Installers:
${installers.join('\n')}`,
  ),
  [`${id}.locale.en-US.yaml`]: file(
    'defaultLocale',
    `PackageLocale: en-US
Publisher: htanaka1234
PublisherUrl: https://github.com/htanaka1234
PublisherSupportUrl: ${repo}/issues
PackageName: TimelineDeck
PackageUrl: ${repo}
License: MIT
LicenseUrl: ${repo}/blob/${release.tag_name}/LICENSE
ShortDescription: An unofficial tiling browser for reading X (formerly Twitter) in columns and decks.
Description: |-
  TimelineDeck shows the official X website as stackable tiles. Arrange decks across windows, mix accounts in one deck, and filter posts by words, regular expressions, region and language. Refresh intervals adapt to the rate limits of X.
  ${note.en}X Corp. does not provide or endorse this app.
Moniker: timelinedeck
Tags:
- columns
- deck
- social-media
- timeline
- twitter
- x
ReleaseNotesUrl: ${release.html_url}
InstallationNotes: TimelineDeck checks for updates itself. Before running winget upgrade, quit the app with Ctrl+Q. Closing its windows leaves it in the system tray.`,
  ),
  [`${id}.locale.ja-JP.yaml`]: file(
    'locale',
    `PackageLocale: ja-JP
Publisher: htanaka1234
PackageName: TimelineDeck
License: MIT
ShortDescription: X（旧Twitter）のタイムラインをタイル状に並べて読む、非公式のブラウザです。
Description: |-
  TimelineDeck は、X 公式 Web サイトをタイルとして縦横に並べます。複数のデッキとウィンドウ、複数アカウントの併用、ワード・正規表現・国や地域・言語による絞り込みに対応し、X のレート制限に合わせて更新間隔を調整します。
  ${note.ja}本アプリは X Corp. が提供・公認する製品ではありません。
InstallationNotes: 更新はアプリが自動で確認します。winget upgrade を使うときは、先に Ctrl+Q で終了してください。ウィンドウを閉じただけでは、タスクトレイに残ります。`,
  ),
}

const folder = `out/winget/manifests/h/htanaka1234/TimelineDeck/${version}`
await rm('out/winget', { recursive: true, force: true })
await mkdir(folder, { recursive: true })
for (const [name, text] of Object.entries(files)) await writeFile(`${folder}/${name}`, text)
console.log(folder)
