# Diagnostic only. Correlate NTFS and physical disk counters with a temporary WebView2 profile.
param(
    [Parameter(Mandatory)][string]$Lite,
    [Parameter(Mandatory)][ValidatePattern('^[a-zA-Z0-9_-]+$')][string]$Scanner,
    [ValidateRange(1, 50)][int]$Count = 8,
    [switch]$Reuse,
    [switch]$Control,
    [switch]$Entry,
    [ValidateRange(1, 2000)][int]$Writes = 40
)
$ErrorActionPreference = 'Stop'
$location = if ($Entry) { (Resolve-Path $Lite).Path } else { [IO.Path]::GetTempPath() }
$drive = [IO.Path]::GetPathRoot($location).TrimEnd('\')
$disk = @(Get-CimInstance Win32_PerfRawData_PerfDisk_PhysicalDisk | Where-Object { ($_.Name -split ' ') -contains $drive })
if ($disk.Count -ne 1) { throw "Expected one physical disk for $drive" }
$instances = @(Get-CimInstance Win32_PerfRawData_PerfProc_Process | Where-Object { ($_.Name -split '#')[0] -eq $Scanner } | Select-Object -ExpandProperty Name)
if (!$instances.Count) { throw 'No scanner counter instance' }
Add-Type -TypeDefinition @'
using System;
using System.Collections.Generic;
using System.Diagnostics;
using System.IO;
using System.Runtime.InteropServices;
using System.Threading;
using System.Threading.Tasks;

public sealed class LiteDiskSamples : IDisposable {
    [StructLayout(LayoutKind.Sequential)]
    struct Raw { public int status, low, high; public long value, second; public int multi; }
    [DllImport("pdh.dll",CharSet=CharSet.Unicode)] static extern uint PdhOpenQuery(string source, IntPtr user, out IntPtr query);
    [DllImport("pdh.dll",CharSet=CharSet.Unicode)] static extern uint PdhAddEnglishCounter(IntPtr query,string path,IntPtr user,out IntPtr counter);
    [DllImport("pdh.dll")] static extern uint PdhCollectQueryData(IntPtr query);
    [DllImport("pdh.dll")] static extern uint PdhGetRawCounterValue(IntPtr counter,IntPtr type,out Raw raw);
    [DllImport("pdh.dll")] static extern uint PdhCloseQuery(IntPtr query);

    IntPtr q;
    List<IntPtr> counters = new List<IntPtr>();
    public sealed class Row {
        public long at, cost, flushes, flushNs, diskWrites, writeTime, diskReads, readTime, scanCpu, scanRead, scanWrite;
    }
    volatile bool stop;
    Task<List<Row>> task;
    void Check(uint result) { if(result!=0) throw new Exception("PDH "+result.ToString("X")); }
    void Add(string path) {
        IntPtr c;
        Check(PdhAddEnglishCounter(q,path,IntPtr.Zero,out c));
        counters.Add(c);
    }
    long Value(int index) {
        Raw r;
        Check(PdhGetRawCounterValue(counters[index],IntPtr.Zero,out r));
        if (r.status>1 || r.status<0) throw new Exception("Counter unavailable "+index+" "+r.status.ToString("X"));
        return r.value;
    }
    public LiteDiskSamples(string drive,string disk,string[] instances) {
        Check(PdhOpenQuery(null,IntPtr.Zero,out q));
        var ntfs = @"\Ntfs Bucketized Performance("+drive+@" | File flush)\";
        Add(ntfs+"1: Total Operations Count");
        Add(ntfs+"2: Total time [ns] for all operations");
        Add(@"\PhysicalDisk("+disk+@")\Disk Writes/sec");
        Add(@"\PhysicalDisk("+disk+@")\% Disk Write Time");
        Add(@"\PhysicalDisk("+disk+@")\Disk Reads/sec");
        Add(@"\PhysicalDisk("+disk+@")\% Disk Read Time");
        foreach(var instance in instances) {
            var prefix=@"\Process("+instance+@")\";
            Add(prefix+"% Processor Time"); Add(prefix+"IO Read Bytes/sec"); Add(prefix+"IO Write Bytes/sec");
        }
        Collect();
        task=Task.Run(() => {
            var rows=new List<Row>();
            while(!stop) { rows.Add(Collect()); Thread.Sleep(8); }
            return rows;
        });
    }
    Row Collect() {
        long before=DateTimeOffset.UtcNow.ToUnixTimeMilliseconds();
        Check(PdhCollectQueryData(q));
        var r=new Row();
        r.at=DateTimeOffset.UtcNow.ToUnixTimeMilliseconds();
        r.cost=r.at-before;
        r.flushes=Value(0); r.flushNs=Value(1); r.diskWrites=Value(2); r.writeTime=Value(3);
        r.diskReads=Value(4); r.readTime=Value(5);
        for(int i=6;i<counters.Count;i+=3){r.scanCpu+=Value(i);r.scanRead+=Value(i+1);r.scanWrite+=Value(i+2);}
        return r;
    }
    public object Control(bool sync, int writes) {
        using(var file = new FileStream(Path.Combine(Path.GetTempPath(), Guid.NewGuid().ToString()),
            FileMode.CreateNew, FileAccess.Write, FileShare.None, 4096, FileOptions.DeleteOnClose)) {
            var buffer=new byte[4096];
            new Random().NextBytes(buffer);
            file.Write(buffer,0,4096);
            file.Flush(true);
            Thread.Sleep(120);
            var a=Collect();
            var sw=Stopwatch.StartNew();
            for(int i=0;i<writes;i++) {
                file.Position=0;
                buffer[0]=(byte)i;
                file.Write(buffer,0,4096);
                file.Flush(sync);
            }
            sw.Stop();
            var b=Collect();
            return new {sync, iterations=writes, ms=sw.Elapsed.TotalMilliseconds, interval=b.at-a.at,
                flushCount=b.flushes-a.flushes, flushMs=(b.flushNs-a.flushNs)/1e6,
                writes=b.diskWrites-a.diskWrites,writeMs=(b.writeTime-a.writeTime)/1e4,
                scannerCpuMs=(b.scanCpu-a.scanCpu)/1e4, scannerRead=b.scanRead-a.scanRead};
        }
    }
    public List<Row> Finish() {stop=true; return task.GetAwaiter().GetResult();}
    public void Dispose() {try {Finish();} finally {PdhCloseQuery(q);} }
}
'@
if ($Entry) {
    $meter = [LiteDiskSamples]::new($drive, $disk[0].Name, $instances)
    try {
        $json = node tests/lite/perf/entry.mjs $Lite $Count --clock --settle
        if ($LASTEXITCODE) { throw 'Entry probe failed' }
        $rows = $meter.Finish()
        foreach ($row in ($json | ConvertFrom-Json)) {
            $before = $rows.Where({$_.at -le ($row.created - 250)}, 'Last')[0]
            $idle = $rows.Where({$_.at -le ($row.created - 50)}, 'Last')[0]
            $a = $rows.Where({$_.at -le $row.created}, 'Last')[0]
            $b = $rows.Where({$_.at -ge ($row.created + $row.toModule)}, 'First')[0]
            if (!$before -or !$idle -or !$a -or !$b) { throw 'Counters do not span entry' }
            $row.PSObject.Properties.Remove('created')
            $row | Add-Member -NotePropertyMembers @{
                ms=$b.at-$a.at
                reads=$b.diskReads-$a.diskReads
                readMs=($b.readTime-$a.readTime)/1e4
                scannerCpuMs=($b.scanCpu-$a.scanCpu)/1e4
                scannerRead=$b.scanRead-$a.scanRead
                idleMs=$idle.at-$before.at
                idleCpuMs=($idle.scanCpu-$before.scanCpu)/1e4
                idleRead=$idle.scanRead-$before.scanRead
            }
            $row | ConvertTo-Json -Compress
        }
    } finally { $meter.Dispose() }
    return
}
foreach ($i in 1..$Count) {
    $meter = [LiteDiskSamples]::new($drive, $disk[0].Name, $instances)
    try {
        if ($Control) {
            $null = $meter.Finish()
            $meter.Control(($i % 2 -eq 0), $Writes) | ConvertTo-Json -Compress
            $meter.Control(($i % 2 -ne 0), $Writes) | ConvertTo-Json -Compress
            continue
        }
        [string[]]$flags = @()
        if (!$Reuse) { $flags += '--fresh' }
        $json = node tests/lite/perf/initialization.mjs $Lite --sql-io --disk-clock @flags
        if ($LASTEXITCODE) { throw 'WebView2 trace failed' }
        $rows = $meter.Finish()
        $r = $json | ConvertFrom-Json
        if ($r.fresh -eq $Reuse.IsPresent) { throw 'Unexpected profile state' }
        $load = @($r.phases.cookieLoads | Where-Object { !$_.defaultProfile -and $_.end })[-1]
        if (!$load) { throw 'No named profile in trace' }
        function Measure-LiteInterval([double]$begin, [double]$end) {
            $a = $rows.Where({$_.at -le ($r.requestEpoch + $begin)},'Last')[0]
            $b = $rows.Where({$_.at -ge ($r.requestEpoch + $end)},'First')[0]
            if (!$a -or !$b) { throw 'Counters do not span trace' }
            [ordered]@{
                ms=$b.at-$a.at
                flushCount=$b.flushes-$a.flushes
                flushMs=($b.flushNs-$a.flushNs)/1e6
                writes=$b.diskWrites-$a.diskWrites
                writeMs=($b.writeTime-$a.writeTime)/1e4
                scannerCpuMs=($b.scanCpu-$a.scanCpu)/1e4
                scannerRead=$b.scanRead-$a.scanRead
                scannerWrite=$b.scanWrite-$a.scanWrite
            }
        }
        [ordered]@{
            trial=$i; fresh=$r.fresh; maxSampleMs=($rows.cost | Measure-Object -Maximum).Maximum
            loadMs=$load.end-$load.at; waitMs=$r.host.resource-$r.host.navigate
            gapMs=$r.host.resource-$load.end; samples=$load.samples; pending=$load.pending
            before=Measure-LiteInterval 20 170
            during=Measure-LiteInterval $load.at $load.end
            after=Measure-LiteInterval ($load.end+30) ($load.end+180)
        } | ConvertTo-Json -Depth 4 -Compress
    } finally { $meter.Dispose() }
}
