using Microsoft.Web.WebView2.Core;
using System.Runtime.InteropServices;
using System.Text.Json;
using System.Text.Json.Nodes;
using Windows.Foundation;

namespace TimelineDeck.Lite;

sealed partial class Program
{
    // Auxiliary pages share a login, never the interactive column's controller.
    sealed record Visit(Tile Owner, string Path, string? Topics = null, string? Action = null)
    {
        public readonly TaskCompletionSource<string?> Result = new(TaskCreationOptions.RunContinuationsAsynchronously);
        public void Cancel() => Result.TrySetResult(null);
    }

    readonly Dictionary<Tile, string[]> authors = new();
    readonly Dictionary<(string Profile, string Path), (long Until, JsonNode Data)> lookupCache = new();
    readonly Dictionary<string, long> lookupCooldown = new();
    readonly Dictionary<string, (string Topics, long Due)> renewals = new();
    Visit? preview, region, snooze;
    bool confirmingProfile;

    [DllImport("user32.dll", CharSet = CharSet.Unicode)]
    static extern int MessageBox(nint owner, string message, string title, uint flags);

    void ConfirmProfile(Tile t, string handle, string action)
    {
        if (confirmingProfile || Cached(t, handle) is not JsonObject card || (string?)card["action"] != action ||
            (!LocalReading && !t.View.HasPointer())) return;
        var version = t.Version;
        bool Current() => version == t.Version && CanVisit(t) && Cached(t, handle) == card;
        confirmingProfile = true;
        Microsoft.UI.Dispatching.DispatcherQueue.GetForCurrentThread().TryEnqueue(() =>
        {
            try
            {
                if (!Current()) return;
                var profile = state["profiles"]!.AsArray().First(p => (string?)p!["id"] == t.Profile)!;
                var handleValue = (string?)profile["handle"];
                var account = string.IsNullOrEmpty(handleValue) ? (string?)profile["name"] ?? "" : "@" + handleValue;
                var verb = action == "follow" ? "フォロー" : "フォロー解除";
                var message = (bool)t.Config["en"]! ? $"{account}: {action} @{handle}?" :
                    $"{account} で @{handle} を{verb}しますか？";
                // The page can forge a guest message. Require a native decision before changing an account.
                if ((!LocalReading && MessageBox(Handle, message, "TimelineDeck Air", 0x124) != 6) || !Current())
                {
                    if (Current()) t.Notify("profile-preview", handle, card);
                    return;
                }
                preview?.Cancel();
                lookupCache.Remove((t.Profile, handle));
                _ = ShowPreview(preview = new Visit(t, handle, Action: action));
            }
            finally { confirmingProfile = false; }
        });
    }
    long nextRegion, nextPreview;
    string? lookupScript;

    static bool HandleName(string? name) => name is { Length: >= 1 and <= 15 } &&
        name.All(c => char.IsAsciiLetterOrDigit(c) || c == '_');

    static string? Topics(Tile t) => t.Config["snoozedTopics"] is JsonArray { Count: > 0 } topics &&
        t.Url == "https://x.com/home" ? topics.ToJsonString() : null;

    bool LocalReading => AccountTest && args.Contains("--reading");
    bool LookupsEnabled => !fixtures && !StorageTest && (!AccountTest || LocalReading);
    bool CanVisit(Tile t) => LookupsEnabled && Active(t) &&
        (string?)t.Config["mode"] == "column" && Registered(t.Profile) &&
        lookupCooldown.GetValueOrDefault(t.Profile) <= DateTimeOffset.UtcNow.ToUnixTimeSeconds();

    void CancelVisits(Tile t)
    {
        if (preview?.Owner == t) preview.Cancel();
        if (region?.Owner == t) region.Cancel();
        if (snooze?.Owner == t) snooze.Cancel();
    }

    void StopLookups(Tile t)
    {
        CancelVisits(t);
        authors.Remove(t);
    }

    void ConfigureLookups(Tile t, bool show)
    {
        t.Config["lookupRegions"] ??= false;
        if (!show || (bool?)t.Config["expanded"] == true) CancelVisits(t);
        if (snooze?.Owner == t && snooze.Topics != Topics(t)) snooze.Cancel();
        if (t.Url == "https://x.com/home" && Topics(t) == null) renewals.Remove(t.Profile);
        if ((bool?)t.Config["lookupRegions"] != true)
        {
            authors.Remove(t);
            if (region?.Owner == t) region.Cancel();
        }
    }

