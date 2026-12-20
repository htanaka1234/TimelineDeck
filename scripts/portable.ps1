param([ValidateSet('x64', 'arm64', IgnoreCase = $false)][string]$Architecture = (node -p process.arch))
$ErrorActionPreference = "Stop"
$base = Join-Path $PSScriptRoot "../out"
$name = "TimelineDeck-win32-$Architecture"
$directory = Resolve-Path -LiteralPath (Join-Path $base $name)
if (-not (Test-Path -LiteralPath (Join-Path $directory "TimelineDeck.exe"))) {
    throw "Run npm run package first."
}
$target = Join-Path $base "$name.zip"
$work = Join-Path $base "$name-$([guid]::NewGuid()).tmp"
[System.IO.Compression.ZipFile]::CreateFromDirectory($directory.Path, $work, [System.IO.Compression.CompressionLevel]::Fastest, $true)
Move-Item -LiteralPath $work -Destination $target -Force
$hash = (Get-FileHash -LiteralPath $target -Algorithm SHA256).Hash.ToLowerInvariant()
Set-Content -LiteralPath "$target.sha256" -Value "$hash  $name.zip" -Encoding ascii
Write-Output "$target  SHA256 $hash"
