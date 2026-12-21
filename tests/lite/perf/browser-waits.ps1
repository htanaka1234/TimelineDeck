# PowerShell 7 on Windows x64. Keep sampling separate from the L05 acceptance run.
param(
    [Parameter(Mandatory)][string]$Lite,
    [ValidateRange(1, 100)][int]$Rounds = 4,
    [switch]$Separate,
    [switch]$TrackChildren,
    [switch]$TrackShutdown
)
$ErrorActionPreference = 'Stop'
$exe = (Resolve-Path -LiteralPath $Lite).Path
Add-Type -TypeDefinition @'
using System;
using System.Diagnostics;
using System.Linq;
using System.Runtime.InteropServices;
using System.Threading;

public static class LiteBrowserWaits
{
    // wct.h: 16 WAITCHAIN_NODE_INFO entries, each with a union at offset 8.
    [StructLayout(LayoutKind.Explicit, Size = 280)]
    struct Node
    {
        [FieldOffset(0)] public int Type;
        [FieldOffset(4)] public int Status;
        [FieldOffset(8)] public int ProcessId;
        [FieldOffset(12)] public int ThreadId;
    }

    [DllImport("advapi32")] static extern IntPtr OpenThreadWaitChainSession(int flags, IntPtr callback);
    [DllImport("advapi32")] static extern void CloseThreadWaitChainSession(IntPtr session);
    [DllImport("advapi32", SetLastError = true)]
    static extern bool GetThreadWaitChain(IntPtr session, IntPtr context, int flags, int threadId,
        ref int count, [Out] Node[] chain, out int cycle);

    public static int FirstThread(Process browser) =>
        browser.Threads.Cast<ProcessThread>().OrderBy(t => t.StartTime).First().Id;

    // Observe the outgoing main thread while the next host launches. Use a
    // separate Process so Refresh doesn't invalidate the caller's exit data.
    public static System.Threading.Tasks.Task<string> TrackShutdown(int pid, int thread, DateTime hostExit)
    {
        return System.Threading.Tasks.Task.Run(() =>
        {
            var samples = new System.Text.StringBuilder();
            try
            {
                using var browser = Process.GetProcessById(pid);
                if (browser.StartTime > hostExit) return "";
                var start = hostExit.ToUniversalTime();
                while (!browser.HasExited && (DateTime.UtcNow - start).TotalSeconds < 3)
                {
                    browser.Refresh();
                    var main = browser.Threads.Cast<ProcessThread>().FirstOrDefault(t => t.Id == thread);
                    if (main == null) break;
                    var state = main.ThreadState == System.Diagnostics.ThreadState.Wait
                        ? main.WaitReason.ToString() : main.ThreadState.ToString();
                    samples.Append((int)(DateTime.UtcNow - start).TotalMilliseconds)
                        .Append(':').Append(state).Append(' ');
                    Thread.Sleep(1);
                }
            }
            // The browser can exit between any two calls above.
            catch (ArgumentException) { }
            catch (InvalidOperationException) { }
            return samples.ToString().TrimEnd();
        });
    }

    public static string Sample(Process browser, int thread, int previous, int previousThread)
    {
        var start = browser.StartTime.ToUniversalTime();
        var chain = new Node[16];
        var session = OpenThreadWaitChainSession(0, IntPtr.Zero);
        if (session == IntPtr.Zero) throw new InvalidOperationException("Cannot open wait chain session");
        try
        {
            string last = null, result = "";
            while (true)
            {
                int ms = (int)(DateTime.UtcNow - start).TotalMilliseconds;
                if (ms > 245) break;
                int count = chain.Length;
                if (!GetThreadWaitChain(session, IntPtr.Zero, 1, thread, ref count, chain, out _))
                    throw new System.ComponentModel.Win32Exception(Marshal.GetLastWin32Error());
                // WctSendMessageType followed by WctThreadType in the previous browser.
                string state = count >= 3 && chain[1].Type == 2 && chain[2].Type == 8 &&
                    chain[2].ProcessId == previous ? "wait/2/8old" : "other";
                if (state != "other")
                {
                    state += chain[2].ThreadId == previousThread ? "/main" : "/worker";
                    state += chain[2].Status == 2 ? "/running" : chain[2].Status == 3 ? "/blocked" : "/unknown";
                }
                if (state != last) result += ms + ":" + state + " ";
                last = state;
                Thread.Sleep(1);
            }
            if (last == null && previous != 0) throw new TimeoutException("Missed the browser startup window: " + (DateTime.UtcNow - start).TotalMilliseconds);
            return result.Trim();
        }
        finally { CloseThreadWaitChainSession(session); }
    }
}
'@

