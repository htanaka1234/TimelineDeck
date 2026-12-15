import { execFileSync } from 'node:child_process'
import { mkdirSync, statSync } from 'node:fs'
import path from 'node:path'

export function buildWindowHelper(arch) {
  if (!['x64', 'arm64'].includes(arch)) throw Error('Unsupported Windows architecture')
  const out = path.resolve('node_modules/.cache/timelinedeck', arch)
  const dll = path.join(out, 'window.dll')
  const input = path.resolve('packages/platform/src/window.c')
  if (statSync(dll, { throwIfNoEntry: false })?.mtimeMs >= statSync(input).mtimeMs) return dll
  mkdirSync(out, { recursive: true })
  const setup = path.join(process.env['ProgramFiles(x86)'], 'Microsoft Visual Studio/Installer/vswhere.exe')
  const component = arch === 'arm64' ? 'ARM64' : 'x86.x64'
  const vs = execFileSync(
    setup,
    [
      '-latest',
      '-products',
      '*',
      '-requires',
      'Microsoft.VisualStudio.Component.VC.Tools.' + component,
      '-property',
      'installationPath',
      '-utf8',
    ],
    { encoding: 'utf8' },
  ).trim()
  if (!vs) throw Error('Install the Visual Studio C++ build tools for ' + arch + ' and the Windows SDK')
  const env = path.join(vs, 'Common7/Tools/VsDevCmd.bat')
  // Only the build needs Visual Studio. Statically link the runtime for the portable ZIP.
  const build =
    'cl /nologo /O2 /MT /W4 /LD /utf-8 "%TD_INPUT%" user32.lib comctl32.lib imm32.lib /link /Brepro /out:window.dll'
  execFileSync('cmd.exe', ['/d', '/s', '/c', '"call "%TD_ENV%" -no_logo -arch=' + arch + ' && ' + build + '"'], {
    cwd: out,
    stdio: 'inherit',
    windowsVerbatimArguments: true,
    env: { ...process.env, TD_INPUT: input, TD_ENV: env },
  })
  return dll
}
