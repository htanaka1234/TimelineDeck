using Microsoft.Web.WebView2.Core;
using System.Text.Json.Nodes;
using Windows.Foundation;
using System.Runtime.InteropServices;

namespace TimelineDeck.Lite;

sealed partial class Program
{
    sealed class Tile(nint parent, string url, string profile, Tile? original = null)
    {
        public Program Owner = null!;
        public readonly Bridge Document = new("guest");
        public MediaTransfer? Transfer;
        public bool Viewer;
        public string? HeadButtons;
        public string? LastEdge;
        public long LastEdgeAt;
        public long? LastRendererFailure;

        public void CancelMedia()
        {
            if (Transfer != null) _ = Transfer.Close();
            Transfer = null;
        }
        public readonly string Profile = profile;
        public string Url = url;
        public bool Web { get; init; }
        public string? WebRequest;
        public long? DownloadInput;
        public string? Counter;
        public int Blocked;
        public CoreWebView2DevToolsProtocolEventReceiver? BlockEvents;
        public int? TabId;
        public readonly TileWindow View = new(parent);
        public readonly List<long> Requests = new();
        public JsonObject Config = new();
        public bool Exposed, Covered, Editing, Ready, Suspended, Changing;
        static int nextSender;
        public readonly int Sender = original?.Sender ?? ++nextSender;
        public Tile? Original = original, Next;
        public bool Loaded, Rendered, Failed;
        public bool Manual { get; init; }
        public string? Failure;
        public bool Light, LoadingWords, WordsReady;
        public bool NeedsWords => Config["prefs"] is JsonObject prefs &&
            (prefs["blockedWords"] is JsonArray { Count: > 0 } || prefs["allowedWords"] is JsonArray { Count: > 0 });
        public ulong Navigation;
        public long LastTick, Deadline;
        public NetworkWait? Network;
        public int SuspendVersion, Version, Unread;
        public bool Pointed, Deciding, Refreshing;
        public string? Action;
        public string? Previous;
        public JsonArray? Heads;
        public int? Number, LastNumber;
        public double Zoom = 1;
        public CoreWebView2 Browser = null!;
        public void Send(object data) => Browser.PostWebMessageAsString(LiteJson.Encode(data));
        public void Notify(string name, params object?[] args) => Send(new Message(name, new Arguments(args)));
    }

    static double Value(JsonNode n, string key) => (double)n[key]!;
    void CloseTile(string key)
    {
        if (!tiles.Remove(key, out var tile)) return;
        tile.CancelMedia();
        StopLookups(tile);
        if (!tile.Web) _ = Evaluate(tile, "close");
        tile.Network?.Stop();
        if (extensionPopupTarget == tile) CloseExtensionPopup();
        tile.Next?.View.Close();
        tile.View.Close();
    }

    // Columns whose page waits until the tile first scrolls into view.
    readonly HashSet<string> unopened = [];
    bool openAll;

    bool NeverShown(JsonObject mount, JsonObject layout) => !openAll && (string?)mount["mode"] == "column" &&
        (mount["box"] is not JsonObject box || VisibleClip(box, layout) == null);

    Rect? VisibleClip(JsonObject box, JsonObject layout)
    {
        var clip = box["clip"] ?? box;
        var left = Math.Max(Value(layout, "left"), Value(clip, "x"));
        var top = Math.Max(0, Value(clip, "y"));
        var right = Math.Min(Width, Value(clip, "x") + Value(clip, "width"));
        var bottom = Math.Min(Height, Value(clip, "y") + Value(clip, "height"));
        return right > left && bottom > top ? new Rect(left, top, right - left, bottom - top) : null;
    }

