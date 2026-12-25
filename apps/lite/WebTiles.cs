using Microsoft.Web.WebView2.Core;
using System.Runtime.InteropServices;
using System.Text.Json.Nodes;

namespace TimelineDeck.Lite;

sealed partial class Program
{
    static bool LocalWeb(string url) => Uri.TryCreate(url, UriKind.Absolute, out var uri) &&
        uri.Scheme == "http" && uri.Host == "127.0.0.1";

    static JsonObject Preferred(string? tile, bool shift) =>
        new() { ["type"] = "preferred", ["tile"] = tile, ["shift"] = shift };

    async Task<bool> OpenLink(string url, string? profile, JsonObject destination, Tile? origin = null)
    {
        if (fixtures || StorageTest || (AccountTest && !LocalWeb(url)) || !Bridge.WebUrl(url) || url.Any(char.IsControl))
            return false;
        var source = deck;
        bool Active() => !closed && !restarting && source == deck && Shell?.Source == Home &&
            (!parked || origin is { Exposed: true } && searches.ContainsKey(origin));
        await changes.WaitAsync();
        try
        {
            if (!Active()) return false;
            var account = profile == null ? "undefined" : LiteJson.Encode(profile);
            var stamp = revision;
            var json = await Shell.ExecuteScriptAsync(
                $"liteLink({state.ToJsonString()},{LiteJson.Encode(deck)},{LiteJson.Encode(url)},{account},{destination.ToJsonString()})");
            if (!Active() || stamp != revision || JsonNode.Parse(json) is not JsonObject route) return false;
            if (route["change"] == null)
                return !AccountTest && browsers!.Open(state, (string)route["url"]!, (string?)route["profile"]);
            return await CommitLink(route);
        }
        catch (COMException ex) { Console.Error.WriteLine(ex.Message); return false; }
        finally { changes.Release(); }
    }

    async Task<bool> CommitLink(JsonObject route)
    {
        if ((string?)route["deck"] is not string target || (string?)route["tile"] is not string key ||
            (string?)route["url"] is not string url || route["change"] is not JsonObject change ||
            (AccountTest && !LocalWeb(url)) || !DeckIds().Contains(target)) return false;
        if (!await Apply(new JsonObject
            { ["deck"] = deck, ["change"] = change.DeepClone(), ["clear"] = new JsonArray() }, target)) return false;
        Publish();
        var owner = DeckHosts.FirstOrDefault(h => h.deck == target);
        var t = owner?.tiles.GetValueOrDefault(key);
        if (owner == null || owner.parked) owner = await OpenDeck(target);
        if (t is { Web: true, Ready: true } && t.WebRequest == url)
            t.Browser.Navigate(url); // The user may have navigated away from a previously requested URL.
        else owner.PrepareWeb(key);
        if (!owner.closed) owner.Emit("signal", new Signal(key, "reveal-column", ""));
        return true;
    }

    // Start controller creation while React lays out the committed column.
    void PrepareWeb(string key)
    {
        if (fixtures || StorageTest || panel != null || tiles.ContainsKey(key)) return;
        var active = state["decks"]!.AsArray().FirstOrDefault(d => (string?)d!["id"] == deck);
        var column = active?["columns"]!.AsArray().FirstOrDefault(c => (string?)c!["id"] == key);
        if ((string?)column?["kind"] != "web" || (string?)column["url"] is not string url ||
            !Bridge.WebUrl(url) || (AccountTest && !LocalWeb(url)) ||
            (string?)column["profile"] is not string profile || (profile != "" && !Registered(profile))) return;
        var tile = new Tile(Handle, url, profile) { Web = true };
        tiles.Add(key, tile);
        Attach(key, tile);
    }

    async Task<bool> WebAddress(JsonObject request)
    {
        if (panel != null || request["tile"]?.ToString() is not string key ||
            request["url"]?.GetValueKind() != System.Text.Json.JsonValueKind.String ||
            !state["decks"]!.AsArray().Any(d => (string?)d!["id"] == deck &&
                d["columns"]!.AsArray().Any(c => (string?)c!["id"] == key && (string?)c["kind"] == "web"))) return false;
        var json = await Shell.ExecuteScriptAsync(
            $"liteWebAddress({state.ToJsonString()},{LiteJson.Encode(deck)},{request.ToJsonString()})");
        return JsonNode.Parse(json) is JsonObject route && await CommitLink(route);
    }

