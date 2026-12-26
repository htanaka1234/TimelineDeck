using Microsoft.Web.WebView2.Core;
using System.Runtime.InteropServices;
using System.Text.Json.Nodes;
using Windows.Foundation;

namespace TimelineDeck.Lite;

sealed partial class Program
{
    sealed class SharedTimeline
    {
        public readonly HashSet<string> Members = [];
        public NetworkWait? Monitor;
        public readonly List<Rect> Clips = [];
    }

    void LayoutTimeline(Tile tile, SharedTimeline source, JsonObject layout, JsonObject mount)
    {
        source.Members.Clear();
        source.Clips.Clear();
        void Include(JsonObject member)
        {
            source.Members.Add((string)member["key"]!);
            if (member["box"] is not JsonObject box) return;
            var clip = box["clip"] ?? box;
            double x = Value(clip, "x"), y = Value(clip, "y");
            double left = Math.Max(Value(layout, "left"), x), top = Math.Max(0, y);
            double right = Math.Min(Width, x + Value(clip, "width")), bottom = Math.Min(Height, y + Value(clip, "height"));
            if (right > left && bottom > top) source.Clips.Add(new(left, top, right - left, bottom - top));
        }
        Include(mount);
        if (mount["sharedTiles"] is JsonArray others)
            foreach (var other in others.OfType<JsonObject>()) Include(other);
        tile.Exposed = source.Clips.Count > 0;
        // X needs a viewport to populate the timeline. Only React's text columns take input.
        var viewport = new Rect(-1024, 0, 1024, 1200);
        tile.View.Place(viewport, viewport, Scale);
    }

    static Task<string>? timelineScript;
    async Task AttachTimeline(string key, Tile tile, Func<bool> current)
    {
        var browser = tile.Browser;
        var script = await (timelineScript ??= File.ReadAllTextAsync(Path.Combine(Assets, "timeline.js")));
        if (!current()) return;
        var tab = new Uri(tile.Url).AbsolutePath == "/home"
            ? (string?)tile.Config["display"]?["homeTab"] ?? "forYou" : null;
        browser.IsMuted = true;
        browser.Settings.AreHostObjectsAllowed = false;
        browser.NewWindowRequested += (_, e) => e.Handled = true;
        if (AccountTest || StorageTest) ServeAccountFixture(browser);
        var timeline = tile.Timeline!;
        int revision = 0;
        bool hasPosts = false;
        void Failure(string reason)
        {
            revision++;
            FinishRefresh(tile);
            tile.Failed = true;
            Emit("signal", new Signal(key, hasPosts ? "reloadFailed" : "error", reason, tile.Profile));
        }
        async void Settle()
        {
            var stamp = ++revision;
            if (!current() || !tile.Ready || !tile.Refreshing || timeline.Monitor?.Busy == true) return;
            if (!tile.Rendered)
            {
                await Task.Delay(45000);
                if (!current() || stamp != revision || !tile.Refreshing) return;
                Failure("empty");
                return;
            }
            FinishRefresh(tile);
        }
        timeline.Monitor = new NetworkWait(this, tile, Settle);
        await timeline.Monitor.Listen();
        if (!current()) return;
        await browser.AddScriptToExecuteOnDocumentCreatedAsync(
            "(() => {\n" + script + $"\ntimelineReader.read({LiteJson.Encode(tile.Url)},{(tab == null ? "null" : LiteJson.Encode(tab))});\n}})()");
        if (!current()) return;
        browser.NavigationStarting += (_, e) =>
        {
            if (!current() || !IsGuestUrl(e.Uri)) { e.Cancel = true; return; }
            tile.Navigation = e.NavigationId;
            revision++;
            tile.Deciding = false;
            tile.Version++;
            tile.Ready = false;
            tile.Failed = false;
            Emit("signal", new Signal(key, "error", "", tile.Profile));
            tile.Rendered = false;
            Emit("signal", new Signal(key, "loading", "1"));
        };
        browser.WebMessageReceived += (_, e) =>
        {
            if (!current() || tile.Failed || e.Source != browser.Source || !IsGuestUrl(e.Source)) return;
            string posts;
            try { posts = e.TryGetWebMessageAsString(); }
            catch (Exception ex) when (ex is ArgumentException or COMException) { return; }
            if (posts == "away")
            {
                FinishRefresh(tile);
                posts = "[]";
            }
            if (posts.Length > 4 * 1024 * 1024 || !posts.StartsWith('[')) return;
            if (posts == "[]" && tile.Refreshing) { tile.Rendered = false; Settle(); return; }
            if (!tile.Rendered && posts != "[]") Emit("signal", new Signal(key, "reloadSucceeded", "", tile.Profile));
            tile.Rendered = hasPosts = posts != "[]";
            Emit("signal", new Signal(key, "timeline-posts", posts, tile.Profile));
            Settle();
        };
        browser.NavigationCompleted += (_, e) =>
        {
            if (!current() || e.NavigationId != tile.Navigation) return;
            tile.Ready = true;
            Configure(tile);
            Emit("signal", new Signal(key, "loading", "0"));
            if (!e.IsSuccess || e.HttpStatusCode >= 400)
            {
                Failure(NavigationFailure(e));
                return;
            }
            if (!tile.Rendered && !tile.Refreshing) Emit("signal", new Signal(key, "timeline-posts", "[]", tile.Profile));
            Settle();
        };
        browser.Navigate(tile.Url);
    }
}
