using System.Diagnostics;
using System.Runtime.InteropServices;
using Microsoft.Win32.SafeHandles;
using Microsoft.Web.WebView2.Core;

namespace TimelineDeck.Lite;

sealed partial class Program
{
    [DllImport("kernel32.dll")] static extern SafeWaitHandle OpenThread(uint access, bool inherit, int id);
    [DllImport("kernel32.dll")] static extern bool GetThreadIOPendingFlag(SafeWaitHandle handle, out bool pending);

    Task<List<string>>? pendingIo;

    // Diagnostic only. Query this fixture's utility threads; Chromium's trace
    // identifies the cookie worker after the browser has exited.
    async Task<List<string>> SampleSqlIo()
    {
        var origin = stages["request"];
        int[] ids = [];
        for (int i = 0; i < 20 && !closed; i++)
        {
            await Task.Delay(4);
            ids = env.GetProcessInfos().Where(p => p.Kind == CoreWebView2ProcessKind.Utility)
                .Select(p => p.ProcessId).ToArray();
            if (ids.Length > 0) break;
        }
        return await Task.Run(() =>
        {
            var samples = new List<string>();
            var handles = new Dictionary<int, SafeWaitHandle>();
            void DiscoverThreads()
            {
                foreach (var pid in ids)
                {
                    try
                    {
                        using var process = Process.GetProcessById(pid);
                        foreach (ProcessThread thread in process.Threads)
                        {
                            using (thread)
                                if (!handles.ContainsKey(thread.Id))
                                    handles.Add(thread.Id, OpenThread(0x0040, false, thread.Id)); // THREAD_QUERY_INFORMATION
                        }
                    }
                    catch (Exception ex) when (ex is ArgumentException or InvalidOperationException or System.ComponentModel.Win32Exception) { }
                }
            }
            try
            {
                double refresh = 0;
                double end = clock.Elapsed.TotalMilliseconds + 400;
                while (clock.Elapsed.TotalMilliseconds < end)
                {
                    // The worker pool can add the cookie thread after the controller returns.
                    if (clock.Elapsed.TotalMilliseconds >= refresh)
                    {
                        DiscoverThreads();
                        refresh = clock.Elapsed.TotalMilliseconds + 60;
                    }
                    var at = (int)(clock.Elapsed.TotalMilliseconds - origin);
                    foreach (var (id, handle) in handles)
                        if (!handle.IsInvalid && GetThreadIOPendingFlag(handle, out var pending))
                            samples.Add($"{id},{at},{(pending ? 1 : 0)}");
                    Thread.Sleep(2);
                }
                return samples;
            }
            finally { foreach (var h in handles.Values) h.Dispose(); }
        });
    }
}
