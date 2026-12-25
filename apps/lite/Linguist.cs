using Microsoft.Web.WebView2.Core;
using System.Runtime.InteropServices;

namespace TimelineDeck.Lite;

sealed partial class Program
{
    const string LinguistId = "gbefmodhlophhakmoecijeppjblibmie";

    string? Linguist(Tile tile)
    {
        var profile = tile.Profile == "" ? Extensions.WebProfile : tile.Profile;
        foreach (var key in Addons.Keys)
        {
            var item = Addons.Entry(key);
            if ((string?)item["storeId"] == LinguistId && Addons.Enabled(key, profile) &&
                (string?)item["ids"]?[profile] == LinguistId) return LinguistId;
        }
        return null;
    }

    // WebView2's own page menu already goes back and reloads.
    void PageItems(Tile tile, CoreWebView2ContextMenuRequestedEventArgs request)
    {
        var page = tile.Browser.Source;
        if (!Bridge.WebUrl(page)) return;
        void Add(int index, string label, Action run)
        {
            var item = sessions.CreateContextMenuItem(label, null, CoreWebView2ContextMenuItemKind.Command);
            item.CustomItemSelected += (_, _) => run();
            request.MenuItems.Insert(index, item);
        }
        Add(0, English ? "Copy page link" : "ページのリンクをコピー", () =>
        {
            var data = new Windows.ApplicationModel.DataTransfer.DataPackage();
            data.SetText(page);
            Windows.ApplicationModel.DataTransfer.Clipboard.SetContent(data);
        });
        Add(1, English ? "Open in external browser" : "外部ブラウザで開く", () =>
            _ = OpenLink(page, null, new System.Text.Json.Nodes.JsonObject { ["type"] = "external" }));
        request.MenuItems.Insert(2, sessions.CreateContextMenuItem("", null, CoreWebView2ContextMenuItemKind.Separator));
    }

    async void TranslationMenu(Tile tile, CoreWebView2ContextMenuRequestedEventArgs request, string id)
    {
        var deferral = request.GetDeferral();
        var navigation = tile.Navigation;
        bool Current() => !closed && !parked && tile.Navigation == navigation && tile.Exposed &&
            tiles.ContainsValue(tile) && Linguist(tile) == id;
        try
        {
            var translated = await Translation(tile, id, null);
            if (!Current() || translated == null) return;
            var label = translated.Value ? English ? "Show original" : "原文を表示" :
                English ? "Translate to Japanese" : "日本語に翻訳";
            var item = sessions.CreateContextMenuItem(label, null, CoreWebView2ContextMenuItemKind.Command);
            item.CustomItemSelected += async (_, _) =>
            {
                if (Current()) await Translation(tile, id, !translated.Value);
            };
            request.MenuItems.Insert(0, item);
        }
        catch (COMException) { }
        finally { deferral.Complete(); }
    }

    // Use the extension's own tab visibility. Never send a message if two tabs share the URL.
    async Task<bool?> Translation(Tile tile, string id, bool? enable)
    {
        var page = tile.Browser.Source;
        var navigation = tile.Navigation;
        var view = new TileWindow(Handle);
        try
        {
            await view.InitializeAsync(sessions, tile.Profile == "" ? "web:" + scope : scope + tile.Profile);
            var browser = view.Controller!.CoreWebView2;
            var url = "chrome-extension://" + id + "/manifest.json";
            var ready = new TaskCompletionSource<bool>(TaskCreationOptions.RunContinuationsAsynchronously);
            browser.NavigationStarting += (_, e) => e.Cancel = e.Uri != url;
            browser.NavigationCompleted += (_, e) => ready.TrySetResult(e.IsSuccess);
            browser.Settings.IsWebMessageEnabled = false;
            browser.Settings.AreHostObjectsAllowed = false;
            browser.Navigate(url);
            if (!await ready.Task.WaitAsync(TimeSpan.FromSeconds(2)) || browser.Source != url || closed ||
                tile.Navigation != navigation || !tiles.ContainsValue(tile) || tile.Browser.Source != page) return null;
            var result = new TaskCompletionSource<bool?>(TaskCreationOptions.RunContinuationsAsynchronously);
            browser.DocumentTitleChanged += (_, _) =>
            {
                if (browser.DocumentTitle.StartsWith("air:"))
                    result.TrySetResult(browser.DocumentTitle switch { "air:true" => true, "air:false" => false, _ => null });
            };
            var message = enable switch
            {
                true => "{action:'enableTranslatePage',data:{from:'auto',to:'ja'}}",
                false => "{action:'disableTranslatePage'}",
                _ => "{action:'getPageTranslateState'}"
            };
            await browser.ExecuteScriptAsync($$"""
                void (async () => {
                  const tabs = (await chrome.tabs.query({})).filter(t => t.url === {{LiteJson.Encode(page)}})
                  if (tabs.length !== 1) return
                  return (await chrome.tabs.sendMessage(tabs[0].id, {{message}}))?.isTranslated
                })().catch(() => undefined).then(value => document.title = 'air:' + value)
                """);
            return await result.Task.WaitAsync(TimeSpan.FromMilliseconds(750));
        }
        catch (Exception ex) when (ex is COMException or InvalidOperationException or TimeoutException) { return null; }
        finally { view.Close(); }
    }
}
