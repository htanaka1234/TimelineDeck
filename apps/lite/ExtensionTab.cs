using Microsoft.Web.WebView2.Core;
using System.Text.Json.Nodes;

namespace TimelineDeck.Lite;

sealed partial class Program
{
    const string ImageDownloaderId = "cnpniohnfphhjihaiiggeabnkjhpaldj";
    static readonly SemaphoreSlim tabSearch = new(1);

    static Task<string>? pageHelper;
    static Task<string> PageHelper() => pageHelper ??= File.ReadAllTextAsync(Path.Combine(Assets, "extension-page.js"));

    static async Task<JsonNode?> RunScript(CoreWebView2 browser, string code, int? context = null)
    {
        var request = new JsonObject { ["expression"] = code, ["awaitPromise"] = true, ["returnByValue"] = true };
        if (context != null) request["contextId"] = context;
        var reply = JsonNode.Parse(await browser.CallDevToolsProtocolMethodAsync("Runtime.evaluate", request.ToJsonString()))!;
        if (reply["exceptionDetails"] is JsonObject error)
        {
            var message = ((string?)error["exception"]?["description"] ?? (string?)error["text"] ?? "").Split('\n')[0];
            throw new InvalidOperationException(message.StartsWith("Error: ", StringComparison.Ordinal) ? message[7..] : message);
        }
        return reply["result"]?["value"];
    }

    // Match the tile to its extension tab ID by briefly changing its mute state.
    // Unlike the URL or title, extensions can read this without extra permissions.
    static async Task<int> FindTab(CoreWebView2 page, Tile tile)
    {
        const string query = "chrome.tabs.query({}).then(tabs => Object.fromEntries(tabs.map(tab => [tab.id, tab.mutedInfo.muted])))";
        await tabSearch.WaitAsync();
        var muted = tile.Browser.IsMuted;
        try
        {
            var before = (await RunScript(page, query))!.AsObject();
            tile.Browser.IsMuted = !muted;
            for (int i = 0; i < 50; i++)
            {
                var changed = (await RunScript(page, query))!.AsObject()
                    .Where(tab => before[tab.Key] is { } old && (bool)old == muted && (bool)tab.Value! != muted).ToArray();
                if (changed.Length == 1) return int.Parse(changed[0].Key);
                if (changed.Length > 1) break;
                await Task.Delay(20);
            }
            throw new InvalidOperationException("Cannot identify the extension tab");
        }
        finally
        {
            tile.Browser.IsMuted = muted;
            tabSearch.Release();
        }
    }

    // Use an inert extension page to select the tab before any extension code runs in the popup.
    static async Task<JsonObject> SelectTab(CoreWebView2 browser, string origin, Tile tile)
    {
        var ready = new TaskCompletionSource<bool>(TaskCreationOptions.RunContinuationsAsynchronously);
        void Loaded(CoreWebView2 sender, CoreWebView2NavigationCompletedEventArgs e) => ready.TrySetResult(e.IsSuccess);
        browser.NavigationCompleted += Loaded;
        try
        {
            browser.Navigate(origin + "manifest.json");
            if (!await ready.Task.WaitAsync(TimeSpan.FromSeconds(5))) throw new InvalidOperationException("Extension unavailable");
        }
        finally { browser.NavigationCompleted -= Loaded; }
        tile.TabId ??= await FindTab(browser, tile);
        return (await RunScript(browser, $$"""
            (async () => {
              const {id, windowId} = await chrome.tabs.get({{tile.TabId}})
              const cache = await caches.open('timelinedeck')
              await cache.put('https://timelinedeck.invalid/tab', new Response(JSON.stringify({id, windowId})))
              return {id, windowId, popup: await chrome.action?.getPopup({tabId: id}) ?? ''}
            })()
            """))!.AsObject();
    }