    JsonNode? Cached(Tile t, string path) => lookupCache.TryGetValue((t.Profile, path), out var item) &&
        item.Until > Environment.TickCount64 ? item.Data : null;

    void Remember(Visit visit, JsonNode result, int minutes)
    {
        if (lookupCache.Count >= 2048) lookupCache.Remove(lookupCache.Keys.First());
        lookupCache[(visit.Owner.Profile, visit.Path)] = (Environment.TickCount64 + minutes * 60000L, result);
    }

    void LookupSignal(Tile t, string? type, string? value)
    {
        if (type is "profile-follow" or "profile-unfollow" && HandleName(value) && CanVisit(t))
            ConfirmProfile(t, value!, type["profile-".Length..]);
        if (type == "profile-preview" && preview?.Owner == t) preview.Cancel();
        if (type is not ("region-requests" or "profile-preview" or "snooze-change") ||
            value is not { Length: <= 8192 } || !LookupsEnabled) return;
        if (type == "region-requests" && (bool?)t.Config["lookupRegions"] == true)
        {
            try
            {
                if (JsonNode.Parse(value) is not JsonArray list) return;
                var names = authors[t] = list.Select(n => n?.ToString()).OfType<string>()
                    .Where(HandleName).Take(40).Distinct().ToArray();
                var cached = new JsonObject();
                foreach (var name in names)
                    if (Cached(t, name + "/about") is JsonNode code) cached[name] = code.DeepClone();
                if (cached.Count > 0) t.Notify("author-regions", cached);
            }
            catch (JsonException) { }
        }
        if (type == "snooze-change" && Topics(t) is string topics)
            renewals[t.Profile] = (topics, Environment.TickCount64 + 2500);
        if (!CanVisit(t)) return;
        if (type == "profile-preview" && HandleName(value))
        {
            if (Cached(t, value) is JsonObject card) t.Notify("profile-preview", value, card);
            else if (Environment.TickCount64 >= nextPreview)
            {
                preview?.Cancel();
                nextPreview = Environment.TickCount64 + 500;
                _ = ShowPreview(preview = new Visit(t, value));
            }
            else t.Notify("profile-preview", value);
        }
    }

    void PollLookups()
    {
        if (!LookupsEnabled) return;
        if (preview != null && !CanVisit(preview.Owner)) preview.Cancel();
        if (region != null && !CanVisit(region.Owner)) region.Cancel();
        if (snooze != null && !CanVisit(snooze.Owner)) snooze.Cancel();
        var now = Environment.TickCount64;
        foreach (var t in tiles.Values.Concat(sharedPages.Values.Select(p=>p.Host).OfType<Tile>()))
        {
            if (!authors.ContainsKey(t) && t.Config["snoozedTopics"] is not JsonArray { Count: > 0 }) continue;
            if (!CanVisit(t)) continue;
            if (region == null && now >= nextRegion && authors.TryGetValue(t, out var names) &&
                names.FirstOrDefault(name => Cached(t, name + "/about") == null) is string handle)
            {
                nextRegion = now + 2000;
                _ = ReadRegion(region = new Visit(t, handle + "/about"), handle);
            }
            if (Topics(t) is not string topics) continue;
            if (!renewals.TryGetValue(t.Profile, out var plan) || plan.Topics != topics)
                renewals[t.Profile] = (topics, now + 1000);
            else if (snooze == null && now >= plan.Due)
            {
                renewals[t.Profile] = (topics, long.MaxValue);
                _ = RenewTopics(snooze = new Visit(t, "home", topics));
            }
        }
    }

    async Task RenewTopics(Visit visit)
    {
        var result = await VisitPage(visit);
        snooze = null;
        var profile = visit.Owner.Profile;
        if (!renewals.TryGetValue(profile, out var plan) || plan.Due != long.MaxValue || plan.Topics != visit.Topics) return;
        var delay = result switch
        {
            "\"changed\"" or "\"already\"" => 900000,
            null => 1000,
            _ => 300000
        };
        renewals[profile] = (plan.Topics, Environment.TickCount64 + delay);
    }

