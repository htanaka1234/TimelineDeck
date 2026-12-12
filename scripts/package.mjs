import { packager } from '@electron/packager'
import { readFile, writeFile } from 'node:fs/promises'
const { name, version, description, productName, devDependencies, repository, updateFeed, wingetId } = JSON.parse(
  await readFile('package.json'),
)
await writeFile(
  'dist/package.json',
  JSON.stringify({ name, version, description, productName, repository, updateFeed, wingetId, main: 'main.cjs' }),
)
const dirs = await packager({
  dir: 'dist',
  out: 'out',
  name: 'MyTweetDeck',
  icon: 'dist/app.ico',
  platform: 'win32',
  arch: process.argv[2] || process.arch,
  asar: true,
  prune: false,
  electronVersion: devDependencies.electron,
  overwrite: true,
  win32metadata: { CompanyName: 'htanaka1234', ProductName: productName, FileDescription: description },
})
console.log(dirs.join('\n'))