    void Sync(JsonObject layout)
    {
        if (parked || (string?)layout["deck"] != deck || layout["mounts"] is not JsonArray mounts) return;
        var activeDeck = state["decks"]!.AsArray().FirstOrDefault(d => (string?)d!["id"] == deck);
        if (activeDeck == null) return;
        var columns = activeDeck["columns"]!.AsArray().ToDictionary(c => (string)c!["id"]!);
        bool searchOpen = panel == null && (PanelWindow(PanelKey("search")) != null ||
            mounts.OfType<JsonObject>().Any(m => (string?)m["mode"] == "search"));
        bool prioritizeFour = firstColumn != null && CanCache && FourColumns(layout);
        var watched = columns.Values.Where(c => (string?)c!["kind"] == "notifications")
            .Select(c => (string?)c!["profile"]).ToHashSet();
        var active = new HashSet<string>();
        var grouped = SyncShared(layout, mounts, columns, searchOpen);
        active.UnionWith(grouped);
        foreach (var mount in mounts.OfType<JsonObject>())
        {
            if ((string?)mount["key"] is not string key || (string?)mount["profile"] is not string profile ||
                (string?)mount["url"] is not string url) continue;
            if (grouped.Contains(key) || key == departing || (fixtures && !pages.ContainsKey(key))) continue;
            bool web = (string?)mount["mode"] == "web";
            bool knownProfile = (web && profile == "") || Registered(profile);
            if (panel != null && !panels.Active) continue;
            if (!panels.Matches(mount, state) && (panel != null || !knownProfile ||
                !columns.TryGetValue(key, out var col) || col == null || !Bridge.Matches(mount, col))) continue;
            if(!web && mount["sharedPath"]?.ToString() is string path &&
                fallbackSearch.TryGetValue((profile,key,path),out var searchUrl)) url=searchUrl;
            active.Add(key);
            if (tiles.TryGetValue(key, out var old) && (old.Profile != profile || old.Web != web || (!web && old.Url != url))) CloseTile(key);
            if (web && (url == "" || StorageTest || (AccountTest && !LocalWeb(url))))
            {
                CloseTile(key);
                continue;
            }
            bool added = !tiles.TryGetValue(key, out var tile);
            if (tile == null && NeverShown(mount, layout) && firstColumn?.Id != key)
            {
                // The shell must not animate a spinner for a page nobody asked for yet.
                if (unopened.Add(key)) Emit("signal", new Signal(key, "loading", "0", profile));
                continue;
            }
            unopened.Remove(key);
            if (tile == null)
            {
                if (!web && firstColumn is { } first && first.Id == key && first.Tile.Url == url &&
                    first.Tile.Profile == profile && first.Validated.Task.IsCompletedSuccessfully)
                    tile = first.Tile;
                else tile = new Tile(Handle, url, profile) { Web = web };
                tiles.Add(key, tile);
            }
            tile.Config = mount.DeepClone().AsObject();
            tile.Config["url"] = url;
            if (web)
            {
                tile.Config["blockNewWindows"] = columns[key]!["blockNewWindows"]?.DeepClone();
                if (tile.Ready && tile.Previous != deck) ReportWeb(key, tile);
                tile.Url = url;
            }
            tile.Config.Remove("box");
            tile.Config.Remove("tileNumber");
            if (!web)
            {
                var prefs = state["prefs"]!.DeepClone().AsObject();
                var selected = mount["mode"]?.ToString() == "column" && mount["display"]?["wordIds"] is JsonArray ids
                    ? ids.Select(id => id!.ToString()).ToHashSet() : null;
                foreach (var field in new[] { "blockedWords", "allowedWords" })
                {
                    if (selected is not { Count: > 0 }) prefs.Remove(field);
                    else if (prefs[field] is JsonArray rules)
                        for (int i = rules.Count - 1; i >= 0; i--)
                            if (!selected.Contains(rules[i]!["id"]!.ToString())) rules.RemoveAt(i);
                }
                tile.Config["prefs"] = prefs;
                tile.Config["en"] = (bool)layout["en"]!;
                foreach (var flag in new[] { "initial", "staging" }) tile.Config[flag] = false;
                tile.Config["busy"] = searchOpen && (string?)mount["mode"] == "column";
                tile.Config["watchNotifications"] = watched.Contains(profile);
            }
            tile.Exposed = false;
            if (mount["box"] is JsonObject b)
            {
                var clip = VisibleClip(b, layout);
                tile.Exposed = clip != null;
                if (clip is { } area) tile.View.Place(
                    new Rect(Value(b, "x"), Value(b, "y"), Value(b, "width"), Value(b, "height")), area, Scale);
            }
            if (added && firstColumn?.Tile != tile) Attach(key, tile, prioritizeFour: prioritizeFour);
            tile.Number = (int?)mount["tileNumber"];
            Configure(tile);
        }
        ReleaseFirstColumn();
        unopened.IntersectWith(active);
        // A stale panel layout must not hide or replace the current views.
        if (mounts.Count > 0 && active.Count == 0 && (panels.Active ||
            mounts.OfType<JsonObject>().Any(m => m["mode"]?.ToString() is "login" or "search" or "compose"))) return;
        foreach (var (id, t) in tiles.ToArray())
        {
            if (active.Contains(id)) continue;
            if (!columns.ContainsKey(id)) CloseTile(id);
            else { t.Exposed = false; Configure(t); }
        }
    }

