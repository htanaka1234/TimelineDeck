#requires -Version 7.3
[CmdletBinding()]
param(
    [switch] $Register,
    [switch] $Initialize,
    [switch] $Repair,
    [switch] $FollowMain,
    [string] $Air = 'out/air-check/test/Air.exe'
)
$ErrorActionPreference = 'Stop'
Push-Location "$PSScriptRoot/.."
try {
    if ($FollowMain -and $PSBoundParameters.ContainsKey('Air')) { throw 'FollowMain builds its own Air executable.' }
    if ($Register) {
        if ($Initialize) { throw 'Initialize the baseline separately.' }
        $arguments = "-NoProfile -NonInteractive -File `"$PSCommandPath`""
        if ($FollowMain) { $arguments += ' -FollowMain' }
        else { $arguments += " -Air `"$((Resolve-Path -LiteralPath $Air).Path)`"" }
        if ($Repair) { $arguments += ' -Repair' }
        $shell = "$env:LOCALAPPDATA\Microsoft\WindowsApps\pwsh.exe"
        if (!(Test-Path -LiteralPath $shell)) { $shell = (Get-Command pwsh).Source }
        $action = New-ScheduledTaskAction -Execute $shell -Argument $arguments -WorkingDirectory $PWD.Path
        $trigger = New-ScheduledTaskTrigger -Daily -At '10:00'
        $settings = New-ScheduledTaskSettingsSet -StartWhenAvailable -MultipleInstances IgnoreNew -ExecutionTimeLimit (New-TimeSpan -Hours 3)
        $user = [Security.Principal.WindowsIdentity]::GetCurrent().Name
        $principal = New-ScheduledTaskPrincipal -UserId $user -LogonType Interactive -RunLevel Limited
        Register-ScheduledTask -TaskName 'TimelineDeck SPA watch' -Action $action -Trigger $trigger -Settings $settings -Principal $principal
        return
    }
    if ($FollowMain) {
        try {
            & "$PSScriptRoot/spa-main.ps1"
        } catch {
            $log = '.test-spa/watch'
            New-Item -ItemType Directory -Force -Path $log | Out-Null
            @{ at = [DateTime]::UtcNow.ToString('o'); status = 'main-sync-failed'; line = $_.InvocationInfo.ScriptLineNumber } |
                ConvertTo-Json | Set-Content -LiteralPath "$log/latest.json"
            throw
        }
    }
    $exe = (Resolve-Path -LiteralPath $Air).Path
    $arguments = @('tests/spa/watch.mjs', "--air=$exe")
    if ($Initialize) { $arguments += '--initialize' }
    if ($Repair) { $arguments += '--repair' }
    $status = & node @arguments
    $code = $LASTEXITCODE
    Write-Output $status
    if ($code -eq 1) {
        Add-Type -AssemblyName System.Windows.Forms
        $notice = [System.Windows.Forms.NotifyIcon]::new()
        try {
            $notice.Icon = [System.Drawing.SystemIcons]::Warning
            $notice.Visible = $true
            $notice.ShowBalloonTip(10000, 'TimelineDeck SPA watch', "$status • .test-spa/watch/latest.json", [System.Windows.Forms.ToolTipIcon]::Warning)
            Start-Sleep -Seconds 10
        } finally { $notice.Dispose() }
    }
    exit $code
} finally { Pop-Location }
