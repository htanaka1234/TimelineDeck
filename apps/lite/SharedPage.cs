using Microsoft.Web.WebView2.Core;
using Microsoft.UI.Dispatching;
using System.Runtime.InteropServices;
using System.Text.Json.Nodes;
using Windows.Foundation;

namespace TimelineDeck.Lite;

sealed partial class Program
{
    // A WebView belongs to one deck window and one WebView2 profile.
    readonly Dictionary<string, SharedPage> sharedPages = [];
    readonly HashSet<string> sharedFailures = [];
    // Tiles X showed as empty have nothing to attach to, so they stay out of the shared pages.
    readonly HashSet<(string Profile, string Key, string Path)> sharedEmpty = [];
    readonly Dictionary<(string Profile, string Key, string Path), string> fallbackSearch = [];
    JsonObject? sharedLayout;
    (string Profile, JsonNode? Saved)? sharedRestore;
    static Task<string>? sharedSource;

    bool SharedOwner(Tile t) => sharedPages.GetValueOrDefault(t.Profile)?.Host == t;
    void ClearShared()
    {
        foreach (var group in sharedPages.Values) group.Close();
        sharedPages.Clear();
        sharedFailures.Clear();
        sharedEmpty.Clear();
        fallbackSearch.Clear();
        sharedLayout = null;
    }

    HashSet<string> SyncShared(JsonObject layout, JsonArray mounts, Dictionary<string, JsonNode?> columns, bool busy)
    {
        HashSet<string> keys = [];
        if (panel != null || fixtures || StorageTest || AccountTest || (bool?)state["prefs"]?["sharedSpa"] != true)
        {
            if (sharedPages.Count > 0 || sharedFailures.Count > 0 || sharedEmpty.Count > 0) ClearShared();
            return keys;
        }
        sharedLayout = layout;
        var candidates = mounts.OfType<JsonObject>().Where(m =>
            m["mode"]?.ToString() == "column" && m["key"]?.ToString() is string key && key != departing &&
            m["profile"]?.ToString() is string profile && Registered(profile) && !sharedFailures.Contains(profile) &&
            columns.TryGetValue(key, out var c) && c != null && Bridge.Matches(m, c) &&
            m["box"] is JsonObject && m["sharedPath"]?.ToString() is string path &&
            !sharedEmpty.Contains((profile, key, path)) &&
            path.StartsWith('/') && !path.StartsWith("//") && IsGuestUrl("https://x.com" + path) &&
            (bool?)m["expanded"] != true && m["snoozedTopics"] is not JsonArray { Count: > 0 })
            .GroupBy(m => m["profile"]!.ToString());
        HashSet<string> used = [];
        var restore = sharedRestore;
        sharedRestore = null;
        foreach (var set in candidates)
        {
            var members = set.ToArray();
            var profile = set.Key;
            if (!sharedPages.TryGetValue(profile, out var page))
            {
                if (members.Length < 2 || !members.Any(m => VisibleClip(m["box"]!.AsObject(), layout) != null)) continue;
                sharedPages[profile] = page = new SharedPage(this, profile, restore?.Profile == profile ? restore.Value.Saved : null);
            }
            used.Add(profile);
            foreach (var m in members)
            {
                string key = m["key"]!.ToString();
                keys.Add(key);
                CloseTile(key);
                unopened.Remove(key);
            }
            page.Layout(members, layout, busy);
        }
        foreach (var profile in sharedPages.Keys.Except(used).ToArray())
        {
            sharedPages[profile].Close();
            sharedPages.Remove(profile);
        }
        return keys;
    }

