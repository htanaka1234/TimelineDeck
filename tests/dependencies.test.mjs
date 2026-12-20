import assert from 'node:assert/strict'
import { globSync, readFileSync } from 'node:fs'
import path from 'node:path'
import test from 'node:test'
import ts from 'typescript'
import { build } from 'esbuild'

test('the UI and X scripts bundle independently for browsers', async () => {
  for (const entry of ['web/ui', 'guest/guest', 'guest/about', 'guest/snooze', 'guest/observe']) {
    const { metafile } = await build({
      entryPoints: ['@timelinedeck/' + entry],
      bundle: true,
      write: false,
      metafile: true,
    })
    const forbidden = entry === 'web/ui' ? /^packages\/guest\// : /^(packages\/web|node_modules\/react(-dom)?)\//
    for (const path of Object.keys(metafile.inputs))
      assert.doesNotMatch(path, forbidden, entry + ' imports ' + path)
  }
})

const allowed = {
  'packages/core': ['re2js'],
  'packages/dom': ['@timelinedeck/core'],
  'packages/guest': ['@timelinedeck/core', '@timelinedeck/dom'],
  'packages/web': ['@timelinedeck/core', '@timelinedeck/dom', 'react', 'react-dom', 'lucide-react'],
  'packages/platform': ['@timelinedeck/core', 'node', 'koffi', 'yauzl'],
  'apps/electron': [
    '@timelinedeck/core',
    '@timelinedeck/platform',
    '@timelinedeck/web',
    '@timelinedeck/guest',
    'electron',
    'node',
  ],
}

test('root tests and workspaces use the same locked Electron and Koffi versions', () => {
  const root = JSON.parse(readFileSync('package.json', 'utf8'))
  const { packages } = JSON.parse(readFileSync('package-lock.json', 'utf8'))
  for (const [name, dir, section] of [
    ['electron', 'apps/electron', 'devDependencies'],
    ['koffi', 'packages/platform', 'dependencies'],
  ]) {
    const workspace = JSON.parse(readFileSync(dir + '/package.json', 'utf8'))
    const version = root.devDependencies[name]
    assert.ok(version, `Declare ${name} in the root devDependencies`)
    assert.equal(workspace[section][name], version, `Match ${dir}/package.json to the root ${name} version`)
    const refresh = `Run npm install --package-lock-only to refresh ${name}`
    assert.equal(packages[''].devDependencies[name], version, refresh)
    assert.equal(packages[dir][section][name], version, refresh)
    const locked = packages['node_modules/' + name]
    const local = packages[`${dir}/node_modules/${name}`] ?? locked
    assert.equal(local.version, locked.version, refresh)
  }
})

for (const [dir, dependencies] of Object.entries(allowed)) {
  test(dir + ' imports only declared dependencies and local source files', () => {
    const manifest = JSON.parse(readFileSync(dir + '/package.json', 'utf8'))
    const declared = { ...manifest.dependencies, ...manifest.devDependencies }
    const files = globSync(dir + '/src/**/*.{ts,tsx}')
    assert.ok(files.length, 'Missing sources in ' + dir)
    for (const file of files) {
      const { importedFiles } = ts.preProcessFile(readFileSync(file, 'utf8'), true, true)
      for (const { fileName } of importedFiles) {
        const message = file + ' imports ' + fileName
        if (fileName.startsWith('.')) {
          const target = path.resolve(path.dirname(file), fileName)
          assert.ok(target.startsWith(path.resolve(dir, 'src') + path.sep), message)
          continue
        }
        const dependency = fileName.startsWith('@')
          ? fileName.split('/').slice(0, 2).join('/')
          : fileName.split(/[:/]/)[0]
        assert.ok(dependencies.includes(dependency), message)
        if (dependency !== 'node') assert.ok(Object.hasOwn(declared, dependency), message)
      }
    }
  })
}
