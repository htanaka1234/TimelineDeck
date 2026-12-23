# Interactive Windows integration test. The app accepts only this run's temporary PNG.
param([Parameter(Mandatory)][string]$Lite)
$ErrorActionPreference = 'Stop'
Add-Type -AssemblyName UIAutomationClient, UIAutomationTypes
$run = [guid]::NewGuid().ToString()
$root = [IO.Path]::GetFullPath([IO.Path]::GetTempPath())
$folder = Join-Path $root "TimelineDeck-Accounts-$run"
$target = Join-Path $folder 'saved.png'
$start = [Diagnostics.ProcessStartInfo]::new((Resolve-Path -LiteralPath $Lite).Path, '--verify-accounts --media --system-picker')
$start.UseShellExecute = $false
$start.CreateNoWindow = $true
$start.RedirectStandardOutput = $true
$start.EnvironmentVariables['LITE_ACCOUNT_RUN'] = $run

function Find-Control($parent, $property, $value, $scope = [Windows.Automation.TreeScope]::Descendants) {
    $condition = [Windows.Automation.PropertyCondition]::new($property, $value)
    $parent.FindFirst($scope, $condition)
}

function Wait-SaveDialog($process, $previous, $name = 'saved', $extension = 'png') {
    $limit = [datetime]::UtcNow.AddSeconds(35)
    do {
        if ($process.HasExited) { throw "Lite exited before the save dialog ($($process.ExitCode))" }
        Start-Sleep -Milliseconds 150
        $windows = [Windows.Automation.AutomationElement]::RootElement.FindAll(
            [Windows.Automation.TreeScope]::Children,
            [Windows.Automation.PropertyCondition]::new([Windows.Automation.AutomationElement]::ProcessIdProperty, $process.Id))
        foreach ($owner in $windows) {
            $window = $owner
            if ($window.Current.ClassName -ne '#32770') {
                $window = Find-Control $owner ([Windows.Automation.AutomationElement]::ClassNameProperty) '#32770'
            }
            if (!$window -or $window.Current.ProcessId -ne $process.Id -or $window.Current.NativeWindowHandle -eq $previous) { continue }
            $combo = Find-Control $window ([Windows.Automation.AutomationElement]::AutomationIdProperty) 'FileNameControlHost'
            if (!$combo) { continue }
            $edit = Find-Control $combo ([Windows.Automation.AutomationElement]::ControlTypeProperty) ([Windows.Automation.ControlType]::Edit)
            if (!$edit) { continue }
            $field = $edit.GetCurrentPattern([Windows.Automation.ValuePattern]::Pattern)
            if ($field.Current.Value -in $name, "$name.$extension") {
                return @{ Window = $window; Field = $field }
            }
        }
    } while ([datetime]::UtcNow -lt $limit)
    throw "The test $extension picker was not found"
}

function Invoke-DialogButton($dialog, $id) {
    $button = Find-Control $dialog.Window ([Windows.Automation.AutomationElement]::AutomationIdProperty) $id ([Windows.Automation.TreeScope]::Children)
    if ($button.Current.ClassName -ne 'Button') { throw "Missing picker button $id" }
    $button.GetCurrentPattern([Windows.Automation.InvokePattern]::Pattern).Invoke()
}

New-Item -ItemType Directory -Path $folder | Out-Null
$process = [Diagnostics.Process]::Start($start)
$output = $process.StandardOutput.ReadToEndAsync()
try {
    $settings = Wait-SaveDialog $process 0 'TimelineDeck-Lite' 'json'
    Invoke-DialogButton $settings '2'
    $first = Wait-SaveDialog $process 0
    $handle = $first.Window.Current.NativeWindowHandle
    Invoke-DialogButton $first '2'
    $second = Wait-SaveDialog $process $handle
    if (Test-Path -LiteralPath $target) { throw 'Cancel created a file' }
    Start-Sleep -Milliseconds 600
    $second.Field.SetValue($target)
    if ($second.Field.Current.Value -ne $target) { throw 'Unexpected destination' }
    Start-Sleep -Milliseconds 200
    Invoke-DialogButton $second '1'
    $shell = New-Object -ComObject Shell.Application
    $deadline = [datetime]::UtcNow.AddSeconds(20)
    $selected = $false
    do {
        Start-Sleep -Milliseconds 250
        foreach ($window in $shell.Windows()) {
            if ($window.LocationURL -ne ([uri]$folder).AbsoluteUri) { continue }
            $items = $window.Document.SelectedItems()
            if ($items.Count -eq 1 -and $items.Item(0).Path -eq $target) {
                $selected = $true
                $window.Quit()
                break
            }
        }
    } while (!$selected -and [datetime]::UtcNow -lt $deadline)
    if (!$selected) { throw 'Explorer did not select the saved PNG' }
    if (!$process.WaitForExit(30000) -or $process.ExitCode -ne 0 -or $output.Result -notmatch '"media-verified"') {
        throw 'Media verification did not finish'
    }
    'JSON and PNG pickers cancelled, then PNG saved. Explorer selected the verified 640 x 320 frame.'
} finally {
    if (!$process.HasExited) { $process.Kill(); $process.WaitForExit() }
    $output.Result
    if ((Resolve-Path -LiteralPath $folder).Path -eq (Join-Path $root "TimelineDeck-Accounts-$run")) {
        for ($i = 0; $i -lt 20; $i++) {
            Start-Sleep -Milliseconds 300
            Remove-Item -LiteralPath $folder -Recurse -Force -ErrorAction SilentlyContinue
            if (!(Test-Path -LiteralPath $folder)) { break }
        }
        if (Test-Path -LiteralPath $folder) { Write-Warning "Temporary test folder still in use" }
    }
}