    sealed class SharedPage(Program owner, string profile, JsonNode? restored)
    {
        public Tile? Host;
        string[] keys = [];
        string? last;
        JsonObject config = new();
        JsonNode? saved = restored, recipe;
        bool restarted, ready, initialized, failing, exposed;
        long version;
        string start = "";
        Rect[] clips = [];
        bool lookupRegions;
        Rect?[] tileAreas = [];
        bool[] uncovered = [];
        public bool Contains(string key) => ready && keys.Contains(key);
        public void Scan(Func<ScreenRect, bool> visible)
        {
            if (Host is not { Exposed: true } t || t.View.Controller == null) return;
            var origin = t.View.Clip;
            int Px(double n) => (int)Math.Round(n * owner.Scale);
            for (int i = 0; i < tileAreas.Length; i++)
                uncovered[i] = tileAreas[i] is Rect a && visible(new ScreenRect(origin.Left + Px(a.X), origin.Top + Px(a.Y), origin.Left + Px(a.Right), origin.Top + Px(a.Bottom)));
            bool covered = !uncovered.Any(x => x);
            if (covered == t.Covered) return;
            t.Covered = covered;
            Visibility();
        }
        string SearchUrl(JsonNode tile)
        {
            var path = tile["path"]!.ToString();
            string signature = tile["key"] + " " + path + " " + tile["display"]?["homeTab"];
            return path.StartsWith("/search?") && saved?[signature] is JsonObject record &&
                record["path"]?.ToString() is string query && query.Length < 8192 && query.StartsWith("/search?") &&
                IsGuestUrl("https://x.com" + query) ? "https://x.com" + query : "https://x.com" + path;
        }
        bool Current(Tile t) => !owner.closed && !restarting && Host == t &&
            owner.sharedPages.GetValueOrDefault(profile) == this;

        static int Rank(string path) => path == "/home" ? 0 : path.StartsWith("/i/lists/") ? 1 :
            path.StartsWith("/search?") ? 2 : path.StartsWith("/notifications") ? 3 : 4;

        public void Layout(JsonObject[] mounts, JsonObject layout, bool busy)
        {
            var prefs = owner.state["prefs"]!.AsObject();
            var zoom = ((double?)prefs["pageZoom"] ?? 100) / 100;
            var settings = new JsonObject();
            foreach (string field in new[] { "siteFont", "siteFontFamilies", "fontSize", "shortcuts", "pageZoom", "prior", "mediaViewer", "download", "widePostText", "hideAds", "activateOnScroll" })
                settings[field] = prefs[field]?.DeepClone();
            var words = mounts.SelectMany(m => (m["display"]?["wordIds"] as JsonArray ?? new JsonArray()).Select(v => v!.ToString())).ToHashSet();
            foreach (var field in new[] { "allowedWords", "blockedWords" })
                if (prefs[field] is JsonArray rules)
                    settings[field] = new JsonArray(rules.Where(w => words.Contains(w!["id"]!.ToString())).Select(w => w!.DeepClone()).ToArray());
            keys = mounts.Select(m => m["key"]!.ToString()).ToArray();
            var items = new JsonArray();
            tileAreas = new Rect?[mounts.Length];
            var primary = 0;
            int best = int.MaxValue;
            for (var i = 0; i < mounts.Length; i++)
            {
                var m = mounts[i];
                string path = m["sharedPath"]!.ToString();
                int rank = Rank(path);
                if (rank < best) { best = rank; primary = i; start = "https://x.com" + path; }
                var box = m["box"]!.AsObject();
                var clip = owner.VisibleClip(box, layout);
                tileAreas[i] = clip;
                items.Add((JsonNode)new JsonObject
                {
                    ["key"] = keys[i],
                    ["display"] = m["display"]!.DeepClone(),
                    ["path"] = path,
                    ["rank"] = rank,
                    ["visible"] = clip != null,
                    ["resizeLeft"] = m["resizeLeft"]?.DeepClone(),
                    ["geometry"] = new JsonArray(Value(box, "x") / zoom, Value(box, "width") / zoom, Value(box, "y") / zoom, Value(box, "height") / zoom)
                });
            }
            config = new JsonObject
            {
                ["tiles"] = items,
                ["primary"] = primary,
                ["prefs"] = settings,
                ["en"] = layout["en"]?.DeepClone(),
                ["busy"] = busy
            };
            clips = tileAreas.OfType<Rect>().ToArray();
            uncovered = tileAreas.Select(a => a != null).ToArray();
            exposed = clips.Length > 0;
            lookupRegions = mounts.Any(m => (bool?)m["lookupRegions"] == true);
            if (Host == null) Launch();
            if (Host is not { } t) return;
            t.Config["en"] = layout["en"]?.DeepClone();
            t.Config["lookupRegions"] = lookupRegions;
            t.Exposed = exposed;
            Place(t);
            if (initialized) Publish(t);
        }

