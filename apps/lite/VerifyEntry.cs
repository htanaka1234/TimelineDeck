#if LITE_ENTRY_PROBE
using System.Runtime.CompilerServices;
using System.Runtime.InteropServices;

namespace TimelineDeck.Lite;

sealed partial class Program
{
    [DllImport("kernel32.dll")]
    static extern bool GetProcessTimes(nint process, out long created, out long exited, out long kernel, out long user);

    [DllImport("kernel32.dll", CharSet = CharSet.Unicode)]
    static extern nint GetModuleHandleW(string name);

    static DateTime moduleEntry;
    static long creationTime, moduleKernel, moduleUser;
    static bool bootstrapLoaded;

    // This file precedes the SDK's generated module initializer in the diagnostic build.
    [ModuleInitializer]
    internal static void SampleEntry()
    {
        moduleEntry = DateTime.UtcNow;
        if (!GetProcessTimes(-1, out creationTime, out _, out moduleKernel, out moduleUser))
            throw new InvalidOperationException("Process timing unavailable");
        bootstrapLoaded = GetModuleHandleW("Microsoft.WindowsAppRuntime.Bootstrap.dll") != 0;
    }

    static void ReportEntry()
    {
        if (!GetProcessTimes(-1, out _, out _, out long kernel, out long user))
            throw new InvalidOperationException("Process timing unavailable");
        Log("entry", ("created", (DateTime.FromFileTimeUtc(creationTime) - DateTime.UnixEpoch).TotalMilliseconds),
            ("toModule", (moduleEntry.ToFileTimeUtc() - creationTime) / 10000.0),
            ("moduleToMain", (mainEntry - moduleEntry).TotalMilliseconds),
            ("beforeCpu", (moduleKernel + moduleUser) / 10000.0),
            ("afterCpu", (kernel + user - moduleKernel - moduleUser) / 10000.0),
            ("bootstrapBefore", bootstrapLoaded),
            ("bootstrapAfter", GetModuleHandleW("Microsoft.WindowsAppRuntime.Bootstrap.dll") != 0));
    }
}
#endif