    bool windowVisible = true, displayOff;

    void SetVisible(bool visible)
    {
        windowVisible = visible;
        visible &= !displayOff && !sessionLocked && !sleeping;
        foreach (var result in searches.Keys) Configure(result);
        if (hidden == !visible) return;
        hidden = !visible;
        foreach (var page in sharedPages.Values) page.Visibility();
        if (visible && !perf && !AccountTest && !StorageTest) ScanVisibility();
        foreach (var tile in tiles.Values)
            if (tile.Exposed) Configure(tile);
    }

    void Configure(Tile t)
    {
        if (!t.Ready) return;
        if (t.Transfer != null && (bool?)state["prefs"]?["download"] != true) t.CancelMedia();
        bool show = t.Exposed && !t.Covered &&
            (searches.ContainsKey(t) ? !displayOff && !sessionLocked && !sleeping : !hidden);
        if (t.Next is { } next)
        {
            if (!CanReplace(t)) FinishRefresh(t);
            else next.View.StageBehind(t.View);
        }
        if (show && t.Changing) { t.SuspendVersion++; t.Changing = false; }
        t.Config["visible"] = show;
        ConfigureLookups(t, show);
        t.Config["paused"] = !show;
        t.View.Show(show);
        if (t.Changing && !show) return;
        if (show && t.Suspended)
        {
            t.LastTick = Environment.TickCount64;
            t.Browser.Resume();
            t.Suspended = false;
        }
        if (t.Web)
        {
            if (t.Config["mode"]?.ToString() == "web" && t.WebRequest != t.Url)
            {
                t.WebRequest = t.Url;
                t.Browser.Navigate(t.Url);
            }
            if (!show && !t.Suspended) Suspend(t);
            return;
        }
        // Never advance Previous until the document actually receives its config.
        if (t.Light && !t.WordsReady && t.NeedsWords)
        {
            if (!t.LoadingWords) LoadWords(t);
            return;
        }
        var data = t.Config.ToJsonString();
        if (data != t.Previous)
        {
            if (!show && t.Previous != null)
            {
                if (t.Refreshing) t.Notify("command", "refresh-cancel");
                _ = Evaluate(t, "pause");
            }
            t.Notify("config", t.Config);
            t.Previous = data;
            ApplyZoom(t);
        }
        if (show && t.LastNumber != t.Number)
        {
            t.LastNumber = t.Number;
            t.Notify("tile-number", t.Number.HasValue ? new object[] { t.Number.Value } : Array.Empty<object>());
        }
        if (!show && !warmComposer && !t.Suspended && !t.Editing && !searches.ContainsKey(t)) Suspend(t);
    }

    void ApplyZoom(Tile t)
    {
        t.Browser.Settings.IsZoomControlEnabled = false;
        var zoom = ((double?)state["prefs"]!["pageZoom"] ?? 100) / 100;
        if (t.Zoom == zoom) return;
        t.Zoom = zoom;
        _ = t.Browser.ExecuteScriptAsync("document.documentElement.style.zoom=" + LiteJson.Encode(zoom));
    }

    async void Suspend(Tile t)
    {
        t.Changing = true;
        int version = ++t.SuspendVersion;
        try
        {
            await Task.Delay(3000);
            if (closed || !tiles.ContainsValue(t) || version != t.SuspendVersion) return;
            if (!t.Editing && (hidden || !t.Exposed || t.Covered))
            {
                // Visibility changes may still be pending.
                try { t.Suspended = await t.Browser.TrySuspendAsync(); }
                catch (COMException e) when (e.HResult == unchecked((int)0x8007139F)) { }
                if (closed || !tiles.ContainsValue(t)) return;
            }
            if (version == t.SuspendVersion) t.Changing = false;
            Configure(t);
        }
        catch (Exception ex) { if (!closed && tiles.ContainsValue(t)) Fail(ex); }
    }

    static bool IsGuestUrl(string url) => Uri.TryCreate(url, UriKind.Absolute, out var uri) &&
        uri.Scheme == "https" && uri.IsDefaultPort && uri.UserInfo.Length == 0 && uri.Host is "x.com" or "twitter.com";