    void AttachWeb(string key, Tile t, Func<bool> current)
    {
        var browser = t.Browser;
        browser.Settings.IsWebMessageEnabled = false;
        TrackBlocks(key, t);
        browser.Settings.AreHostObjectsAllowed = false;
        browser.Settings.IsZoomControlEnabled = false;
        t.View.Controller!.AllowExternalDrop = false;
        browser.PermissionRequested += (_, e) => e.State = CoreWebView2PermissionState.Deny;
        bool Allowed(string url) => Bridge.WebUrl(url) && (!AccountTest || LocalWeb(url));
        // WebView2 counts host-initiated navigations as user gestures. Require real tile input too.
        string? clickedUrl = null;
        browser.DownloadStarting += (_, e) =>
        {
            e.Handled = true;
            var initiated = clickedUrl == e.DownloadOperation.Uri &&
                t.DownloadInput is long input && Environment.TickCount64 - input <= 5000;
            clickedUrl = null;
            t.DownloadInput = null;
            if (!current() || !Allowed(browser.Source) || !Allowed(e.DownloadOperation.Uri)) e.Cancel = true;
            else t.Owner.StartDownload(t, e, initiated);
        };
        browser.ContentLoading += (_, _) => { clickedUrl = null; t.DownloadInput = null; };
        browser.NavigationStarting += (_, e) =>
        {
            e.Cancel = !current() || !Allowed(e.Uri);
            clickedUrl = !e.Cancel && e.IsUserInitiated && t.DownloadInput.HasValue ? e.Uri : null;
            if (e.Cancel) return;
            t.Navigation = e.NavigationId;
            t.Blocked = 0;
            t.Failed = t.Loaded = false;
            t.LastTick = Environment.TickCount64;
        };
        browser.NewWindowRequested += (sender, e) =>
        {
            e.Handled = true;
            if (!current() || !t.Exposed || !e.IsUserInitiated || !Allowed(e.Uri)) return;
            var shift = GetKeyState(16) < 0;
            if (!shift && (bool?)t.Config["blockNewWindows"] != false) browser.Navigate(e.Uri);
            else _ = t.Owner.OpenLink(e.Uri, null, Preferred(key, shift));
        };
        browser.ContextMenuRequested += (_, e) =>
        {
            var target = e.ContextMenuTarget;
            if (!current() || !t.Exposed || target.IsEditable) return;
            var image = target.Kind == CoreWebView2ContextMenuTargetKind.Image ? target.SourceUri : null;
            if (!target.HasSelection && !Bridge.WebUrl(target.LinkUri) && !Bridge.WebUrl(image))
            {
                PageItems(t, e);
                if (t.Owner.Linguist(t) is string id) t.Owner.TranslationMenu(t, e, id);
                return;
            }
            e.Handled = true;
            t.Owner.PostMenu(key, t, new JsonObject
                { ["text"] = target.SelectionText, ["link"] = target.LinkUri, ["image"] = image }, e);
        };
        browser.HistoryChanged += (_, _) => { if (current()) t.Owner.ReportWeb(key, t); };
        browser.NavigationCompleted += (_, e) =>
        {
            if (!current() || e.NavigationId != t.Navigation) return;
            t.Loaded = true;
            // A response with Content-Disposition: attachment cancels the page navigation.
            t.Failed = !e.IsSuccess && !(Allowed(browser.Source) && e.WebErrorStatus is
                CoreWebView2WebErrorStatus.OperationCanceled or CoreWebView2WebErrorStatus.ConnectionAborted);
            t.Owner.ReportWeb(key, t);
        };
        t.Ready = true;
        t.Owner.Configure(t);
    }

    async void TrackBlocks(string key, Tile tile)
    {
        if (!tile.Web || tile.Profile != "") return;
        var blockers = Addons.Keys.Select(Addons.Entry).Where(entry =>
            (bool?)entry["blocker"] == true && (bool?)entry["profiles"]?[Extensions.WebProfile] == true).Take(2).ToArray();
        var counter = blockers.Length == 1 && (bool?)blockers[0]["feedback"] == true
            ? (string?)blockers[0]["ids"]?[Extensions.WebProfile] : null;
        if (counter == tile.Counter) return;
        tile.Counter = counter;
        tile.Blocked = 0;
        var browser = tile.Browser;
        if (tile.Ready) ReportWeb(key, tile);
        try
        {
            if (counter != null && tile.BlockEvents == null)
            {
                tile.BlockEvents = browser.GetDevToolsProtocolEventReceiver("Network.loadingFailed");
                tile.BlockEvents.DevToolsProtocolEventReceived += (_, e) =>
                {
                    if (tile.Counter == null || !tile.Ready || tile.Owner.closed ||
                        tile.Owner.tiles.GetValueOrDefault(key) != tile ||
                        (string?)JsonNode.Parse(e.ParameterObjectAsJson)?["errorText"] != "net::ERR_BLOCKED_BY_CLIENT") return;
                    tile.Blocked++;
                    tile.Owner.ReportWeb(key, tile);
                };
            }
            await browser.CallDevToolsProtocolMethodAsync(counter == null ? "Network.disable" : "Network.enable",
                counter == null ? "{}" : WatchNetwork);
        }
        catch (Exception ex) when (ex is COMException or InvalidOperationException) { tile.Counter = null; }
    }

    void ReportWeb(string key, Tile t)
    {
        var browser = t.Browser;
        var navigation = new JsonObject
        {
            ["url"] = Bridge.WebUrl(browser.Source) ? browser.Source : t.Url,
            ["back"] = browser.CanGoBack, ["forward"] = browser.CanGoForward, ["failed"] = t.Failed
        };
        t.Previous = deck;
        if (t.Counter is string counter && t.Blocked > 0)
            navigation["actions"] = new JsonObject { [counter] = new JsonObject { ["text"] = t.Blocked.ToString() } };
        Emit("signal", new Signal(key, "web-navigation", navigation.ToJsonString(), t.Profile));
    }

    static void RefreshWeb(Tile t, long now)
    {
        var seconds = (int?)t.Config["display"]?["refreshSeconds"] ?? 0;
        if (seconds <= 0 || !t.Loaded || !t.Exposed || t.Covered || now - t.LastTick < 1000L * seconds) return;
        t.LastTick = now;
        t.Browser.Reload();
    }

    void WebCommand(Tile t, string? action)
    {
        var browser = t.Browser;
        switch (action)
        {
            case "reload": browser.Reload(); break;
            case "back" when browser.CanGoBack: browser.GoBack(); break;
            case "forward" when browser.CanGoForward: browser.GoForward(); break;
            case "focus": t.View.Controller!.MoveFocus(CoreWebView2MoveFocusReason.Programmatic); break;
            case "web-external" when !AccountTest && Bridge.WebUrl(browser.Source):
                _ = OpenLink(browser.Source, null, new JsonObject { ["type"] = "external" });
                break;
        }
    }
}