        void Place(Tile t)
        {
            var bounds = new Rect(0, 0, owner.Width, owner.Height);
            t.View.Place(bounds, bounds, owner.Scale);
            t.View.ClipTo(t.Viewer ? [bounds] : clips);
            if (t.Viewer) t.View.Raise();
            Visibility();
        }
        public void Visibility()
        {
            if (Host is not { } t || t.View.Controller == null) return;
            bool show = exposed && !owner.hidden && !t.Covered;
            t.View.Show(show);
            if (initialized) Send(t, "visible", JsonValue.Create(show));
            owner.ConfigureLookups(t, show);
        }
        void Send(Tile t, string action, JsonNode? data)
        {
            if (!Current(t) || !initialized || !IsGuestUrl(t.Browser.Source)) return;
            t.Browser.PostWebMessageAsString(new JsonObject { ["air"] = "shared", ["action"] = action, ["data"] = data }.ToJsonString());
        }
        void Publish(Tile t)
        {
            string json = config.ToJsonString();
            if (last == json) return;
            last = json;
            var message = config.DeepClone().AsObject();
            if (!ready && (restarted || saved != null))
            {
                message["saved"] = saved?.DeepClone() ?? new JsonObject();
                message["recipe"] = recipe?.DeepClone();
            }
            Send(t, "layout", message);
        }
        public bool Command(JsonObject command)
        {
            if (!ready || Host == null || !keys.Contains(command["key"]?.ToString())) return false;
            Send(Host, "command", command.DeepClone());
            return true;
        }
        public void Close()
        {
            version++;
            if (Host is { } t)
            {
                Host = null;
                t.Ready = false;
                owner.StopLookups(t);
                _ = owner.Evaluate(t, "close");
                t.CancelMedia();
                t.View.Close();
            }
        }
        void Fail(Tile t, bool rendererExited = false)
        {
            if (!Current(t) || failing) return;
            if (rendererExited && owner.args.Contains("--trace-recovery"))
                Log("renderer-exit", ("at", DateTimeOffset.UtcNow.ToUnixTimeMilliseconds()));
            failing = true;
            DispatcherQueue.GetForCurrentThread().TryEnqueue(() =>
            {
                if (!Current(t)) return;
                if (ready && !restarted)
                {
                    restarted = true;
                    if (rendererExited)
                    {
                        // Scripts, response observation and the profile belong to the
                        // controller. Only the renderer and its document were lost.
                        t.Ready = t.Viewer = ready = initialized = failing = false;
                        t.Document.Reset();
                        last = null;
                        owner.StopLookups(t);
                        t.CancelMedia();
                        try
                        {
                            Place(t);
                            t.Url = SearchUrl(config["tiles"]![(int)config["primary"]!]!);
                            if (owner.args.Contains("--trace-recovery"))
                                Log("renderer-navigate", ("at", DateTimeOffset.UtcNow.ToUnixTimeMilliseconds()));
                            t.Browser.Navigate(t.Url);
                            _ = CheckStartup(t, ++version);
                            return;
                        }
                        catch (Exception ex) when (ex is COMException or InvalidOperationException) { }
                    }
                    Close();
                    Launch();
                    return;
                }
                Close();
                foreach (var tile in config["tiles"]!.AsArray().OfType<JsonObject>())
                {
                    string path = tile["path"]!.ToString();
                    if (path.StartsWith("/search?")) owner.fallbackSearch[(profile, tile["key"]!.ToString(), path)] = SearchUrl(tile);
                }
                owner.sharedFailures.Add(profile);
                owner.sharedPages.Remove(profile);
                if (owner.sharedLayout is { } layout) owner.Sync(layout);
            });
        }