    void ServeTimeline(CoreWebView2 browser, Tile t, string html)
    {
        browser.AddWebResourceRequestedFilter("*", CoreWebView2WebResourceContext.All);
        browser.WebResourceRequested += (_, a) =>
        {
            var url = new Uri(a.Request.Uri);
            if (url.AbsolutePath == "/i/api/graphql/slow/HomeLatestTimeline")
            {
                ServeSlow(t, a);
                return;
            }
            if (url.AbsolutePath == "/i/api/graphql/empty/SearchTimeline")
            {
                a.Response = env.CreateWebResourceResponse(new MemoryStream([123, 125]).AsRandomAccessStream(),
                    200, "OK", "Content-Type: application/json");
                return;
            }
            if (url.AbsolutePath == "/i/api/graphql/test/SearchTimeline")
            {
                var reset = DateTimeOffset.UtcNow.ToUnixTimeSeconds() + 60;
                a.Response = env.CreateWebResourceResponse(new MemoryStream([123, 125]).AsRandomAccessStream(),
                    200, "OK", $"Content-Type: application/json\r\nx-rate-limit-limit: 5\r\nx-rate-limit-remaining: 3\r\nx-rate-limit-reset: {reset}");
                return;
            }
            bool update = url.GetLeftPart(UriPartial.Path) == "https://x.com/fixture/refresh" && a.Request.Method == "GET";
            bool page = a.Request.Uri == t.Url && html.Length > 0;
            if (update && long.TryParse(a.Request.Headers.GetHeader("X-Fixture-Start"), out var start)) t.Requests.Add(start);
            var body = page ? html : update ? "Update " + t.Requests.Count : "";
            var stream = new MemoryStream(System.Text.Encoding.UTF8.GetBytes(body)).AsRandomAccessStream();
            a.Response = env.CreateWebResourceResponse(stream, page || update ? 200 : 404, page || update ? "OK" : "Not Found",
                "Content-Type: " + (page ? "text/html" : "text/plain") + "; charset=utf-8");
        };
        bool started = false;
        browser.NavigationStarting += (_, a) =>
        {
            a.Cancel = a.Uri != t.Url || (started && t.Url != "https://x.com/notifications");
            if (!a.Cancel) started = true;
        };
    }

    Task<string>? guestSource;
    Task<string>? lightSource, wordsSource;

    async void LoadWords(Tile t)
    {
        var navigation = t.Navigation;
        bool Current() => t.Ready && t.Navigation == navigation && !t.Owner.closed && t.Owner.tiles.ContainsValue(t);
        t.LoadingWords = true;
        try
        {
            var code = await (wordsSource ??= File.ReadAllTextAsync(Path.Combine(Assets, "words.js")));
            if (!Current()) return;
            var result = await t.Browser.ExecuteScriptAsync(code + "\n;typeof globalThis.__liteWordEngine?.compile === 'function'");
            if (!Current()) return;
            t.WordsReady = result == "true";
        }
        catch (Exception ex) when (ex is COMException or IOException or UnauthorizedAccessException or InvalidOperationException)
        {
            if (!Current()) return;
            wordsSource = null;
        }
        finally
        {
            if (t.Navigation == navigation) t.LoadingWords = false;
        }
        if (!Current()) return;
        if (t.WordsReady) t.Owner.Configure(t);
        else t.Owner.Emit("signal", new Signal((string)t.Config["key"]!, "reloadFailed", "words", t.Profile));
    }

    static Task<string>? timelineGate;

    async Task InstallGuest(CoreWebView2 browser, Task<string> source, bool column)
    {
        var gate = column && !fixtures && !AccountTest && !StorageTest
            ? await (timelineGate ??= File.ReadAllTextAsync(Path.Combine(Assets, "fallback.js"))) : "";
        var script = await source;
        var probe = AccountTest && (args.Contains("--media-perf") || args.Contains("--media")) ? "window.liteMediaProbe=true;" : "";
        await browser.AddScriptToExecuteOnDocumentCreatedAsync(fixturePrelude + probe + gate + "\n;" + script + (StartTest || earlyLayout != null ? FrameProbe : ""));
    }