    async Task<Action> ConnectExtension(CoreWebView2 browser, ExtensionSource extension, string url, JsonObject tab, Tile tile, Func<bool> active)
    {
        bool Has(string field, string value) => extension.Manifest[field] is JsonArray list && list.Any(p => (string?)p == value);
        var activeTab = Has("permissions", "activeTab") && Bridge.WebUrl(tile.Browser.Source);
        var capture = activeTab || Has("host_permissions", "<all_urls>");
        var script = activeTab && Has("permissions", "scripting");
        var page = new Uri(url).AbsolutePath;
        var downloader = script && extension.StoreId == ImageDownloaderId && Has("permissions", "downloads") &&
            page == "/src/Popup/index.html";
        var popup = new JsonObject
        {
            ["id"] = (int)tab["id"]!, ["windowId"] = (int)tab["windowId"]!,
            ["capture"] = capture, ["script"] = script, ["downloader"] = downloader
        };
        if (activeTab)
            popup["page"] = new JsonObject { ["url"] = tile.Browser.Source, ["title"] = tile.Browser.DocumentTitle };
        await browser.AddScriptToExecuteOnDocumentCreatedAsync(
            "if (location.protocol === 'chrome-extension:' && window === top) {\n" +
            $"globalThis.timelineDeckPopup = {popup.ToJsonString()}\n{await TabHelper()}\n}}");
        browser.Settings.IsWebMessageEnabled = true;

        // Scripts and messages use one isolated world per extension, as Chrome's content scripts do.
        var binding = "timelineDeck_" + extension.Id;
        async Task<int> World()
        {
            var context = await IsolatedWorld(tile, binding);
            // Without Runtime.enable, a binding reaches only worlds that already exist.
            await tile.Browser.CallDevToolsProtocolMethodAsync("Runtime.addBinding",
                new JsonObject { ["name"] = binding, ["executionContextName"] = binding }.ToJsonString());
            var host = new JsonObject { ["id"] = extension.Id, ["send"] = binding };
            await RunScript(tile.Browser, $"globalThis.timelineDeckHost = {host.ToJsonString()}\n{await PageHelper()}", context);
            return context;
        }
        Action disconnect = () => { };
        if (script)
        {
            var calls = tile.Browser.GetDevToolsProtocolEventReceiver("Runtime.bindingCalled");
            void Called(CoreWebView2 sender, CoreWebView2DevToolsProtocolEventReceivedEventArgs e)
            {
                var data = JsonNode.Parse(e.ParameterObjectAsJson)!;
                if ((string?)data["name"] == binding && active()) browser.PostWebMessageAsJson((string)data["payload"]!);
            }
            calls.DevToolsProtocolEventReceived += Called;
            disconnect = () => calls.DevToolsProtocolEventReceived -= Called;
        }

        async Task<JsonNode?> Run(JsonObject request)
        {
            switch ((string?)request["method"])
            {
                case "open":
                    var next = (string)request["url"]!;
                    Microsoft.UI.Dispatching.DispatcherQueue.GetForCurrentThread().TryEnqueue(async () =>
                    {
                        try
                        {
                            if (active()) await ShowExtension(tile.Profile == "" ? Extensions.WebProfile : tile.Profile,
                                extension, next, tile, null);
                        }
                        catch (Exception ex) { Console.Error.WriteLine(ex.Message); }
                    });
                    return null;
                case "capture" when capture:
                    return await CaptureTile(tile, (string?)request["format"], (int?)request["quality"]);
                case "script" when script:
                    var context = (bool?)request["main"] == true ? null : (int?)await World();
                    JsonNode? result = null;
                    foreach (var code in request["code"]!.AsArray()) result = await RunScript(tile.Browser, (string)code!, context);
                    return result?.DeepClone();
                case "send" when script:
                    return (await RunScript(tile.Browser,
                        $"timelineDeckPage.receive({request["message"]?.ToJsonString() ?? "null"})", await World()))?.DeepClone();
                case "save" when downloader:
                    await SaveImages(tile, request["urls"]!.AsArray().Select(u => (string)u!).Distinct().ToArray(), active);
                    return null;
                default: throw new InvalidOperationException("Permission denied");
            }
        }

        browser.WebMessageReceived += async (_, e) =>
        {
            if (!active() || !e.Source.StartsWith("chrome-extension://" + extension.Id + "/", StringComparison.Ordinal)) return;
            var reply = new JsonObject();
            try
            {
                var request = JsonNode.Parse(e.WebMessageAsJson)!.AsObject();
                if (script && (string?)request["method"] == "reply")
                {
                    await RunScript(tile.Browser, $"timelineDeckPage.settle({request.ToJsonString()})", await World());
                    return;
                }
                reply["id"] = (int)request["id"]!;
                reply["result"] = await Run(request);
            }
            catch (Exception ex) { reply["error"] = ex.Message; }
            if (active()) browser.PostWebMessageAsJson(reply.ToJsonString());
        };
        return disconnect;
    }