$ids = @([guid]::NewGuid(), [guid]::NewGuid())
$previous = $null
$previousThread = 0
$previousChildren = @{}
$children = @()
function Get-ChildExitMs($kind, $start) {
    $process = $previousChildren[$kind]
    if ($process -and $process.HasExited) {
        return ($process.ExitTime - $start).TotalMilliseconds
    }
}
$folders = @()
try {
    foreach ($id in $ids) {
        $dir = Join-Path ([IO.Path]::GetTempPath()) "TimelineDeck-Storage-$id"
        New-Item -ItemType Directory -Path $dir | Out-Null
        $folders += $dir
        $state = Get-Content (Join-Path (Split-Path $exe) 'dist/demo.json') -Raw | ConvertFrom-Json
        $state.decks[0].columns[0].title = '復元したホーム'
        $state.searches = @('https://x.com/search?q=lite')
        @{ state = $state; retired = @(); cleanup = @() } | ConvertTo-Json -Depth 64 -Compress |
            Set-Content (Join-Path $dir 'accounts.json') -Encoding utf8NoBOM
    }
    $order = if ($Separate) { 0,0,0 } else { 0,0,1,1 }
    for ($i = 0; $i -lt $Rounds; $i++) {
        if ($Separate -and $previous -and !$previous.WaitForExit(5000)) { throw 'Previous browser still active' }
        foreach ($index in $order) {
            $info = [Diagnostics.ProcessStartInfo]::new($exe, '--storage-perf --trace')
            $info.Environment['LITE_STORAGE_RUN'] = $ids[$index].ToString()
            $info.UseShellExecute = $false
            $info.CreateNoWindow = $true
            $info.RedirectStandardOutput = $true
            $app = [Diagnostics.Process]::Start($info)
            Start-Sleep -Milliseconds 108
            do {
                Start-Sleep -Milliseconds 4
                $child = Get-Process -Name msedgewebview2 -ErrorAction SilentlyContinue |
                    Where-Object { $_.StartTime -ge $app.StartTime -and $_.Parent.Id -eq $app.Id } |
                    Sort-Object StartTime | Select-Object -First 1
            } while (!$child -and !$app.HasExited -and ([datetime]::Now - $app.StartTime).TotalSeconds -lt 10)
            if (!$child) { throw 'Cannot identify the Lite browser' }
            $null = $child.Handle # Retain the exit timestamp across launches.
            $mainThread = [LiteBrowserWaits]::FirstThread($child)
            $waits = [LiteBrowserWaits]::Sample($child, $mainThread, $previous.Id, $previousThread)
            if ($TrackChildren) {
                # Retain handles before the host closes. Match against WebView2's
                # own process kinds after paint, without inspecting command lines.
                Start-Sleep -Milliseconds 145
                $children = @(Get-Process -Name msedgewebview2 -ErrorAction SilentlyContinue |
                    Where-Object { $_.StartTime -ge $child.StartTime -and $_.Parent.Id -eq $child.Id })
                foreach ($p in $children) { $null = $p.Handle }
            }
            $output = $app.StandardOutput.ReadToEndAsync()
            if (!$app.WaitForExit(15000) -or $app.ExitCode) { throw 'Lite startup failed' }
            $end = $app.ExitTime
            if ($TrackShutdown) {
                $shutdown = [LiteBrowserWaits]::TrackShutdown($child.Id, $mainThread, $end)
            }
            $app.Dispose()
            $app = $null
            $rows = $output.Result -split '\r?\n' | Where-Object { $_ } | ConvertFrom-Json
            $t = ($rows | Where-Object type -eq ready).stages
            $paint = ($rows | Where-Object type -eq storage-paint).ms
            if (!$t.startGpu -or !$paint -or !$t.react) { throw 'Missing startup timestamps' }
            # Anchor the host stages to the browser's OS creation time. The test
            # closes immediately after React verification and process sampling.
            $origin = $child.StartTime.AddMilliseconds(-$t.startBrowser)
            if ($previous) {
                if (!$previous.HasExited) { throw 'Previous browser has not exited yet' }
                [pscustomobject]@{
                    trial = $i
                    waits = $waits
                    oldMainAfterHost = if ($TrackShutdown) { $previousShutdown.GetAwaiter().GetResult() }
                    same = $index -eq $lastIndex
                    oldGpuExitMs = Get-ChildExitMs 'Gpu' $child.StartTime
                    oldUtilityExitMs = Get-ChildExitMs 'Utility' $child.StartTime
                    exitMs = ($previous.ExitTime - $child.StartTime).TotalMilliseconds
                    browserAfterHostMs = ($previous.ExitTime - $previousEnd).TotalMilliseconds
                    readyToPaintMs = ($origin - $previousReady).TotalMilliseconds + $t.settings + $paint
                    paintMs = $paint
                    gpuMs = $t.startGpu - $t.startBrowser
                    controllerMs = $t.controller - $t.request
                } | ConvertTo-Json -Compress
                $previous.Dispose()
            }
            foreach ($p in $previousChildren.Values) { $p.Dispose() }
            $previousChildren = @{}
            foreach ($p in $children) {
                foreach ($kind in 'Gpu', 'Utility') {
                    $stamp = $t."start$kind"
                    if ($stamp -and [math]::Abs(($p.StartTime - $origin).TotalMilliseconds - $stamp) -lt 0.001) {
                        $previousChildren[$kind] = $p
                        break
                    }
                }
                if (!$previousChildren.ContainsValue($p)) { $p.Dispose() }
            }
            $children = @()
            if ($TrackShutdown) { $previousShutdown = $shutdown }
            $previousThread = $mainThread
            $previousEnd = $end
            $previousReady = $origin.AddMilliseconds($t.react)
            $previous = $child
            $child = $null
            $lastIndex = $index
        }
    }
}
finally {
    foreach ($p in $children) { $p.Dispose() }
    foreach ($p in $previousChildren.Values) { $p.Dispose() }
    foreach ($process in @($app, $child, $previous)) {
        if ($process -and $process.Handle) {
            $null = $process.WaitForExit(5000)
            $process.Dispose()
        }
    }
    foreach ($dir in $folders) {
        if ((Resolve-Path -LiteralPath $dir).Path -eq $dir -and
            (Split-Path $dir -Parent) -eq [IO.Path]::TrimEndingDirectorySeparator([IO.Path]::GetTempPath())) {
            Remove-Item -LiteralPath $dir -Recurse -Force -ErrorAction Continue
        }
    }
}