    // A renderer exit leaves the controller alive, but the guest can no longer
    // acknowledge a refresh. Navigate from the host after the WebView callback.
    void RecoverColumn(string id, Tile tile)
    {
        if (closed || restarting || tiles.GetValueOrDefault(id) != tile ||
            tile.Config["mode"]?.ToString() != "column") return;
        var now = Environment.TickCount64;
        bool repeat = tile.LastRendererFailure is long last && now - last < 30000;
        tile.LastRendererFailure = now;
        tile.Ready = false;
        tile.Failed = true;
        tile.Version++;
        var navigation = tile.Navigation;
        Microsoft.UI.Dispatching.DispatcherQueue.GetForCurrentThread().TryEnqueue(() =>
        {
            if (closed || restarting || tiles.GetValueOrDefault(id) != tile ||
                tile.Navigation != navigation || !tile.Failed || !Registered(tile.Profile)) return;
            FinishRefresh(tile);
            StopLookups(tile);
            tile.CancelMedia();
            if (!repeat)
            {
                try { tile.Browser.Navigate(tile.Url); return; }
                catch (Exception ex) when (ex is COMException or InvalidOperationException) { }
            }
            tile.View.Show(false);
            Emit("signal", new Signal(id, "error", "RenderProcessExited", tile.Profile));
        });
    }

