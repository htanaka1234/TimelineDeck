using Microsoft.Web.WebView2.Core;
using System.Text.Json.Nodes;

namespace TimelineDeck.Lite;

sealed partial class Program
{
    static bool LocalWeb(string url) => Uri.TryCreate(url, UriKind.Absolute, out var uri) &&
        uri.Scheme == "http" && uri.Host == "127.0.0.1";

    // Start controller creation while React lays out the committed column.
    void PrepareWeb(string key)
    {
        if (fixtures || StorageTest || panels.Active || tiles.ContainsKey(key)) return;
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
        if (panels.Active || request["tile"]?.ToString() is not string key ||
            request["url"]?.GetValueKind() != System.Text.Json.JsonValueKind.String ||
            !state["decks"]!.AsArray().Any(d => (string?)d!["id"] == deck &&
                d["columns"]!.AsArray().Any(c => (string?)c!["id"] == key && (string?)c["kind"] == "web"))) return false;
        var json = await Shell.ExecuteScriptAsync(
            $"liteWebAddress({state.ToJsonString()},{LiteJson.Encode(deck)},{request.ToJsonString()})");
        if (JsonNode.Parse(json) is not JsonObject change || !await Apply(new JsonObject
            { ["deck"] = deck, ["change"] = change, ["clear"] = new JsonArray() })) return false;
        Publish();
        if (tiles.TryGetValue(key, out var t) && t.Web && t.Ready && (string?)change["patch"]?["url"] == t.Url)
            t.Browser.Navigate(t.Url);
        return true;
    }

    void AttachWeb(string key, Tile t, Func<bool> current)
    {
        var browser = t.Browser;
        browser.Settings.IsWebMessageEnabled = false;
        browser.Settings.AreHostObjectsAllowed = false;
        browser.Settings.IsZoomControlEnabled = false;
        t.View.Controller!.AllowExternalDrop = false;
        browser.PermissionRequested += (_, e) => e.State = CoreWebView2PermissionState.Deny;
        bool Allowed(string url) => Bridge.WebUrl(url) && (!AccountTest || LocalWeb(url));
        browser.NavigationStarting += (_, e) =>
        {
            e.Cancel = !current() || !Allowed(e.Uri);
            if (e.Cancel) return;
            t.Navigation = e.NavigationId;
            t.Failed = t.Loaded = false;
            t.LastTick = Environment.TickCount64;
        };
        browser.NewWindowRequested += (_, e) =>
        {
            e.Handled = true;
            if (!current() || !t.Exposed || !e.IsUserInitiated || !Allowed(e.Uri)) return;
            if ((bool?)t.Config["blockNewWindows"] != false) browser.Navigate(e.Uri);
            else if (!AccountTest) Links.Open(t.Owner.state, e.Uri, t.Profile);
        };
        browser.HistoryChanged += (_, _) => { if (current()) t.Owner.ReportWeb(key, t); };
        browser.NavigationCompleted += (_, e) =>
        {
            if (!current() || e.NavigationId != t.Navigation) return;
            t.Loaded = true;
            t.Failed = !e.IsSuccess;
            t.Owner.firstReady.TrySetResult();
            t.Owner.ReportWeb(key, t);
        };
        t.Ready = true;
        t.Owner.Configure(t);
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
                Links.Open(state, browser.Source, t.Profile);
                break;
        }
    }
}