        void Vacate(Tile t, JsonArray empty)
        {
            if (!Current(t) || failing) return;
            var tiles = config["tiles"]!.AsArray().OfType<JsonObject>().Where(tile => empty.OfType<JsonObject>().Any(e =>
                e["key"]?.ToString() == tile["key"]!.ToString() && e["path"]?.ToString() == tile["path"]!.ToString())).ToArray();
            // The layout changed while the page was reporting. Start over with the current tiles.
            if (tiles.Length == 0) { Fail(t); return; }
            failing = true;
            DispatcherQueue.GetForCurrentThread().TryEnqueue(() =>
            {
                if (!Current(t)) return;
                foreach (var tile in tiles)
                {
                    string key = tile["key"]!.ToString(), path = tile["path"]!.ToString();
                    owner.sharedEmpty.Add((profile, key, path));
                    if (path.StartsWith("/search?")) owner.fallbackSearch[(profile, key, path)] = SearchUrl(tile);
                }
                Close();
                owner.sharedPages.Remove(profile);
                owner.sharedRestore = (profile, saved?.DeepClone());
                if (owner.sharedLayout is { } layout) owner.Sync(layout);
            });
        }

        async void Launch()
        {
            if (restarted || saved != null) start = SearchUrl(config["tiles"]![(int)config["primary"]!]!);
            var t = Host = new Tile(owner.Handle, start, profile) { Owner = owner, Exposed = exposed };
            t.Config = new JsonObject { ["mode"] = "column", ["key"] = keys[0], ["en"] = config["en"]?.DeepClone(), ["lookupRegions"] = lookupRegions, ["display"] = new JsonObject() };
            ready = initialized = failing = false;
            last = null;
            var generation = ++version;
            try
            {
                sharedSource ??= File.ReadAllTextAsync(Path.Combine(Assets, "shared.js"));
                await t.View.InitializeAsync(owner.sessions, owner.scope + profile);
                if (!Current(t)) return;
                var browser = t.Browser = t.View.Controller!.CoreWebView2;
                Place(t);
                t.View.Controller.AcceleratorKeyPressed += (_, e) => { owner.TileQuitKey(e); owner.FullscreenKey(e); };
                browser.Settings.IsZoomControlEnabled = false;
                browser.DownloadStarting += (_, e) => e.Cancel = true;
                browser.PermissionRequested += (_, e) => e.State = CoreWebView2PermissionState.Deny;
                browser.ProcessFailed += (_, e) =>
                {
                    if (e.ProcessFailedKind == CoreWebView2ProcessFailedKind.RenderProcessExited) Fail(t, true);
                    else if (e.ProcessFailedKind == CoreWebView2ProcessFailedKind.BrowserProcessExited) Fail(t);
                };
                browser.NavigationStarting += (sender, e) =>
                {
                    if (!Current(t) || !IsGuestUrl(e.Uri) || initialized)
                    {
                        e.Cancel = true;
                        if (Current(t) && e.IsUserInitiated && Bridge.WebUrl(e.Uri)) _ = owner.OpenLink(e.Uri, profile, Preferred(keys[0], false));
                    }
                };
                browser.NewWindowRequested += (sender, e) =>
                {
                    e.Handled = true;
                    if (Current(t) && e.IsUserInitiated) _ = owner.OpenLink(e.Uri, profile, Preferred(keys[0], false));
                };
                browser.WebMessageReceived += (_, e) =>
                {
                    if (!Current(t) || e.Source != browser.Source || !IsGuestUrl(e.Source)) return;
                    try
                    {
                        if (Bridge.Parse(e.TryGetWebMessageAsString()) is { } msg) Receive(t, msg);
                    }
                    catch (Exception ex) when (ex is ArgumentException or COMException or InvalidOperationException or FormatException) { }
                };
                await browser.AddScriptToExecuteOnDocumentCreatedAsync(await sharedSource);
                await WatchNetwork(browser, data => { if (Current(t)) owner.ObserveResponse(t, data); });
                if (!Current(t)) return;
                await owner.AttachAddons(profile, browser.Profile);
                if (!Current(t)) return;
                browser.Navigate(start);
                await CheckStartup(t, generation);
            }
            catch (Exception ex) { System.Diagnostics.Debug.WriteLine(ex); Fail(t); }
        }

