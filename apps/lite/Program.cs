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
        mainEntry = DateTime.UtcNow;
        if (args is ["--entry-probe"])
        {
#if LITE_ENTRY_PROBE
            ReportEntry();
#else
            Console.Error.WriteLine("Publish with -p:LiteEntryProbe=true");
            Environment.ExitCode = 2;
#endif
            return;
        }
        if (args.Contains("--verify") && !args.Contains("--perf"))
        {
            Console.Error.WriteLine("Use node tests/lite/perf/run.mjs Air.exe --verify to run with isolated data.");
            Environment.ExitCode = 2;
            return;
        }
        if (args.Contains("--hardware") && args.Contains("--software"))
        {
            Console.Error.WriteLine("Choose either --hardware or --software");
            Environment.ExitCode = 2;
            return;
        }
        ImmDisableIME(0);
        WinRT.ComWrappersSupport.InitializeComWrappers();
        // Only the agile options object is prepared off-thread. The environment
        // and controllers must be created on the UI thread.
        var layers = args.Contains("--perf") && args.Contains("--layers");
        var options = layers ? null : Task.Run(CreateOptions);
        var loop = DispatcherQueueController.CreateOnCurrentThread();
        loop.DispatcherQueue.TryEnqueue(() =>
        {
            SynchronizationContext.SetSynchronizationContext(
                new DispatcherQueueSynchronizationContext(DispatcherQueue.GetForCurrentThread()));
            var perf = args.Contains("--perf");
            var fixtures = perf || args.Contains("--fixture");
            var folder = fixtures ? Path.Combine(Environment.GetEnvironmentVariable("TIMELINE_PERF_DIR") ?? Path.GetTempPath(), "TimelineDeck-Air-" + Guid.NewGuid())
                : DataFolder(args);
            if (args.Contains("--verify-accounts"))
            {
                if (fixtures || !Guid.TryParse(Environment.GetEnvironmentVariable("LITE_ACCOUNT_RUN"), out var run))
                    throw new ArgumentException("Set LITE_ACCOUNT_RUN to a unique GUID");
                // Extension databases add a long path. Keep it below the 260-character limit.
                folder = Path.Combine(Path.GetTempPath(), "TD-" + run.ToString("N"));
            }
            if (args.Contains("--verify-storage") || args.Contains("--storage-perf") || args.Contains("--start-perf"))
            {
                if (fixtures || args.Contains("--verify-accounts") ||
                    !Guid.TryParse(Environment.GetEnvironmentVariable("LITE_STORAGE_RUN"), out var storageRun))
                    throw new ArgumentException("Set LITE_STORAGE_RUN to a unique GUID");
                folder = Path.Combine(Path.GetTempPath(), "TimelineDeck-Storage-" + storageRun);
            }
            new Program(args, perf, fixtures, folder, true).Launch(options);
        });
        loop.DispatcherQueue.RunEventLoop();
        loop.ShutdownQueue();
        StopUpdates();
        if (installedUpdate != null) StartUpdated(args);
        else if (relaunch)
        {
            System.Diagnostics.Process.Start(RestartInfo(args))?.Dispose();
        }
    }

    static string? CustomDataFolder(string[] args)
    {
        const string option = "--data-dir=";
        var custom = args.FirstOrDefault(a => a.StartsWith(option, StringComparison.Ordinal))?[option.Length..];
        if (custom == null) return null;
        if (!Path.IsPathFullyQualified(custom)) throw new ArgumentException("Use an absolute path with --data-dir");
        return Path.TrimEndingDirectorySeparator(Path.GetFullPath(custom));
    }

    // Like Electron's --user-data-dir, keep settings, sessions and the instance lock in another folder.
    static string DataFolder(string[] args) => CustomDataFolder(args) ??
        Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData), "TimelineDeckLite", "WebView2");

    static bool relaunch;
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
    bool hardware;
    readonly string folder;
    readonly Dictionary<string, Tile> tiles = new();
    CoreWebView2Environment env = null!;
    JsonObject state = null!;
    static bool SystemEnglish => System.Globalization.CultureInfo.CurrentUICulture.TwoLetterISOLanguageName != "ja";
    static bool UseEnglish(string? language) => language == "en" || language == "system" && SystemEnglish;
    bool English => UseEnglish((string?)state["prefs"]?["language"]);
    static JsonArray? demoPosts;
    Links? browsers;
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
        this.hardware = hardware;
        this.perf = perf;
        this.fixtures = fixtures;
        this.folder = folder;
        hosts.Add(this);
    }

    // A soft limit lets same-site tiles share a renderer without overriding site isolation.
    // The first column navigates before the other controllers exist, so the limit alone
    // leaves it in a renderer of its own. One process per site brings it back together.
    static CoreWebView2EnvironmentOptions CreateOptions() => new()
    {
        AreBrowserExtensionsEnabled = true
    };

    Windows.Foundation.IAsyncOperation<CoreWebView2Environment> CreateEnvironment(CoreWebView2EnvironmentOptions options, string root)
    {
        options.AdditionalBrowserArguments = "--renderer-process-limit=2 --process-per-site" + (hardware ? "" : " --disable-gpu");
        return CoreWebView2Environment.CreateWithOptionsAsync(null, BrowserFolder(root), options);
    }

    void ShowWindow()
    {
        WatchDisplay();
        window.Title = "TimelineDeck Air";
        window.ResizeClient(new SizeInt32(StartWidth, StartHeight));
        // AppWindow's size calculation includes the system caption even
        // though WM_NCCALCSIZE has assigned that space to the client.
        var client = window.ClientSize;
        if (client.Width != StartWidth || client.Height != StartHeight)
            window.Resize(new SizeInt32(window.Size.Width + StartWidth - client.Width,
                window.Size.Height + StartHeight - client.Height));
        if (this == Root)
        {
            if (restoring is { Length: > 0 } && positions?.Get(restoring[0]) is { } saved)
            {
                window.MoveAndResize(Physical(Positions.Fit(saved.Bounds, WorkAreas())));
                if (saved.Maximized) presenter.Maximize();
                initialBoundsRestored = true;
            }
            ShowStart();
        }
        if (perf || StartTest)
        {
            window.Move(new PointInt32(0, 0));
            presenter.IsAlwaysOnTop = true;
        }
        WatchWindows();
        if ((!fixtures && !AccountTest && !StorageTest) || args.Contains("--verify")) WatchVisibility();
        window.Destroying += (_, _) =>
        {
            closed = true;
            startView?.Close();
            shellReady.TrySetResult();
            firstNavigated.TrySetResult();
            fourFrames.TrySetResult();
            ReleaseFirstColumn();
            outline?.Dispose();
            tray?.Dispose();
            if (this == Root)
                foreach (var child in hosts.Skip(1).ToArray()) child.window.Destroy();
            ClearTiles();
            // Release the host message subscription before WebView2 tears down its channel.
            if (ui != null)
            {
                if (Shell != null) Shell.WebMessageReceived -= Receive;
                ui.Close();
            }
            if (this != Root) { hosts.Remove(this); return; }
            accountLock?.Dispose();
            DispatcherQueue.GetForCurrentThread().EnqueueEventLoopExit();
        };
        if (panel == null) window.Show();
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
            ReadStorage();
            ReadUpdateMode();
            SelectInitialWindow();
            hardware = UsesHardware(startup);
            if (!fixtures) await WaitForOldBrowser();
            Mark("read");
            var environment = options == null ? null : CreateEnvironment(await options, paths.profile);
            var initial = !perf && fixtures ? (args.Contains("--columns=24") ? "24" : "4") : "demo";
            // Discover installed browsers and Edge profiles off the UI thread while WebView2 starts.
            var data = Task.Run(() => (ReadDeck(initial), fixtures ? null : new Links(folder)));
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
            env = await (environment ?? CreateEnvironment(CreateOptions(), paths.profile));
            if (closed) return;
            Mark("environment");
            var parent = TileWindow.Parent(Handle);
            var probe = perf && args.Contains("--controller");
            var traceStorage = (StartTest || args.Contains("--storage-perf")) && args.Contains("--trace");
            var origin = probe || traceStorage ? DateTime.UtcNow : default;
            Mark("request");
            bool cached = environment != null && startup != null && !AccountTest && File.Exists(LayoutFile) &&
                (!StorageTest || StartTest && args.Contains("--priority"));
            if (cached)
            {
                ShowWindow();
                if (CanCache)
                {
                    sessions = env;
                    WarmFirstColumn();
                }
                if (await ReadLayout() is { } layout)
                {
                    await PrioritizeTiles(layout);
                }
                if (closed) return;
            }
            Mark("shellRequest");
            var controller = env.CreateCoreWebView2ControllerAsync(parent);
            Mark("pending");
            // The shell needs only its own environment. Prepare a separate session
            // directory while its controller starts, before any guest can attach.
            var sessionEnvironment = string.Equals(paths.session, paths.profile, StringComparison.OrdinalIgnoreCase)
                ? null : CreateEnvironment(CreateOptions(), paths.session);

            // With one data folder the tiles can open alongside the shell.
            if (sessionEnvironment == null) sessions = env;
            if (environment != null && !cached) ShowWindow();
            if (sessions != null && earlyLayout == null && firstColumn == null) WarmFirstColumn();
            ui = await controller;
            Mark("controller");
            if (closed) { ui.Close(); return; }
            if (StartTest && traceStorage && args.Contains("--sql-io")) pendingIo = SampleSqlIo();
            SignalControllerReady();
            if (sessionEnvironment != null)
            {
                sessions = await sessionEnvironment;
                if (closed) return;
                WarmFirstColumn();
            }
            await SetupShell();
            (var model, browsers) = await data;
            if (closed) return;
            await Load(model);
            if (closed) return;
            await HandOver();
            if (closed) return;
            ReleaseFirstColumn();
            await RestoreWindows();
            if (!fixtures && !AccountTest && !StorageTest) _ = CheckAddons();
            if (Automatic) _ = CheckUpdates();
            if (traceStorage)
            {
                // Sample after paint. Keep the first process of each kind on the host timeline.
                foreach (var start in ProcessStarts(origin))
                    stages.TryAdd("start" + start.kind, stages["request"] + start.ms);
            }
            Log("ready", ("width", Width), ("height", Height), ("stages", stages));
            Log("environment", ("runtime", env.BrowserVersionString), ("scale", Scale), ("hardware", hardware));
            if (StorageTest)
            {
                await VerifyStorage();
                if (!closed && !restarting) window.Destroy();
            }
            else if (AccountTest)
            {
                if (ReleaseTest) await VerifyRelease();
                else await VerifyAccounts();
                if (!closed && !restarting) window.Destroy();
            }
            else if (perf)
            {
                if (probe) await MeasureController(origin);
                else if (args.Contains("--gpu-comparison") || args.Contains("--frames")) await MeasureFrames();
                else if (args.Contains("--graphics")) await CheckGraphics();
                else if (args.Contains("--layers")) await MeasureLayer("ui");
                else if (args.Contains("--verify") && args.Contains("--timers")) await VerifyTiming();
                else if (args.Contains("--verify") && args.Contains("--recovery"))
                {
                    fixturePrelude = IgnoreCursor;
                    await VerifyRecovery();
                }
                else if (args.Contains("--verify") && args.Contains("--offscreen")) await VerifyOffscreen();
                else if (args.Contains("--verify")) await Verify();
                else if (!args.Contains("--startup")) await Benchmark();
                window.Destroy();
            }
        }
        // Closing the native toolbar while WebView2 is being created aborts
        // its outstanding controller operation with E_ABORT.
        catch (Exception ex) when (closed && (ex is OperationCanceledException || ex.HResult == unchecked((int)0x80004004))) { }
        catch (Exception ex) { Fail(ex); }
    }

    async Task SetupShell()
    {
        void Resize()
        {
            var size = window.ClientSize;
            ui.Bounds = new Windows.Foundation.Rect(0, 0, size.Width, size.Height);
        }
        void UpdateVisibility()
        {
            if (!perf || args.Contains("--verify"))
                SetVisible(window.IsVisible && !IsIconic(Handle));
        }
        UpdateVisibility();
        window.Changed += (_, change) =>
        {
            if (closed || restarting) return;
            if (change.DidPresenterChange || change.DidSizeChange || change.DidPositionChange) ScheduleSave();
            if ((change.DidPresenterChange || change.DidSizeChange) && Shell != null && captionMaximized != Maximized)
                Emit("signal", new Signal("", "maximized", (captionMaximized = Maximized) ? "1" : "0"));
            if (change.DidSizeChange) Resize();
            if (change.DidPositionChange)
            {
                ui.NotifyParentWindowPositionChanged();
                foreach (var tile in tiles.Values) tile.View.Controller?.NotifyParentWindowPositionChanged();
            }
            UpdateVisibility();
        };
        Resize();
        if (startView == null) EnableShellTransparency();
        ui.IsVisible = true;
        if (startView != null)
        {
            startView.Raise();
            foreach (var tile in tiles.Values) tile.View.Raise();
        }
        Shell = ui.CoreWebView2;
        ui.AcceleratorKeyPressed += (_, e) => FullscreenKey(e);
        if (panel != null)
            Shell.DocumentTitleChanged += (_, _) =>
            {
                if (!closed && Shell.DocumentTitle.Length > 0) window.Title = Shell.DocumentTitle + " Air";
            };
        // Honor the same app-region drag gaps as Electron in the trusted UI only.
        Shell.Settings.IsNonClientRegionSupportEnabled = true;
        Mark("browser");
        if (perf && args.Contains("--layers")) await MeasureLayer("browser");
        Shell.NavigationStarting += (_, a) =>
        {
            a.Cancel = a.Uri != Home;
            if (a.Cancel) return;
            bridge.Reset();
            unopened.Clear();
        };
        Shell.NewWindowRequested += (_, a) => a.Handled = true;
        Shell.WebMessageReceived += Receive;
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
        if (this == Root && earlyLayout == null)
        {
            demoPosts = null;
            ClearTiles();
            (state, pages) = data;
            deck = (string)state["active"]!;
        }
        revision++;
        var done = new TaskCompletionSource<bool>();
        void Loaded(CoreWebView2 sender, CoreWebView2NavigationCompletedEventArgs e) => done.TrySetResult(e.IsSuccess);
        Shell.NavigationCompleted += Loaded;
        Shell.Navigate(Home);
        Mark("navigate");
        if (!await done.Task.WaitAsync(TimeSpan.FromSeconds(15))) throw new Exception("UI navigation failed");
        Shell.NavigationCompleted -= Loaded;
        Mark("document");
        if (this == Root && (args.Contains("--storage-perf") || StoragePhase == "migrated")) await MeasureStorage();
        var selector = panel == null ? ".app" : "#root.panel-window > :first-child";
        await Until("React boot", async () => closed || await Shell.ExecuteScriptAsync($"!!document.querySelector('{selector}')") == "true");
        Mark("react");
    }

    void ClearTiles()
    {
        ClearShared();
        CancelColumnExpiry();
        CloseExtensionPopup();
        foreach (var result in searches.Values.ToArray()) result.Destroy();
        foreach (var tile in tiles.Values)
        {
            tile.CancelMedia();
            tile.Network?.Stop();
            tile.Next?.View.Close();
            tile.View.Close();
        }
        tiles.Clear();
    }

    bool? Topmost => panel != null || Fullscreen || fixtures || StartTest ? null : (GetWindowLongW(Handle, -20) & 8) != 0;
    object Snapshot() => new DeckSnapshot(state, revision, OpenIds(), Topmost);
    void Send(object message) => Shell.PostWebMessageAsString(LiteJson.Encode(message));
    void Emit(string name, object payload)
    {
        var message = new Message(name, payload);
        if (earlyLayout != null) deferred.Add(message);
        else Send(message);
    }
    static readonly SemaphoreSlim changes = new(1);
    readonly Bridge bridge = new();

    async void Receive(CoreWebView2 sender, CoreWebView2WebMessageReceivedEventArgs e)
    {
        if (closed || restarting || e.Source != Home || sender.Source != Home) return;
        try
        {
            var text = e.TryGetWebMessageAsString();
            if (Bridge.Parse(text) is not JsonObject m) return;
            if ((string?)m["kind"] == "event")
            {
                if (m["name"]?.ToString() == "caption") Caption(m["action"]?.ToString());
                if ((string?)m["name"] == "watchCaptionExit") await WatchCaptionExit(Value(m, "height"));
                if (panel == null && (string?)m["name"] == "drag" && (string?)m["deck"] == deck) Drag(m["point"] as JsonObject);
                if ((string?)m["name"] == "detachSearch") DetachSearch((string?)m["profile"], (string?)m["url"]);
                if ((string?)m["name"] == "postMenu" && m["target"] is JsonObject target)
                    PostMenu((string?)m["tile"] ?? "", null, target);
                if ((string?)m["name"] == "closePanel" && panel != null) Caption("close-window");
                if ((string?)m["name"] == "painted") shellPainted?.Invoke();
                if ((string?)m["name"] == "sync" && m["payload"]?["layout"] is JsonObject layout) ShellLayout(layout);
                if ((string?)m["name"] == "command" && m["payload"] is JsonObject sharedCommand &&
                    sharedPages.Values.Any(group => group.Command(sharedCommand))) return;
                if ((string?)m["name"] == "command" && m["payload"] is JsonObject command &&
                    command["key"]?.ToString() is string key && tiles.TryGetValue(key, out var t) &&
                    (t.Ready || (t.Failed && command["action"]?.ToString() == "reload")) &&
                    (t.Exposed || key == "login"))
                {
                    var action = command["action"]?.ToString();
                    if (t.Web) WebCommand(t, action);
                    else if (action == "reload" && t.Failed) t.Browser.Navigate(t.Url);
                    else if (action == "reload" && !fixtures)
                    {
                        if (t.Config["mode"]?.ToString() == "column" && t.Browser.Source == t.Url && !t.Viewer && !t.Editing)
                        {
                            if (t.Refreshing || t.Deciding || t.Network != null) return;
                            t.Refreshing = true;
                            Replace(key, t, manual: true);
                        }
                        else t.Browser.Reload();
                    }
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
                case "hello":
                    Mark("hello");
                    await RestoreStartup();
                    Mark("validated");
                    result = new Hello(fixtures ? [] : ["storage", "web"]);
                    break;
                case "boot":
                    Mark("boot");
                    result = new BootData(state, revision, OpenIds(), avatars, false, [],
                        new BootInfo(new RuntimeInfo("WebView2", env.BrowserVersionString), version: LiteVersion, arch: LiteArch,
                            english: SystemEnglish, dark: SystemDark,
                            feed: updateSource != Update.Source.Disabled, packageManager: packageCommand == null ? null : "WinGet", browsers: browsers?.Choices(),
                            data: folder, settingsFile: AccountFile, storage: fixtures ? null : paths), warning,
                        captionMaximized = Maximized, firstLogin, panel, demoPosts, Fullscreen, Topmost);
                    firstLogin = false;
                    break;
                case "help" when (string?)p["action"] == "update-status":
                    result = updateStatus;
                    break;
                case "help" when !fixtures:
                    var action = (string?)p["action"];
                    result = action is "updates" or "portable" or "restart" or "package-update" ? await Portable(action!) : Help(action);
                    if (restarting) DispatcherQueue.GetForCurrentThread().TryEnqueue(Root.Quit);
                    if (closed) return;
                    break;
                case "extensions" when !fixtures:
                    try { result = await ManageAddons(p); }
                    catch (Exception ex) { if (!closed) Send(new Failure(id, ex.Message)); return; }
                    break;
                case "downloads" when !fixtures:
                    try { result = await Downloads((string?)p["action"]); }
                    catch (Exception) { if (!closed) Send(new Failure(id, "Download settings failed")); return; }
                    break;
                case "picker" when !fixtures && p["kind"] is JsonValue kind:
                    if (picking) { Send(new Failure(id, "Picker already open")); return; }
                    picking = true;
                    try { result = await Choose((string)kind!); }
                    catch (Exception) { Send(new Failure(id, "File selection failed")); return; }
                    finally { picking = false; }
                    break;
                case "applyStorage" when !fixtures:
                    await changes.WaitAsync();
                    try
                    {
                        result = !picking && !restarting && ApplyStorage(p);
                        if (result is true) restarting = true;
                    }
                    finally { changes.Release(); }
                    break;
                case "change":
                    result = false;
                    await changes.WaitAsync();
                    try
                    {
                        if (!await Apply(p)) break;
                        Publish();
                        if ((string?)p["change"]?["type"] == "add-column" && p["change"]?["column"]?["kind"]?.ToString() == "web")
                            DeckHosts.FirstOrDefault(h => h.deck == deck)?.PrepareWeb((string)p["change"]!["column"]!["id"]!);
                        if (p["change"]?["type"]?.ToString() is "remove-deck" or "remove-column" or "move-to-deck") SaveWindows();
                        result = Snapshot();
                    }
                    finally { changes.Release(); }
                    break;
                case "panel":
                    await changes.WaitAsync();
                    try
                    {
                        if (p["panel"] is JsonObject next) await OpenPanel(next);
                    }
                    finally { changes.Release(); }
                    break;
                case "demo" when p["post"] is JsonObject post:
                    await changes.WaitAsync();
                    try
                    {
                        var script = $"window.liteDemo({post.ToJsonString()},{p["action"]?.ToJsonString() ?? "null"})";
                        if (JsonNode.Parse(await Root.Shell.ExecuteScriptAsync(script)) is JsonArray posts)
                        {
                            demoPosts = posts;
                            foreach (var h in hosts.Where(h => h.Shell != null)) h.Emit("posts", posts);
                        }
                    }
                    finally { changes.Release(); }
                    break;
                case "menu" when p["items"] is JsonArray items:
                    result = await DeckMenu(items);
                    break;
                case "dropTile" when panel == null:
                    await changes.WaitAsync();
                    try { result = await Drop(p); }
                    finally { changes.Release(); }
                    break;
                case "openDeck":
                    await changes.WaitAsync();
                    try
                    {
                        if ((string?)p["id"] is string name && DeckIds().Contains(name)) await OpenDeck(name);
                    }
                    finally { changes.Release(); }
                    break;
                case "navigate":
                    await changes.WaitAsync();
                    try
                    {
                        if ((string?)p["id"] is string target && (panel != null || target != deck) &&
                            state["decks"]!.AsArray().Any(d => (string?)d!["id"] == target))
                        {
                            await NavigateDeck(target);
                        }
                    }
                    finally { changes.Release(); }
                    break;
                case "webAddress" when !fixtures:
                    await changes.WaitAsync();
                    try { result = await WebAddress(p); }
                    finally { changes.Release(); }
                    break;
                case "link":
                    result = await OpenLink((string)p["url"]!, (string?)p["profile"],
                        Preferred((string?)p["tile"], (bool?)p["shift"] == true));
                    break;
                default: Send(new Failure(id, "Unsupported method")); return;
            }
            if (closed) return;
            Send(new Response(id, result));
            if (method == "boot") Mark("sent");
            if (method == "applyStorage" && result is true)
            {
                DispatcherQueue.GetForCurrentThread().TryEnqueue(RestartAfterStorage);
            }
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