    static async Task<int> IsolatedWorld(Tile tile, string name)
    {
        var tree = JsonNode.Parse(await tile.Browser.CallDevToolsProtocolMethodAsync("Page.getFrameTree", "{}"))!;
        var request = new JsonObject
        {
            ["frameId"] = (string)tree["frameTree"]!["frame"]!["id"]!, ["worldName"] = name
        };
        var world = await tile.Browser.CallDevToolsProtocolMethodAsync("Page.createIsolatedWorld", request.ToJsonString());
        return (int)JsonNode.Parse(world)!["executionContextId"]!;
    }

    static async Task<string> CaptureTile(Tile tile, string? format, int? quality)
    {
        var type = format == "png" ? "png" : "jpeg";
        var request = new JsonObject { ["format"] = type };
        if (type == "jpeg") request["quality"] = Math.Clamp(quality ?? 92, 0, 100);
        var image = JsonNode.Parse(await tile.Browser.CallDevToolsProtocolMethodAsync("Page.captureScreenshot", request.ToJsonString()))!;
        return $"data:image/{type};base64," + (string)image["data"]!;
    }

    async Task SaveImages(Tile tile, string[] urls, Func<bool> active)
    {
        if (picking || urls.Length is 0 or > 2000) throw new InvalidOperationException();
        var origin = new Uri(tile.Browser.Source).GetLeftPart(UriPartial.Authority);
        foreach (var url in urls)
        {
            // Read pixels in the page's origin. A tainted canvas cannot be exported.
            var data = (string?)await RunScript(tile.Browser, $$"""
                (() => {
                  const img = Array.from(document.images).find(i => (i.currentSrc || i.src) === {{LiteJson.Encode(url)}})
                  if (!img?.complete || !img.naturalWidth || img.naturalWidth * img.naturalHeight > 32000000)
                    throw Error('Image unavailable')
                  const canvas = document.createElement('canvas')
                  canvas.width = img.naturalWidth
                  canvas.height = img.naturalHeight
                  canvas.getContext('2d').drawImage(img, 0, 0)
                  return canvas.toDataURL('image/png')
                })()
                """, await IsolatedWorld(tile, "TimelineDeck images"));
            const string prefix = "data:image/png;base64,";
            if (!active() || data?.StartsWith(prefix, StringComparison.Ordinal) != true) throw new InvalidOperationException("Invalid image");
            if (!await SaveImage(Convert.FromBase64String(data[prefix.Length..]), origin, active)) return;
        }
    }

    async Task<bool> SaveImage(byte[] png, string origin, Func<bool> active)
    {
        var name = "image.png";
        var (location, ask) = ReadDownloads();
        var directory = location ?? SystemDownloads;
        if (ask || !CanDownloadTo(directory))
        {
            picking = true;
            try
            {
                var path = await ConfirmDownload(origin, directory, name);
                if (path == null || !active()) return false;
                // Only a native Save As confirmation may authorize replacing a file.
                if (File.Exists(path)) { File.WriteAllBytes(path, png); return true; }
                directory = Path.GetDirectoryName(path)!;
                name = Path.GetFileName(path);
            }
            finally { picking = false; }
        }
        var pending = Path.Combine(directory, $".deck-{Guid.NewGuid()}.png");
        File.WriteAllBytes(pending, png);
        PublishDownload(pending, directory, name);
        return true;
    }
}