        async Task CheckStartup(Tile t, long generation)
        {
            await Task.Delay(45000 + 3000 * keys.Length);
            if (generation == version && !ready) Fail(t);
        }

        async Task AutoRefresh(Tile t, int i)
        {
            if (!uncovered[i] || !owner.Active(t) || (bool?)config["busy"] == true) return;
            var tile = config["tiles"]![i]!;
            var key = keys[i];
            if ((int?)tile["display"]?["refreshSeconds"] is not > 0) return;
            var approved = await owner.Evaluate(t, "shared-refresh", new JsonObject
            {
                ["timeline"] = "https://x.com" + tile["path"],
                ["homeTab"] = tile["display"]?["homeTab"]?.DeepClone(),
                ["reserve"] = owner.state["prefs"]!["rateReservePercent"]!.DeepClone()
            });
            if (Current(t) && owner.Active(t) && (bool?)approved == true) Send(t, "auto", JsonValue.Create(key));
        }

        void Receive(Tile t, JsonObject msg)
        {
            if (msg["kind"]?.ToString() == "request" && msg["method"]?.ToString() == "hello" && msg["params"] is JsonObject hello &&
               msg["id"]?.ToString() is string request && t.Document.Accept(request, "hello", hello, ""))
            {
                t.Send(new Response(request, new Hello(["saveMedia"])));
                return;
            }
            if (ready && owner.HandleMedia(t, msg)) return;
            if (msg["kind"]?.ToString() != "shared") return;
            var data = msg["data"];
            switch (msg["type"]?.ToString())
            {
                case "init" when !initialized:
                    initialized = true; Publish(t); Visibility(); break;
                case "failed": Fail(t); break;
                case "empty" when data is JsonArray empty: Vacate(t, empty); break;
                case "ready":
                    if (!restarted && data is JsonObject hints) recipe = hints.DeepClone();
                    ready = t.Ready = true;
                    foreach (var key in keys) owner.Emit("signal", new Signal(key, "loading", "0", profile));
                    break;
                case "positions" when ready && data is JsonObject: saved = data.DeepClone(); break;
                case "authors" when data is JsonArray authors:
                    var names = authors.OfType<JsonArray>().SelectMany(a => a).Select(x => x?.ToString()).Distinct().Take(40);
                    owner.LookupSignal(t, "region-requests", new JsonArray(names.Select(s => (JsonNode?)s).ToArray()).ToJsonString());
                    break;
                case "signal" when ready && data is JsonObject d && d["i"] is JsonValue index && index.TryGetValue<int>(out var i) && i >= 0 && i < keys.Length:
                    var type = d["type"]?.ToString();
                    var value = d["value"]?.ToString();
                    if (type == "post-menu" && d["value"] is JsonObject target) owner.PostMenu(keys[i], t, target);
                    if (type is "profile-preview" or "profile-follow" or "profile-unfollow") owner.LookupSignal(t, type, value);
                    if (type == "link" && value != null && t.Exposed && t.View.HasPointer()) _ = owner.OpenLink(value, profile, Preferred(keys[i], false));
                    if (type == "expand" && t.Exposed && value is "1" or "0") { t.Viewer = value == "1"; Place(t); }
                    if (type == "refresh") _ = AutoRefresh(t, i);
                    if (type == "key" && t.Exposed && value is not ("submit" or "quit") || type is "focus" or "wheel" or "head-buttons" || (type == "prior" && value != null && IsGuestUrl(value)))
                        owner.Emit("signal", new Signal(keys[i], type, value ?? "", profile));
                    break;
            }
        }
    }
}