    async Task ReadRegion(Visit visit, string handle)
    {
        var result = await VisitPage(visit);
        region = null;
        if (result == null || !CanVisit(visit.Owner)) return;
        var code = result.Length is >= 4 and <= 9 && result[0] == '"' && result[^1] == '"' &&
            result[1..^1].All(char.IsAsciiLetter) ? result[1..^1] : "unknown";
        Remember(visit, code, code == "unknown" ? 15 : 360);
        foreach (var (t, names) in authors)
            if (t.Profile == visit.Owner.Profile && names.Contains(handle) && t.Ready)
                t.Notify("author-regions", new JsonObject { [handle] = code });
    }

    async Task ShowPreview(Visit visit)
    {
        var result = await VisitPage(visit);
        if (preview != visit) return;
        preview = null;
        var t = visit.Owner;
        if (result == null || !CanVisit(t)) return;
        try
        {
            if (JsonNode.Parse(result) is JsonObject card && card["text"] is JsonValue text &&
                text.TryGetValue<string>(out var body) && body.Length <= 600)
            {
                var data = new JsonObject { ["text"] = body };
                foreach (var key in new[] { "counts", "label", "image" })
                    if (card[key] is JsonValue v && v.TryGetValue<string>(out var field) && field.Length <= 1024 &&
                        (key != "image" || field.StartsWith("https://pbs.twimg.com/profile_images/", StringComparison.Ordinal)))
                        data[key] = field;
                if (card["action"]?.ToString() is "follow" or "unfollow" or "pending")
                    data["action"] = card["action"]!.ToString();
                Remember(visit, data, 5);
                t.Notify("profile-preview", visit.Path, data);
                return;
            }
        }
        catch (JsonException) { }
        t.Notify("profile-preview", visit.Path);
    }

    async Task<string?> VisitPage(Visit visit)
    {
        var t = visit.Owner;
        if (!CanVisit(t)) return null;
        var view = new TileWindow(Handle);
        var url = "https://x.com/" + visit.Path;
        try
        {
            await view.InitializeAsync(sessions, scope + t.Profile);
            if (visit.Result.Task.IsCompleted || !CanVisit(t)) return null;
            var browser = view.Controller!.CoreWebView2;
            if (AccountTest) ServeAccountFixture(browser, auxiliary: true);
            view.Controller.Bounds = new Rect(0, 0, 900, 800);
            browser.IsMuted = true;
            browser.NewWindowRequested += (_, e) => e.Handled = true;
            browser.NavigationStarting += (_, e) => e.Cancel = e.Uri != url || !CanVisit(t);
            await WatchNetwork(browser, data =>
            {
                var response = data.GetProperty("response");
                string? remaining = null, reset = null;
                foreach (var header in response.GetProperty("headers").EnumerateObject())
                {
                    if (header.Name.Equals("x-rate-limit-remaining", StringComparison.OrdinalIgnoreCase)) remaining = header.Value.GetString();
                    if (header.Name.Equals("x-rate-limit-reset", StringComparison.OrdinalIgnoreCase)) reset = header.Value.GetString();
                }
                if (response.GetProperty("status").GetInt32() != 429 && remaining != "0") return;
                var now = DateTimeOffset.UtcNow.ToUnixTimeSeconds();
                lookupCooldown[t.Profile] = long.TryParse(reset, out var until) && until > now ? until : now + 900;
            });
            browser.WebMessageReceived += (_, e) =>
            {
                if (e.Source != url || browser.Source != url) return;
                try
                {
                    var text = e.TryGetWebMessageAsString();
                    if (text.Length <= 8192) visit.Result.TrySetResult(text);
                }
                catch (Exception ex) when (ex is ArgumentException or COMException) { }
            };
            lookupScript ??= File.ReadAllText(Path.Combine(Assets, "lookup.js"));
            var setup = visit.Topics == null ? "" : $"if(window===top) window.liteTopics={visit.Topics};";
            if (visit.Action != null) setup = $"window.liteAction='{visit.Action}';";
            await browser.AddScriptToExecuteOnDocumentCreatedAsync(setup + lookupScript);
            if (visit.Result.Task.IsCompleted || !CanVisit(t)) return null;
            browser.Navigate(url);
            return await visit.Result.Task.WaitAsync(TimeSpan.FromSeconds(visit.Topics == null ? 12 : 35));
        }
        catch (Exception ex) when (ex is TimeoutException or COMException) { return "false"; }
        finally { view.Close(); }
    }
}