    async void Attach(string id, Tile t, FirstColumn? first = null, bool prioritizeFour = false)
    {
        t.Owner = this;
        bool Current() => !t.Owner.closed && (t.Owner.searches.ContainsKey(t) || t.Owner.firstColumn?.Tile == t ||
            (t.Owner.tiles.TryGetValue(id, out var front) && (front == t || front.Next == t)));
        try
        {
            int index = StartTest ? ++startupTiles : 0;
            MarkTile(index, "Queued");
            var profile = t.Web && t.Profile == "" ? "web:" + scope : scope + t.Profile;
            // Read once while waiting for the first paint. A staged replacement
            // or an already-filtered column needs the complete guest immediately.
            t.Light = !t.Web && first == null && t.Original == null && (string?)t.Config["mode"] == "column" &&
                !t.NeedsWords && !(StartTest && args.Contains("--full-guest"));
            if (t.Light)
            {
                lightSource ??= File.ReadAllTextAsync(Path.Combine(Assets, "guest-light.js"));
                MarkTile(index, "Light");
            }
            // In a verified four-column layout start the remaining controllers
            // together, including when the first layout comes from React.
            Task? navigateAfter = null;
            if (first == null && !prioritizeFour && firstColumn is { } lead)
            {
                navigateAfter = lead.Turn;
                if (t.Light && t.Profile == lead.Tile.Profile && !(StartTest && args.Contains("--defer-controllers")))
                    await lead.Prepare;
                else await navigateAfter;
                if (!Current()) return;
            }
            MarkTile(index, "Request");
            await t.View.InitializeAsync(sessions, fixtures ? null : profile,
                first != null || t.Web || (string?)t.Config["mode"] == "column"
                    ? (h, msg, w, l, _, _) => t.Owner.TileInput(id, t, h, msg, w, l)
                    : null);
            MarkTile(index, "Controller");
            if (!Current()) return;
            var browser = t.Browser = t.View.Controller!.CoreWebView2;
            if (!fixtures && t.Web)
            {
                await AttachAddons(t.Profile == "" ? Extensions.WebProfile : t.Profile, browser.Profile);
                if (!Current()) return;
            }
            t.View.Controller.AcceleratorKeyPressed += (_, e) =>
            {
                t.Owner.TileQuitKey(e);
                if (!t.Owner.searches.ContainsKey(t)) t.Owner.FullscreenKey(e);
            };
            if (first != null)
            {
                Mark("firstController");
                if (earlyLayout?["mounts"]?[0] is JsonObject mount && mount["key"]?.ToString() == id &&
                    mount["display"]?["wordIds"] is not JsonArray { Count: > 0 } && !(StartTest && args.Contains("--full-guest")))
                {
                    t.Light = true;
                    lightSource ??= File.ReadAllTextAsync(Path.Combine(Assets, "guest-light.js"));
                    MarkTile(index, "Light");
                }
                browser.ContentLoading += (_, e) =>
                {
                    if (e.NavigationId != t.Navigation || first.DocumentStarted) return;
                    first.DocumentStarted = true;
                    MarkTile(index, "Content");
                };
            }
            if (t.Web)
            {
                AttachWeb(id, t, Current);
                return;
            }
            browser.DownloadStarting += (_, e) => e.Cancel = true;
            browser.PermissionRequested += (_, e) => e.State = CoreWebView2PermissionState.Deny;
            MarkTile(index, "Install");
            if (t.Original != null) t.View.StageBehind(t.Original.View);
            browser.ProcessFailed += (_, e) =>
            {
                if (t.Original != null) t.Failed = true;
                else if (e.ProcessFailedKind == CoreWebView2ProcessFailedKind.RenderProcessExited)
                    t.Owner.RecoverColumn(id, t);
            };
            if (!fixtures) browser.AddWebResourceRequestedFilter("https://*/graphql/*", CoreWebView2WebResourceContext.All);
            browser.WebResourceRequested += (sender, e) =>
            {
                if (index > 0 && e.ResourceContext == CoreWebView2WebResourceContext.Document)
                {
                    MarkTile(index, "Resource");
                    if (index == 1 && args.Contains("--hold-first")) HoldFirstDocument(e);
                }
                if (!Current() || t.Original != null || (string?)t.Config["mode"] != "column" ||
                    !Uri.TryCreate(e.Request.Uri, UriKind.Absolute, out var uri) ||
                    !uri.AbsolutePath.Contains("/graphql/", StringComparison.Ordinal)) return;
                _ = t.Owner.Evaluate(t, "started", new JsonObject {
                    ["path"] = uri.GetLeftPart(UriPartial.Path), ["method"] = e.Request.Method
                });
            };
            // The first column starts before its settings arrive.
            var watching = first != null || (string?)t.Config["mode"] == "column"
                ? WatchNetwork(browser, data => { if (Current()) t.Owner.ObserveResponse(t, data); })
                : Task.CompletedTask;
            var source = t.Light ? lightSource! : guestSource ??= File.ReadAllTextAsync(Path.Combine(Assets, "guest.js"));
            var installed = InstallGuest(browser, source, first != null || t.Config["mode"]?.ToString() == "column");
            browser.NavigationStarting += (_, a) =>
            {
                if (!Current() || !IsGuestUrl(a.Uri)) return;
                MarkTile(index, "Starting");
                t.LastTick = Environment.TickCount64;
                t.Zoom = 1;
                t.HeadButtons = null;
                t.CancelMedia();
                t.Document.Reset();
                if (t.Viewer) t.Owner.Expand(id, t, false);
                t.Navigation = a.NavigationId;
                if (t.Failed && t.Original == null)
                {
                    t.Failed = false;
                    t.Owner.Emit("signal", new Signal(id, "error", "", t.Profile));
                }
                t.LoadingWords = t.WordsReady = false;
                t.Loaded = t.Rendered = false;
                t.Owner.StopLookups(t);
                t.Version++;
                t.Ready = t.Deciding = t.Pointed = t.Editing = false;
                t.Owner.FinishRefresh(t);
                t.Previous = null;
                t.LastNumber = null;
            };
            if (fixtures) ServeTimeline(browser, t, pages[id]);
            else
            {
                if (AccountTest || StorageTest) ServeAccountFixture(browser);
                browser.NavigationStarting += (sender, a) =>
                {
                    a.Cancel = !IsGuestUrl(a.Uri);
                    if (a.Cancel)
                    {
                        if (Current() && t.Exposed && a.IsUserInitiated && !a.IsRedirected && !AccountTest && !StorageTest && t.Owner.Registered(t.Profile))
                            _ = t.Owner.OpenLink(a.Uri, t.Profile, Preferred(id, GetKeyState(16) < 0), t);
                    }
                };
                bool composing = false;
                browser.SourceChanged += (_, _) =>
                {
                    if (Current() && !t.Owner.searches.ContainsKey(t) && t.Original == null && IsGuestUrl(browser.Source))
                    {
                        t.Owner.Emit("signal", new Signal(id, "location", browser.Source, t.Profile));
                        if (id != "compose") return;
                        var path = new Uri(browser.Source).AbsolutePath;
                        if (path is "/compose/post" or "/compose/tweet") composing = true;
                        else if (composing && !path.StartsWith("/i/flow/", StringComparison.Ordinal))
                        {
                            composing = false;
                            if (!t.Owner.warmComposer)
                                t.Owner.Emit("signal", new Signal(id, "close", "", t.Profile));
                        }
                    }
                };
            }
            browser.NewWindowRequested += (sender, a) =>
            {
                a.Handled = true;
                if (Current() && t.Exposed && a.IsUserInitiated && !fixtures && !AccountTest && !StorageTest && t.Owner.Registered(t.Profile))
                    _ = t.Owner.OpenLink(a.Uri, t.Profile, Preferred(id, GetKeyState(16) < 0), t);
            };
            // Child windows cover React visually, but the shell still animates underneath.
            browser.NavigationCompleted += (_, a) =>
            {
                if (!Current() || t.Navigation != a.NavigationId) return;
                if (t.Original != null)
                {
                    t.Loaded = a.IsSuccess && a.HttpStatusCode is >= 200 and < 400 && IsGuestUrl(browser.Source);
                    t.Failed = !t.Loaded;
                    if (t.Failed) t.Failure = NavigationFailure(a);
                    return;
                }
                if ((id == "login" || t.Config["mode"]?.ToString() == "column") && (!a.IsSuccess || a.HttpStatusCode >= 400) &&
                    a.WebErrorStatus != CoreWebView2WebErrorStatus.OperationCanceled)
                {
                    t.Failed = true;
                    t.Ready = false;
                    t.View.Show(false);
                    first?.Continue();
                    t.Owner.Emit("signal", new Signal(id, "error", NavigationFailure(a), t.Profile));
                    return;
                }
                if (a.IsSuccess && !t.Owner.searches.ContainsKey(t) && IsGuestUrl(browser.Source))
                {
                    t.Owner.Emit("signal", new Signal(id, "loading", "0"));
                    if (t.Config["mode"]?.ToString() == "column" && a.HttpStatusCode is >= 200 and < 400)
                        t.Owner.Emit("signal", new Signal(id, "reloadSucceeded", "", t.Profile));
                }
            };
            browser.WebMessageReceived += async (sender, a) =>
            {
                if (!Current() || t.Failed || a.Source != browser.Source || !IsGuestUrl(a.Source)) return;
                string text;
                try { text = a.TryGetWebMessageAsString(); }
                catch (Exception ex) when (ex is ArgumentException or COMException) { return; }
                if (Bridge.Parse(text) is not JsonObject msg) return;
                if (!t.Ready && msg["kind"]?.ToString() == "request" && msg["method"]?.ToString() == "hello" && msg["params"] is JsonObject hello &&
                    hello["role"]?.ToString() == "guest" && msg["id"] is JsonValue request && request.TryGetValue<string>(out var requestId))
                {
                    MarkTile(index, "Hello");
                    if (first != null && !first.Placed.Task.IsCompleted)
                    {
                        var navigation = t.Navigation;
                        await first.Placed.Task;
                        if (!Current() || t.Navigation != navigation) return;
                    }
                    if (!t.Document.Accept(requestId, "hello", hello, "")) return;
                    var mode = (string?)t.Config["mode"];
                    string[] capabilities = mode == "column" ? ["pageRates", "saveMedia"] :
                        mode == "search" ? ["saveMedia"] : [];
                    t.Send(new Response(requestId, new Hello(capabilities)));
                    t.Ready = true;
                    MarkTile(index, "Ready");
                    first?.Continue();
                    if (t.Original != null)
                    {
                        t.Owner.ApplyZoom(t);
                        t.Notify("config", t.Config);
                    }
                    else
                    {
                        t.Owner.Configure(t);
                        if (t.Heads != null) t.Notify("heads", t.Heads);
                    }
                }
                if (t.Original != null)
                {
                    if (t.Ready && msg["name"]?.ToString() == "guest" && msg["payload"] is JsonObject frame &&
                        frame["type"]?.ToString() == "rendered") t.Rendered = frame["value"]?.ToString() == "1";
                    return;
                }
                if (t.Ready && t.Owner.HandleMedia(t, msg)) return;
                if (t.Owner.searches.TryGetValue(t, out var result))
                {
                    if (t.Ready && msg["name"]?.ToString() == "guest" && msg["payload"] is JsonObject signal)
                    {
                        if (signal["type"]?.ToString() == "post-menu" && signal["value"] is JsonObject menu)
                            t.Owner.PostMenu(id, t, menu);
                        if (signal["type"]?.ToString() == "key" && signal["value"]?.ToString() == "escape")
                            Microsoft.UI.Dispatching.DispatcherQueue.GetForCurrentThread().TryEnqueue(() =>
                            {
                                if (t.Owner.searches.ContainsKey(t)) result.Destroy();
                            });
                    }
                    return;
                }
                if (t.Ready && msg["name"]?.ToString() == "numbers" && msg["payload"] is JsonValue number && number.TryGetValue<bool>(out var pressed))
                    t.Owner.Emit("signal", new Signal(id, "tile-numbers", pressed ? "1" : "0"));
                bool column = (string?)t.Config["mode"] == "column";
                if (column && t.Ready && msg["name"]?.ToString() == "rate" &&
                    msg["payload"] is JsonObject reading && text.Length <= 1024)
                    t.Owner.RecordTraffic(t, "page", new JsonObject { ["reading"] = reading.DeepClone() });
                if (!t.Ready || msg["name"]?.ToString() != "guest" || msg["payload"] is not JsonObject p) return;
                var type = p["type"]?.ToString();
                if (type == "post-menu" && p["value"] is JsonObject menuTarget && (column || id is "search" or "quick"))
                    t.Owner.PostMenu(id, t, menuTarget);
                if (p["value"] != null && (p["value"] is not JsonValue v || !v.TryGetValue<string>(out _))) return;
                var value = (string?)p["value"];
                if (type == "avatar" && value is { Length: <= 8192 } &&
                    (t.Owner.Registered(t.Profile) || (id == "login" && t.Owner.panels.Pending == t.Profile)))
                    UpdateAvatar(t.Profile, value);
                if (type == "editing")
                {
                    t.Editing = !string.IsNullOrEmpty(value);
                    t.Owner.Configure(t);
                }
                if (column)
                {
                    if (type == "expand" && value is "0" or "1")
                        t.Owner.Expand(id, t, value == "1");
                    t.Owner.LookupSignal(t, type, value);
                    if (type == "head-buttons" && value is "" or "u" or "d" or "ud") t.HeadButtons = value;
                    if (type == "heads" && value is { Length: <= 8192 })
                    {
                        try
                        {
                            if (JsonNode.Parse(value) is JsonArray { Count: <= 4 } heads) t.Heads = heads;
                        }
                        catch (System.Text.Json.JsonException) { }
                    }
                    if (type == "listName" && value is { Length: > 0 and <= 160 } &&
                        new Uri(a.Source).AbsolutePath.TrimEnd('/').Split('/') is ["", "i", "lists", var list] &&
                        list.Length > 0 && list.All(char.IsAsciiDigit))
                        t.Owner.Emit("signal", new Signal(id, type, new JsonObject { ["id"] = list, ["name"] = value }.ToJsonString(), t.Profile));
                    if (type == "prior" && t.Exposed && value != null && IsGuestUrl(value))
                        t.Owner.Emit("signal", new Signal(id, type, value, t.Profile));
                    if (type == "pointed") t.Pointed = value == "1";
                    if (type == "refresh-tick" && value != null)
                    {
                        t.LastTick = Environment.TickCount64;
                        t.Owner.Tick(id, t, value);
                    }
                    if (type is "incremental" or "incremental-dom") t.Owner.RefreshStep(t, type, value);
                    if (type == "notifications-increased" && int.TryParse(value, out int count) && count > 0)
                        foreach (var target in hosts.SelectMany(h => h.tiles.Values))
                            if (!target.Web && target.Profile == t.Profile && new Uri(target.Url).AbsolutePath.StartsWith("/notifications", StringComparison.Ordinal))
                                target.Unread = count;
                }
                if (type == "key" && (!t.Exposed || value is "submit" or "quit")) return;
                if (type is "auto" or "focus" or "key" or "tile-numbers" or "wheel" ||
                    (id == "login" && t.Owner.panels.Pending == t.Profile && type is "auth-options" or "identity"))
                    t.Owner.Emit("signal", new Signal(id, type, value ?? "", t.Profile));
            };
            if (StartTest || earlyLayout != null) WatchFrame(browser, index, t);
            MarkTile(index, "Hooked");
            await installed;
            await watching;
            MarkTile(index, "Installed");
            if (navigateAfter != null) await navigateAfter;
            if (first != null && !await first.Validated.Task) return;
            if (Current() && !fixtures && Registered(t.Profile)) await AttachAddons(t.Profile, browser.Profile);
            if (Current())
            {
                if (first != null) Mark("firstNavigate");
                MarkTile(index, "Navigate");
                browser.Navigate(t.Url);
                if (first != null && earlyLayout != null) firstNavigated.TrySetResult();
            }
        }
        catch (Exception ex)
        {
            if (Current() && t.Original != null) t.Failed = true;
            else if (Current()) Fail(ex);
        }
    }

    static string NavigationFailure(CoreWebView2NavigationCompletedEventArgs e) =>
        e.HttpStatusCode >= 400 ? "HTTP " + e.HttpStatusCode : e.WebErrorStatus.ToString();
}
