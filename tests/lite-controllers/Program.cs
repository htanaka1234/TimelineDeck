using Microsoft.UI.Dispatching;
using Microsoft.UI.Windowing;
using Microsoft.Web.WebView2.Core;
using System.Diagnostics;
using System.Runtime.InteropServices;
using TimelineDeck.Lite;

// A separate executable: no application accounts, network navigation or shared UI objects.
class Program
{
    internal readonly record struct ScreenRect(int Left, int Top, int Right, int Bottom);
    [DllImport("imm32.dll")] static extern bool ImmDisableIME(uint thread);
    static readonly Stopwatch clock = new();
    static double Now => clock.Elapsed.TotalMilliseconds;
    static readonly TaskCompletionSource start = new(TaskCreationOptions.RunContinuationsAsynchronously);
    static readonly TaskCompletionSource finish = new(TaskCreationOptions.RunContinuationsAsynchronously);
    static readonly CountdownEvent prepared = new(3), installed = new(3);
    static readonly double[] request = new double[3], created = new double[3], registered = new double[3];
    static uint browser;
    static string folder = "", source = "", batchSource = "";
    static bool parallel;

    [STAThread]
    static void Main(string[] args)
    {
        ImmDisableIME(0);
        WinRT.ComWrappersSupport.InitializeComWrappers();
        folder = Path.Combine(Path.GetTempPath(), "TimelineDeck-STA-" + Guid.Parse(args[0]));
        source = File.ReadAllText("apps/lite/dist/guest.js");
        batchSource = args[1] switch {
            "tiny" => "void 0;",
            "padding" => "//" + new string('x', source.Length - 2),
            _ => source
        };
        parallel = args[1] == "three";
        var workers = new[] { 1, 2 }.Select(i => new Thread(() => Run(i))).ToArray();
        foreach (var thread in workers) thread.SetApartmentState(ApartmentState.STA);
        Run(0, workers);
        foreach (var thread in workers) thread.Join();
        Console.WriteLine("mode,index,request,created,registered");
        for (int i = 0; i < 3; i++)
            Console.WriteLine(FormattableString.Invariant($"{args[1]},{i},{request[i]:F2},{created[i]:F2},{registered[i]:F2}"));
    }

    static void Run(int index, Thread[]? workers = null)
    {
        ImmDisableIME(0);
        var loop = DispatcherQueueController.CreateOnCurrentThread();
        loop.DispatcherQueue.TryEnqueue(() =>
        {
            SynchronizationContext.SetSynchronizationContext(new DispatcherQueueSynchronizationContext(DispatcherQueue.GetForCurrentThread()));
            Measure();
        });
        async void Measure()
        {
            int owner = Environment.CurrentManagedThreadId;
            string stage = "setup";
            try
            {
                var window = AppWindow.Create();
                var hwnd = Microsoft.UI.Win32Interop.GetWindowFromWindowId(window.Id);
                var env = await CoreWebView2Environment.CreateWithOptionsAsync(null, folder,
                    new CoreWebView2EnvironmentOptions { AdditionalBrowserArguments = "--renderer-process-limit=2 --disable-gpu" });
                var views = new List<TileWindow>();
                async Task Add(int slot)
                {
                    stage = "tile " + slot;
                    if (Environment.CurrentManagedThreadId != owner) throw new Exception("Unexpected thread switch");
                    var tile = new TileWindow(hwnd);
                    views.Add(tile);
                    if (slot >= 0) request[slot] = Now;
                    await tile.InitializeAsync(env, slot == -2 ? null : "synthetic-account");
                    if (slot >= 0) created[slot] = Now;
                    var web = tile.Controller!.CoreWebView2;
                    if (slot == -2) { browser = web.BrowserProcessId; return; }
                    if (browser != web.BrowserProcessId) throw new Exception("Unexpected separate browser");
                    await web.AddScriptToExecuteOnDocumentCreatedAsync(slot < 0 ? source : batchSource);
                    if (slot >= 0) registered[slot] = Now;
                }
                if (workers != null)
                {
                    await Add(-2);
                    await Add(-1);
                    foreach (var thread in workers) thread.Start();
                }
                if (prepared.Signal()) { clock.Start(); start.SetResult(); }
                await start.Task;
                if (parallel) await Add(index);
                else if (index == 0) await Task.WhenAll(Add(0), Add(1), Add(2));
                if (installed.Signal()) finish.SetResult();
                await finish.Task;
                foreach (var view in views) view.Close();
                window.Destroy();
                DispatcherQueue.GetForCurrentThread().EnqueueEventLoopExit();
            }
            catch (Exception ex) { Console.Error.WriteLine($"queue {index}, {stage}: {ex}"); Environment.Exit(1); }
        }
        loop.DispatcherQueue.RunEventLoop();
        loop.ShutdownQueue();
    }
}
