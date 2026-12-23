param(
    [Parameter(Mandatory)][string]$Setup,
    [Parameter(Mandatory)][string]$Bundle
)
$ErrorActionPreference = 'Stop'
$registry = 'HKCU:\Software\Microsoft\Windows\CurrentVersion\Uninstall\htanaka1234.TimelineDeck.Air_is1'
$link = Join-Path ([Environment]::GetFolderPath('Programs')) 'TimelineDeck Air.lnk'
$desktop = Join-Path ([Environment]::GetFolderPath('DesktopDirectory')) 'TimelineDeck Air.lnk'
foreach ($item in $registry, $link, $desktop) {
    if (Test-Path -LiteralPath $item) { throw "Existing Air installation or shortcut: $item" }
}
$bundlePath = (Resolve-Path -LiteralPath $Bundle).Path
$info = Get-Content -Raw -LiteralPath "$bundlePath/air-product.json" | ConvertFrom-Json
if ($info.product -ne 'TimelineDeck.Air' -or $info.arch -ne 'x64' -or
    (Get-Item -LiteralPath $Setup).VersionInfo.ProductVersion.Trim() -ne $info.version) { throw 'Unexpected package' }
$target = Join-Path ([IO.Directory]::CreateTempSubdirectory('Air-install-').FullName) 'TimelineDeck Air'
$uninstall = Join-Path $target 'unins000.exe'
$exe = Join-Path $target 'Air.exe'
function Invoke-AirSetup([string]$File, [string]$Options) {
    $silent = '/VERYSILENT /SUPPRESSMSGBOXES /NORESTART /NOCLOSEAPPLICATIONS /NORESTARTAPPLICATIONS'
    $process = Start-Process -FilePath $File -ArgumentList "$silent $Options" -WindowStyle Hidden -Wait -PassThru
    if ($process.ExitCode) { throw "Setup failed: $($process.ExitCode)" }
}
try {
    foreach ($pass in 'Install','Upgrade') {
        Invoke-AirSetup $Setup ('/DIR="' + $target + '" /TASKS="!desktopicon"')
        $entry = Get-ItemProperty -LiteralPath $registry
        if ($entry.DisplayVersion -ne $info.version -or $entry.InstallLocation.TrimEnd('\') -ne $target) { throw 'Wrong registration' }
        if (!(Test-Path $link) -or (Test-Path $desktop) -or
            (New-Object -ComObject WScript.Shell).CreateShortcut($link).TargetPath -ne $exe) { throw 'Wrong shortcuts' }
        foreach ($file in Get-ChildItem -LiteralPath $bundlePath -Recurse -File) {
            $installed = Join-Path $target ([IO.Path]::GetRelativePath($bundlePath, $file.FullName))
            if ((Get-FileHash -LiteralPath $installed).Hash -ne (Get-FileHash -LiteralPath $file.FullName).Hash) {
                throw "Installed file differs: $installed"
            }
        }
        Write-Output "$pass passed"
    }
    node "$PSScriptRoot/storage.mjs" $exe
    if ($LASTEXITCODE) { throw 'Storage test failed' }
} finally {
    if ((Test-Path -LiteralPath $uninstall) -and !(Get-Item -LiteralPath $target).LinkType) {
        Invoke-AirSetup $uninstall ''
        foreach ($item in $registry, $link, $exe, $uninstall) {
            if (Test-Path -LiteralPath $item) { throw "Removal incomplete: $item" }
        }
        Write-Output 'Uninstall passed'
    }
}
