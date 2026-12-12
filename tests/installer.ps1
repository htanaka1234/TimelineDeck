$ErrorActionPreference = 'Stop'
$root = (Resolve-Path -LiteralPath (Join-Path $PSScriptRoot '..')).Path
$version = (Get-Content -Raw -LiteralPath (Join-Path $root 'package.json') | ConvertFrom-Json).version
$setup = Join-Path $root "out\MyTweetDeck-Setup-$version-x64.exe"
$registry = 'HKCU:\Software\Microsoft\Windows\CurrentVersion\Uninstall\{705AEC2A-2553-42B3-90BC-E4A5933A7FB1}_is1'
$shortcut = Join-Path ([Environment]::GetFolderPath('Programs')) 'My TweetDeck.lnk'
$desktop = Join-Path ([Environment]::GetFolderPath('DesktopDirectory')) 'My TweetDeck.lnk'
foreach ($item in @($registry, $shortcut, $desktop)) {
    if (Test-Path -LiteralPath $item) { throw "An existing registration or shortcut would be affected: $item" }
}
if (Get-Process -Name MyTweetDeck -ErrorAction SilentlyContinue) { throw 'Close My TweetDeck before this test.' }
$expected = (Get-Content -Raw -LiteralPath "$setup.sha256").Split(' ')[0]
if ((Get-FileHash -LiteralPath $setup).Hash -ne $expected) { throw 'Setup checksum mismatch' }
# Inno Setup pads its version resource strings with spaces.
if ((Get-Item -LiteralPath $setup).VersionInfo.ProductVersion.Trim() -ne $version) { throw 'Setup version mismatch' }
$appVersion = (Get-Item -LiteralPath (Join-Path $root 'out\MyTweetDeck-win32-x64\MyTweetDeck.exe')).VersionInfo.FileVersionRaw
if ((Get-Item -LiteralPath $setup).VersionInfo.FileVersionRaw -ne $appVersion) { throw 'Windows versions differ' }
$dir = Join-Path $root ('.test-install-' + [guid]::NewGuid().ToString('N'))
New-Item -Path $dir -ItemType Directory | Out-Null
$target = Join-Path $dir 'My TweetDeck'
$uninstaller = Join-Path $target 'unins000.exe'
$silent = '/VERYSILENT /SUPPRESSMSGBOXES /NORESTART /NOCLOSEAPPLICATIONS /NORESTARTAPPLICATIONS'
function Invoke-SetupTestProcess([string]$Program, [string]$Options) {
    $process = Start-Process -FilePath $Program -ArgumentList $Options -WindowStyle Hidden -Wait -PassThru
    if ($process.ExitCode -ne 0) { throw "Setup exited with code $($process.ExitCode)" }
}
Write-Output "Temporary installation: $target"
try {
    foreach ($pass in @('install', 'reinstall')) {
        Invoke-SetupTestProcess $setup ($silent + ' /DIR="' + $target + '" /TASKS="!desktopicon" /LOG="' + $dir + '\' + $pass + '.log"')
        $entry = Get-ItemProperty -LiteralPath $registry
        if ($entry.DisplayVersion -ne $version -or $entry.InstallLocation.TrimEnd('\') -ne $target) { throw 'Unexpected installation registration' }
        if (-not (Test-Path -LiteralPath $shortcut) -or (Test-Path -LiteralPath $desktop)) { throw 'Unexpected shortcuts' }
        $asar = Get-FileHash -LiteralPath (Join-Path $target 'resources\app.asar')
        if ($asar.Hash -ne (Get-FileHash -LiteralPath (Join-Path $root 'out\MyTweetDeck-win32-x64\resources\app.asar')).Hash) {
            throw 'Installed app does not match the package'
        }
        Write-Output "$pass passed"
    }
    & node (Join-Path $PSScriptRoot 'storage.mjs') (Join-Path $target 'MyTweetDeck.exe')
    if ($LASTEXITCODE -ne 0) { throw 'Storage and restore failed' }
} finally {
    if (Test-Path -LiteralPath $uninstaller) {
        $resolved = (Resolve-Path -LiteralPath $uninstaller).Path
        if ($resolved -ne $uninstaller -or (Get-Item -LiteralPath $target).LinkType) { throw 'Unexpected uninstaller path' }
        Invoke-SetupTestProcess $resolved $silent
        foreach ($item in @($registry, $shortcut, $uninstaller, (Join-Path $target 'MyTweetDeck.exe'))) {
            if (Test-Path -LiteralPath $item) { throw "Removal incomplete: $item" }
        }
        Write-Output 'Uninstall and shortcut cleanup passed'
    }
}
