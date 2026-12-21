# Compare the same work in a tight loop and in short bursts on one thread.
Add-Type @'
using System;
using System.ComponentModel;
using System.Runtime.CompilerServices;
using System.Runtime.InteropServices;
using System.Threading;

public static class ThreadAccounting {
    [DllImport("kernel32.dll")] static extern IntPtr GetCurrentThread();
    [DllImport("kernel32.dll", SetLastError = true)]
    static extern bool GetThreadTimes(IntPtr thread, out long created, out long exited, out long kernel, out long user);
    [DllImport("kernel32.dll", SetLastError = true)]
    static extern bool QueryThreadCycleTime(IntPtr thread, out ulong cycles);

    static long Read(out ulong cycles) {
        var thread = GetCurrentThread();
        if (!GetThreadTimes(thread, out _, out _, out long kernel, out long user) ||
            !QueryThreadCycleTime(thread, out cycles)) throw new Win32Exception();
        return kernel + user;
    }

    [MethodImpl(MethodImplOptions.NoInlining)]
    static double Work(double value) {
        for (int i = 0; i < 200000; i++) value = Math.Sqrt(value + i);
        return value;
    }

    public static void Measure(int blocks, bool sleep) {
        double result = 0;
        long before = Read(out ulong start);
        for (int i = 0; i < blocks; i++) {
            if (sleep) Thread.Sleep(1);
            result = Work(result);
        }
        long elapsed = Read(out ulong end) - before;
        Console.WriteLine($"blocks={blocks} sleep={sleep} cpuMs={elapsed / 10000.0:F3} cycles={end-start} result={result}");
    }
}
'@
[ThreadAccounting]::Measure(32, $false)
foreach ($pause in $false, $true, $true, $false) {
    [ThreadAccounting]::Measure(240, $pause)
}
