# Installs the newest TimelineDeck release for the current user, then opens it.
#   irm https://raw.githubusercontent.com/htanaka1234/TimelineDeck/main/install.ps1 | iex
# The script block keeps variables and preferences out of the caller's session.
& {
    $ErrorActionPreference = 'Stop'
    # Windows PowerShell 5.1 downloads large files many times slower with its progress bar.
    $ProgressPreference = 'SilentlyContinue'
    [Net.ServicePointManager]::SecurityProtocol = [Net.ServicePointManager]::SecurityProtocol -bor [Net.SecurityProtocolType]::Tls12

    # Ask Windows for the CPU. An emulated shell reports its own architecture.
    $arch = switch (@(Get-CimInstance Win32_Processor)[0].Architecture) {
        9 { 'x64' }
        12 { 'arm64' }
        default { throw 'TimelineDeck requires 64-bit Windows on x64 or ARM64.' }
    }
    if (Get-Process -Name TimelineDeck -ErrorAction SilentlyContinue) {
        throw 'TimelineDeck is running. Press Ctrl+Q in the app to quit it, then run this command again.'
    }

    # Every build is a prerelease, so /releases/latest finds nothing.
    # Assign first: Windows PowerShell passes a JSON array down the pipeline as one object.
    $releases = Invoke-RestMethod -UseBasicParsing 'https://api.github.com/repos/htanaka1234/TimelineDeck/releases?per_page=10'
    $asset = $releases | ForEach-Object { $_.assets } |
        Where-Object { $_.name -match "^TimelineDeck-Setup-.+-$arch\.exe$" } | Select-Object -First 1
    if (-not $asset) { throw "No TimelineDeck installer found for $arch." }

    $dir = Join-Path ([IO.Path]::GetTempPath()) ('TimelineDeck-' + [guid]::NewGuid().ToString('N'))
    New-Item -ItemType Directory -Path $dir | Out-Null
    try {
        $setup = Join-Path $dir $asset.name
        Write-Host "Downloading $($asset.name) ($([math]::Round($asset.size / 1MB)) MB)..."
        Invoke-WebRequest -UseBasicParsing -Uri $asset.browser_download_url -OutFile $setup
        if ('sha256:' + (Get-FileHash -LiteralPath $setup -Algorithm SHA256).Hash -ne $asset.digest) {
            throw 'The download does not match the SHA-256 published on GitHub.'
        }
        Write-Host 'Installing for the current user...'
        $process = Start-Process -FilePath $setup -ArgumentList '/VERYSILENT /SUPPRESSMSGBOXES /NORESTART' -Wait -PassThru
        if ($process.ExitCode -ne 0) { throw "Setup exited with code $($process.ExitCode)." }
    } finally {
        Remove-Item -LiteralPath $dir -Recurse -Force -ErrorAction SilentlyContinue
    }

    $entry = Get-ItemProperty -LiteralPath 'HKCU:\Software\Microsoft\Windows\CurrentVersion\Uninstall\{705AEC2A-2553-42B3-90BC-E4A5933A7FB1}_is1'
    Start-Process -FilePath (Join-Path $entry.InstallLocation 'TimelineDeck.exe')
    Write-Host "TimelineDeck $($entry.DisplayVersion) is ready. To remove it, open Installed apps in Windows Settings."
}
