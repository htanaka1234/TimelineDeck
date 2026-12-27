param(
    [ValidateSet('x64', 'arm64', IgnoreCase = $false)][string]$Architecture = (node -p process.arch),
    [switch]$Package
)
$ErrorActionPreference = 'Stop'
$root = Split-Path -Parent $PSScriptRoot
if ($Package) {
    npm.cmd run package -- $Architecture
    if ($LASTEXITCODE -ne 0) { throw "Packaging failed for $Architecture." }
}
$manifest = Get-Content -Raw -LiteralPath (Join-Path $root 'package.json') | ConvertFrom-Json
if ($manifest.version -notmatch '^\d+\.\d+\.\d+(?:-(?:alpha|beta)\.[1-9]\d*(?:\.\d(?:\.?\d)?)?)?$') { throw 'Expected a stable, alpha or beta version.' }
$bundle = Join-Path $root "out\TimelineDeck-win32-$Architecture"
if (-not (Test-Path -LiteralPath "$bundle\resources\app.asar")) { throw 'Package the app first.' }
$windowsVersion = (Get-Item -LiteralPath "$bundle\TimelineDeck.exe").VersionInfo.FileVersionRaw.ToString()

# Keep the compiler in the project. Its portable mode creates no Start menu or uninstall entry.
$cache = Join-Path $root 'node_modules\.cache\inno-7.1.1'
$compiler = Join-Path $cache 'ISCC.exe'
if (-not (Test-Path -LiteralPath $compiler)) {
    New-Item -ItemType Directory -Force -Path $cache | Out-Null
    $setup = Join-Path $cache 'innosetup-7.1.1-x64.exe'
    $url = 'https://github.com/jrsoftware/issrc/releases/download/is-7_1_1/innosetup-7.1.1-x64.exe'
    $expected = '8a5a6711c3766a6e5fb74f280ba0e3551e719ce94538d901fdbd1f8f9920b3f0'
    Invoke-WebRequest -Uri $url -OutFile $setup
    if ((Get-FileHash -LiteralPath $setup -Algorithm SHA256).Hash -ne $expected) { throw 'Unexpected Inno Setup checksum.' }
    $signature = Get-AuthenticodeSignature -LiteralPath $setup
    if ($signature.Status -ne 'Valid' -or $signature.SignerCertificate.Subject -notmatch 'Pyrsys B\.V\.') {
        throw "Cannot verify Inno Setup publisher: $($signature.Status)"
    }
    $arguments = '/PORTABLE=1 /CURRENTUSER /VERYSILENT /NOICONS /NORESTART /SUPPRESSMSGBOXES /DIR="' + $cache + '"'
    $process = Start-Process -FilePath $setup -ArgumentList $arguments -PassThru -Wait -WindowStyle Hidden
    if ($process.ExitCode -ne 0) { throw "Inno Setup compiler installation failed ($($process.ExitCode))" }
}
& $compiler '/Qp' "/DVersion=$($manifest.version)" "/DWindowsVersion=$windowsVersion" "/DArch=$Architecture" (Join-Path $PSScriptRoot 'installer.iss')
if ($LASTEXITCODE -ne 0) { throw 'Installer compilation failed.' }
$file = Join-Path $root "out\TimelineDeck-Setup-$($manifest.version)-$Architecture.exe"
$hash = (Get-FileHash -LiteralPath $file -Algorithm SHA256).Hash.ToLowerInvariant()
Set-Content -LiteralPath "$file.sha256" -Value "$hash  $(Split-Path -Leaf $file)" -Encoding ascii
Write-Output "$file  SHA256 $hash"
