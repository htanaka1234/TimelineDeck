using Microsoft.UI.Dispatching;
using Microsoft.UI.Windowing;
using Microsoft.Web.WebView2.Core;
using System.Text.Json;
using System.Text.Json.Nodes;
using Windows.Graphics;

namespace TimelineDeck.Lite;

sealed partial class Program
{
    [STAThread]
    static void Main(string[] args)
    {
        if (args.Contains("--hardware") && args.Contains("--software"))
        {
            Console.Error.WriteLine("Choose either --hardware or --software");
            Environment.ExitCode = 2;
            return;
        }
        WinRT.ComWrappersSupport.InitializeComWrappers();
        // Only the agile options object is prepared off-thread. The environment
        // and controllers must be created on the UI thread.
        var hardware = args.Contains("--hardware");
        var layers = args.Contains("--perf") && args.Contains("--layers");
        var options = layers ? null : Task.Run(() => CreateOptions(hardware));
        var loop = DispatcherQueueController.CreateOnCurrentThread();
        loop.DispatcherQueue.TryEnqueue(() =>
        {
            SynchronizationContext.SetSynchronizationContext(
                new DispatcherQueueSynchronizationContext(DispatcherQueue.GetForCurrentThread()));
            var perf = args.Contains("--perf");
            var fixtures = perf || args.Contains("--fixture");
            var folder = fixtures ? Path.Combine(Environment.GetEnvironmentVariable("TIMELINE_PERF_DIR") ?? Path.GetTempPath(), "TimelineDeck-Lite-" + Guid.NewGuid())
                : Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData), "TimelineDeckLite", "WebView2");
            if (args.Contains("--verify-accounts"))
            {
                if (fixtures || !Guid.TryParse(Environment.GetEnvironmentVariable("LITE_ACCOUNT_RUN"), out var run))
                    throw new ArgumentException("Set LITE_ACCOUNT_RUN to a unique GUID");
                folder = Path.Combine(Path.GetTempPath(), "TimelineDeck-Accounts-" + run);
            }
            new Program(args, perf, fixtures, folder, hardware).Launch(options);
        });
        loop.DispatcherQueue.RunEventLoop();
        loop.ShutdownQueue();
    }

    static readonly string Assets = Path.Combine(AppContext.BaseDirectory, "dist");
    static readonly string Home = new Uri(Path.Combine(Assets, "ui", "index.html")).AbsoluteUri;
    FileStream? accountLock;
    AppWindow window = null!;
    OverlappedPresenter presenter = null!;
    CoreWebView2Controller ui = null!;
    nint Handle => Microsoft.UI.Win32Interop.GetWindowFromWindowId(window.Id);
    double Scale => TileWindow.GetDpiForWindow(Handle) / 96.0;
    double Width => window.ClientSize.Width / Scale;
    double Height => window.ClientSize.Height / Scale;
    readonly string[] args;
    readonly bool perf, fixtures;
    readonly bool hardware;
    readonly string folder;
    readonly Dictionary<string, Tile> tiles = new();
    CoreWebView2Environment env = null!;
    JsonObject state = null!;
    Dictionary<string, string> pages = new();
    string deck = "";
    int revision;
    bool hidden, closed;
    CoreWebView2 Shell = null!;
    static void Log(string type, params (string Key, object? Value)[] fields)
    {
        var row = new Dictionary<string, object?> { ["type"] = type };
        foreach (var (key, value) in fields) row.Add(key, value);
        Console.WriteLine(LiteJson.Encode(row));
    }
    readonly System.Diagnostics.Stopwatch clock = System.Diagnostics.Stopwatch.StartNew();
    readonly Dictionary<string, double> stages = new();
    void Mark(string key) => stages[key] = clock.Elapsed.TotalMilliseconds;

    Program(string[] args, bool perf, bool fixtures, string folder, bool hardware)
    {
        this.args = args;
        // Default to software for predictable frame latency and lower private bytes (docs/lite-gpu.md).
        this.hardware = hardware;
        this.perf = perf;
        this.fixtures = fixtures;
        this.folder = folder;
    }

    // A soft limit lets same-site tiles share a renderer without overriding site isolation.
    static CoreWebView2EnvironmentOptions CreateOptions(bool hardware) => new()
    {
        AdditionalBrowserArguments = "--renderer-process-limit=2" + (hardware ? "" : " --disable-gpu")
    };

    Windows.Foundation.IAsyncOperation<CoreWebView2Environment> CreateEnvironment(CoreWebView2EnvironmentOptions options) =>
        CoreWebView2Environment.CreateWithOptionsAsync(null, folder, options);

    void ShowWindow()
    {
        window.Title = "TimelineDeck Lite";
        window.ResizeClient(new SizeInt32(1280, 680));
        if (perf)
        {
            window.Move(new PointInt32(0, 0));
            presenter.IsAlwaysOnTop = true;
        }
        window.Destroying += (_, _) =>
        {
            closed = true;
            ClearTiles();
            ui?.Close();
            accountLock?.Dispose();
            DispatcherQueue.GetForCurrentThread().EnqueueEventLoopExit();
        };
        window.Show();
        Mark("window");
    }

    async void Launch(Task<CoreWebView2EnvironmentOptions>? options)
    {
        try
        {
            if (!fixtures)
            {
                Directory.CreateDirectory(folder);
                accountLock = File.Open(Path.Combine(folder, "accounts.lock"), FileMode.OpenOrCreate, FileAccess.Write, FileShare.None);
            }
            var environment = options == null ? null : CreateEnvironment(await options);
            var initial = !perf && fixtures ? (args.Contains("--columns=24") ? "24" : "4") : "demo";
            var data = Task.Run(() => ReadDeck(initial));
            // Keep the typed presenter. Native AOT can't rely on a downcast
            // from the automatically projected AppWindowPresenter.
            presenter = OverlappedPresenter.Create();
            window = AppWindow.Create(presenter);
            Mark("create");
            if (environment == null)
            {
                ShowWindow();
                await MeasureLayer("window");
            }
            env = await (environment ?? CreateEnvironment(CreateOptions(hardware)));
            if (closed) return;
            Mark("environment");
            var parent = TileWindow.Parent(Handle);
            var probe = perf && args.Contains("--controller");
            var origin = probe ? DateTime.UtcNow : default;
            Mark("request");
            var controller = env.CreateCoreWebView2ControllerAsync(parent);
            Mark("pending");
            // Start the controller before showing the window so they initialize concurrently.
            if (environment != null) ShowWindow();
            ui = await controller;
            Mark("controller");
            if (closed) { ui.Close(); return; }
            void Resize()
            {
                var size = window.ClientSize;
                ui.Bounds = new Windows.Foundation.Rect(0, 0, size.Width, size.Height);
            }
            window.Changed += (_, change) =>
            {
                if (closed) return;
                if (change.DidSizeChange) Resize();
                if (change.DidPositionChange)
                {
                    ui.NotifyParentWindowPositionChanged();
                    foreach (var tile in tiles.Values) tile.View.Controller?.NotifyParentWindowPositionChanged();
                }
                if (!perf) SetVisible(window.IsVisible && presenter.State != OverlappedPresenterState.Minimized);
            };
            Resize();
            ui.IsVisible = true;
            Shell = ui.CoreWebView2;
            Mark("browser");
            if (perf && args.Contains("--layers")) await MeasureLayer("browser");
            Shell.NavigationStarting += (_, a) =>
            {
                a.Cancel = a.Uri != Home;
                if (!a.Cancel) bridge.Reset();
            };
            Shell.NewWindowRequested += (_, a) => a.Handled = true;
            Shell.WebMessageReceived += Receive;
            var initialData = await data;
            if (!fixtures) initialData.State = await RestoreAccounts(initialData.State);
            await Load(initialData);
            Log("ready", ("width", Width), ("height", Height), ("stages", stages));
            Log("environment", ("runtime", env.BrowserVersionString), ("scale", Scale), ("hardware", hardware));
            if (AccountTest)
            {
                await VerifyAccounts();
                window.Destroy();
            }
            else if (perf)
            {
                if (probe) await MeasureController(origin);
                else if (args.Contains("--gpu-comparison") || args.Contains("--frames")) await MeasureFrames();
                else if (args.Contains("--graphics")) await CheckGraphics();
                else if (args.Contains("--layers")) await MeasureLayer("ui");
                else if (args.Contains("--verify")) await Verify();
                else if (!args.Contains("--startup")) await Benchmark();
                window.Destroy();
            }
        }
        catch (Exception ex) { Fail(ex); }
    }

    static void Fail(Exception ex)
    {
        Console.Error.WriteLine(ex);
        Environment.Exit(1);
    }

    static (JsonObject State, Dictionary<string, string> Pages) ReadDeck(string name)
    {
        // Initialize the serializer for the bridge while the browser starts.
        var model = JsonSerializer.Deserialize(File.ReadAllBytes(Path.Combine(Assets, name + ".json")), LiteJson.Default.JsonObject)
            ?? throw new JsonException("Missing deck");
        var html = name == "demo" ? new Dictionary<string, string>() :
            JsonSerializer.Deserialize(File.ReadAllBytes(Path.Combine(Assets, name + "-pages.json")),
                LiteJson.Default.DictionaryStringString) ?? throw new JsonException("Missing pages");
        return (model, html);
    }

    Task Load(string name) => Load(ReadDeck(name));

    async Task Load((JsonObject State, Dictionary<string, string> Pages) data)
    {
        ClearTiles();
        (state, pages) = data;
        deck = (string)state["active"]!;
        revision++;
        var done = new TaskCompletionSource<bool>();
        void Loaded(CoreWebView2 sender, CoreWebView2NavigationCompletedEventArgs e) => done.TrySetResult(e.IsSuccess);
        Shell.NavigationCompleted += Loaded;
        Shell.Navigate(Home);
        Mark("navigate");
        if (!await done.Task.WaitAsync(TimeSpan.FromSeconds(15))) throw new Exception("UI navigation failed");
        Shell.NavigationCompleted -= Loaded;
        Mark("document");
        await Until("React boot", async () => await Shell.ExecuteScriptAsync("!!document.querySelector('.app')") == "true");
        Mark("react");
    }

    void ClearTiles()
    {
        foreach (var tile in tiles.Values) tile.View.Close();
        tiles.Clear();
    }

    object Snapshot() => new DeckSnapshot(state, revision, [deck]);
    void Send(object message) => Shell.PostWebMessageAsString(LiteJson.Encode(message));
    void Emit(string name, object payload) => Send(new Message(name, payload));
    readonly SemaphoreSlim changes = new(1);
    readonly Bridge bridge = new();

    async void Receive(CoreWebView2 sender, CoreWebView2WebMessageReceivedEventArgs e)
    {
        if (closed || e.Source != Home || sender.Source != Home) return;
        try
        {
            var text = e.TryGetWebMessageAsString();
            if (Bridge.Parse(text) is not JsonObject m) return;
            if ((string?)m["kind"] == "event")
            {
                if ((string?)m["name"] == "closePanel")
                {
                    await changes.WaitAsync();
                    try { await SetPanel(null); }
                    finally { changes.Release(); }
                }
                if ((string?)m["name"] == "sync" && m["payload"]?["layout"] is JsonObject layout) Sync(layout);
                if ((string?)m["name"] == "command" && m["payload"] is JsonObject command &&
                    command["key"]?.ToString() is string key && tiles.TryGetValue(key, out var t) && t.Ready &&
                    (t.Exposed || key == "login"))
                {
                    var action = command["action"]?.ToString();
                    if (action == "reload" && !fixtures) t.Browser.Reload();
                    else t.Notify("command", action);
                }
                return;
            }
            if ((string?)m["kind"] != "request" || (string?)m["id"] is not string id) return;
            var p = m["params"]!.AsObject();
            var method = (string?)m["method"];
            if (method == null || !bridge.Accept(id, method, p, deck))
            {
                Send(new Failure(id, "Invalid request"));
                return;
            }
            object? result = null;
            switch (method)
            {
                case "hello": result = new Hello([]); break;
                case "boot":
                    result = new BootData(state, revision, [deck], new JsonObject(), false, [],
                        new BootInfo(new RuntimeInfo("WebView2", env.BrowserVersionString), browsers: fixtures ? null : Links.Choices()));
                    break;
                case "change":
                    result = false;
                    await changes.WaitAsync();
                    try
                    {
                        if (!await Apply(p)) break;
                        result = Snapshot();
                        Emit("snapshot", result);
                    }
                    finally { changes.Release(); }
                    break;
                case "panel":
                    await changes.WaitAsync();
                    try
                    {
                        if (fixtures) Emit("panel", p["panel"]!);
                        else await SetPanel(p["panel"]!.AsObject());
                    }
                    finally { changes.Release(); }
                    break;
                case "navigate":
                    await changes.WaitAsync();
                    try
                    {
                        if ((string?)p["id"] is string target && target != deck &&
                            state["decks"]!.AsArray().Any(d => (string?)d!["id"] == target))
                        {
                            state["active"] = deck = target;
                            revision++;
                            Emit("snapshot", Snapshot());
                        }
                    }
                    finally { changes.Release(); }
                    break;
                case "link":
                    result = !fixtures && !AccountTest && Links.Open(state, (string)p["url"]!, (string?)p["profile"]);
                    break;
                default: Send(new Failure(id, "Unsupported method")); return;
            }
            Send(new Response(id, result));
        }
        catch (Exception ex) { if (!closed) Fail(ex); }
    }

    static async Task Until(string label, Func<Task<bool>> test)
    {
        var limit = Environment.TickCount64 + 30000;
        while (!await test())
        {
            if (Environment.TickCount64 > limit) throw new TimeoutException(label);
            await Task.Delay(15);
        }
    }
}
