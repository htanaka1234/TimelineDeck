#requires -Version 7.3
$ErrorActionPreference = 'Stop'
$PSNativeCommandUseErrorActionPreference = $true
$env:GIT_TERMINAL_PROMPT = '0'
$env:GCM_INTERACTIVE = 'never'

Push-Location "$PSScriptRoot/.."
try {
    if (!(Test-Path .git -PathType Leaf) -or (git rev-parse --abbrev-ref HEAD) -ne 'HEAD') {
        throw 'Run only in a detached monitoring worktree.'
    }
    if (git status --porcelain) { throw 'The monitoring worktree has local changes.' }
    $origin = git remote get-url origin
    if ($origin -notmatch '^(https://github\.com/|git@github\.com:)htanaka1234/TimelineDeck(\.git)?$') {
        throw 'Unexpected monitoring repository.'
    }
    git fetch --no-tags origin refs/heads/main:refs/remotes/origin/main
    $revision = git rev-parse --verify refs/remotes/origin/main
    if ((git rev-parse HEAD) -ne $revision) {
        git merge-base --is-ancestor HEAD $revision
        git switch --detach $revision
    }
    $stamp = 'out/air-check/watch-revision'
    if ((Test-Path $stamp) -and (Get-Content $stamp -Raw).Trim() -eq $revision -and
        (Test-Path dist/main.cjs) -and (Test-Path out/air-check/test/Air.exe) -and
        (Test-Path node_modules/electron/dist/electron.exe)) { return }

    $sdk = Join-Path (Split-Path (git rev-parse --path-format=absolute --git-common-dir)) '.test-sdk'
    if (Test-Path "$sdk/dotnet.exe") {
        $env:PATH = "$sdk;$env:PATH"
        $env:DOTNET_ROOT = $sdk
        $env:NUGET_PACKAGES = "$sdk/nuget"
    }
    npm.cmd ci --prefer-offline --no-audit --no-fund
    node -e "require('electron')"
    npm.cmd run build
    node apps/lite/build.mjs
    dotnet build apps/lite/Lite.csproj -c Debug '-p:WindowsAppSDKSelfContained=true' -o out/air-check/test
    if ((git rev-parse HEAD) -ne $revision -or (git status --porcelain)) { throw 'Checkout changed during build.' }
    Set-Content -LiteralPath $stamp -Value $revision
} finally { Pop-Location }
