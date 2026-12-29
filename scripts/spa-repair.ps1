#requires -Version 7.3
[CmdletBinding()]
param(
    [Parameter(Mandatory)][ValidateSet('Prepare', 'Validate')][string] $Phase,
    [Parameter(Mandatory)][string] $Tree,
    [Parameter(Mandatory)][string] $Evidence,
    [Parameter(Mandatory)][string] $Base,
    [Parameter(Mandatory)][string] $Candidate,
    [Parameter(Mandatory)][string] $BaseContract,
    [Parameter(Mandatory)][string] $CandidateContract
)
$ErrorActionPreference = 'Stop'
$PSNativeCommandUseErrorActionPreference = $false
Set-StrictMode -Version Latest

function Invoke-CheckedCommand($Program) {
    & $Program @args
    if ($LASTEXITCODE -ne 0) { throw "$Program $args failed ($LASTEXITCODE)" }
}

$repo = Split-Path $PSScriptRoot
foreach ($path in $Tree, $Evidence, $Base, $Candidate, $BaseContract, $CandidateContract) {
    if (![IO.Path]::IsPathFullyQualified($path) -or !(Test-Path -LiteralPath $path)) { throw "Invalid path $path" }
}
$Tree = (Get-Item -LiteralPath $Tree).FullName
$Evidence = (Get-Item -LiteralPath $Evidence).FullName
$common = Invoke-CheckedCommand git -C $repo rev-parse --path-format=absolute --git-common-dir
if ($Tree -eq $repo -or !(Test-Path -LiteralPath "$Tree/.git" -PathType Leaf) -or
    (Invoke-CheckedCommand git -C $Tree rev-parse --path-format=absolute --git-common-dir) -ne $common -or
    [IO.Path]::GetFullPath((Invoke-CheckedCommand git -C $Tree rev-parse --show-toplevel)) -ne $Tree) {
    throw 'Expected a separate linked worktree'
}
if (!$Evidence.StartsWith("$repo\.test-spa\watch\repairs\", [StringComparison]::OrdinalIgnoreCase)) {
    throw 'Invalid repair evidence directory'
}
foreach ($root in $repo, (Split-Path $common)) {
    if (Test-Path -LiteralPath "$root/.test-sdk/dotnet.exe") {
        $env:PATH = "$root\.test-sdk;$env:PATH"
        break
    }
}
$air = 'out/air-check/test/Air.exe'
$prepare = $Phase -eq 'Prepare'
$prefix = if ($prepare) { 'before' } else { 'after' }

function Test-SpaVersion($Name, $Snapshot, $Contract, $ExpectSuccess) {
    $json = node tests/spa/verify.mjs --electron=. "--air=$air" "--snapshot=$Snapshot" "--contract=$Contract"
    $code = $LASTEXITCODE
    $json | Set-Content -LiteralPath "$Evidence/$prefix-$Name.json"
    $report = $json | ConvertFrom-Json
    $failures = @($report.results | Where-Object { $_.PSObject.Properties['error'] -and $_.error })
    if ($code -ne [int](!$ExpectSuccess) -or $report.ok -ne $ExpectSuccess -or
        ($failures.Count -eq 0) -ne $ExpectSuccess -or
        ($failures | Where-Object { $_.error -eq 'environment' }) -or
        ($report.results.app | Sort-Object -Unique) -join ',' -ne 'air,electron') {
        throw "Unexpected verification outcome for $prefix-$Name"
    }
}

function Measure-SpaStartup {
    $output = Invoke-CheckedCommand node tests/spa/run.mjs --scenario=light --rounds=3 --settle=1 --steady=2 --scroll=1 "--snapshot=$Base" --electron=. "--air=$air"
    # run.mjs prints the JSONL path last. Round zero only warms the caches.
    $log = @($output)[-1].Trim()
    Copy-Item -LiteralPath $log -Destination "$Evidence/$prefix-startup.jsonl"
    $rows = Get-Content -LiteralPath $log | ConvertFrom-Json | Where-Object { $_.type -eq 'result' -and $_.round -gt 0 }
    $summary = @{}
    foreach ($app in 'air', 'electron') {
        $runs = @($rows | Where-Object { $_.app -eq $app })
        $counts = @($runs.startup.tiles | Sort-Object -Unique)
        if (($runs.round -join ',') -ne '1,2,3' -or $counts.Count -ne 1 -or $counts[0] -le 0 -or
            ($runs | Where-Object { $_.startup.lastMs -le 0 })) { throw "Invalid startup samples for $app" }
        $summary[$app] = @{ tiles = $counts[0]; lastMs = ($runs.startup.lastMs | Sort-Object)[1] }
    }
    $summary | ConvertTo-Json | Set-Content -LiteralPath "$Evidence/$prefix-startup.json"
    if (!$prepare) {
        $before = Get-Content -LiteralPath "$Evidence/before-startup.json" -Raw | ConvertFrom-Json
        foreach ($app in 'air', 'electron') {
            if ($summary[$app].tiles -ne $before.$app.tiles -or $summary[$app].lastMs -gt 1.1 * $before.$app.lastMs) {
                throw "Startup regression or changed tile count for $app"
            }
        }
    }
}

Push-Location -LiteralPath $Tree
try {
    if ($prepare) {
        Invoke-CheckedCommand npm.cmd ci
    } else {
        Invoke-CheckedCommand npm.cmd run check
        Invoke-CheckedCommand npm.cmd test
        Invoke-CheckedCommand npm.cmd run test:ui
        Invoke-CheckedCommand dotnet test tests/lite/Lite.Tests.csproj -c Release
    }
    Invoke-CheckedCommand npm.cmd run build
    Invoke-CheckedCommand node apps/lite/build.mjs
    Invoke-CheckedCommand dotnet build apps/lite/Lite.csproj -c Debug '-p:WindowsAppSDKSelfContained=true' -o out/air-check/test
    if (!$prepare) {
        Invoke-CheckedCommand node tests/lite/accounts.mjs $air --manual-retry
        Invoke-CheckedCommand node tests/lite/perf/run.mjs $air --verify --recovery
    }
    Test-SpaVersion 'base' $Base $BaseContract $true
    Test-SpaVersion 'candidate' $Candidate $CandidateContract (!$prepare)
    Measure-SpaStartup
} finally {
    Pop-Location
}
