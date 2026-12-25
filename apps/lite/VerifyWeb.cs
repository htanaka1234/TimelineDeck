using System.Text.Json.Nodes;
using Windows.Graphics;

namespace TimelineDeck.Lite;

sealed partial class Program
{
    (string Origin, string Path)? downloadPrompt;
    bool approveDownload;

    string? TestDownload(string origin, string directory, string name)
    {
        downloadPrompt = (origin, Path.Combine(directory, name));
        return approveDownload ? Path.Combine(directory, "approved.txt") : null;
    }

    async Task VerifyDownloads(Tile tile)
    {
        var browser = tile.Browser;
        if (!AccountTest || !LocalWeb(browser.Source)) throw new InvalidOperationException();
        var origin = new Uri(browser.Source).GetLeftPart(UriPartial.Authority);
        var system = Directory.CreateDirectory(Path.Combine(folder, "Downloads")).FullName;
        var custom = Directory.CreateDirectory(Path.Combine(folder, "custom")).FullName;
        browser.Profile.DefaultDownloadFolderPath = Directory.CreateDirectory(Path.Combine(folder, "browser")).FullName;

        async Task Settings(string action, string directory, bool ask)
        {
            await Shell.ExecuteScriptAsync($$"""
                window.downloadsResult = null
                deck.capabilities.downloads.downloads('{{action}}').then(value => window.downloadsResult = value)
                """);
            await Until("download settings " + action, async () =>
                await Shell.ExecuteScriptAsync("window.downloadsResult !== null") == "true");
            var result = JsonNode.Parse(await Shell.ExecuteScriptAsync("window.downloadsResult"))!;
            if ((string?)result["folder"] != directory || (bool?)result["system"] != (directory == system) ||
                (bool?)result["ask"] != ask) throw new Exception("Unexpected download settings " + result);
        }

        async Task Download(string name, string directory, bool click, string? saved = null)
        {
            downloadPrompt = null;
            approveDownload = saved == "approved.txt";
            await browser.ExecuteScriptAsync($$"""
                document.body.innerHTML = '<a style="position:fixed;inset:0" href="/{{name}}">Download</a>'
                """);
            if (click)
            {
                var input = tile.View.InputWindow;
                SendMessageW(input, 0x201, 1, (32 << 16) | 32);
                SendMessageW(input, 0x202, 0, (32 << 16) | 32);
            }
            else await browser.ExecuteScriptAsync("document.querySelector('a').click()");
            var file = Path.Combine(directory, saved ?? name);
            await Until("download " + file, () => Task.FromResult(!picking &&
                (downloadPrompt != null && !approveDownload || File.Exists(file))));
            var prompted = saved == null || approveDownload;
            if (prompted != (downloadPrompt != null) ||
                prompted && downloadPrompt != (origin, Path.Combine(directory, name)))
                throw new Exception("Wrong download prompt " + downloadPrompt);
            if (saved == null ? File.Exists(file) : File.ReadAllText(file) != "Web tile")
                throw new Exception("Wrong download result " + file);
        }

        await Settings("get", system, false);
        await Download("example.txt", system, false);
        var existing = Path.Combine(system, "example.txt");
        File.WriteAllText(existing, "keep");
        await Download("example.txt", system, true, "example (1).txt");
        if (File.ReadAllText(existing) != "keep") throw new Exception("Overwrote an existing download");
        await Settings("choose", custom, false);
        await Download("example.txt", custom, true, "example.txt");
        var competing = Path.Combine(custom, "race.txt");
        browser.DownloadStarting += (_, e) =>
        {
            if (e.DownloadOperation.Uri == origin + "/race.txt") File.WriteAllText(competing, "created during download");
        };
        await Download("race.txt", custom, true, "race (1).txt");
        if (File.ReadAllText(competing) != "created during download") throw new Exception("Lost a competing download");
        await Download("script.js", custom, true);
        await Settings("ask", custom, true);
        await Settings("get", custom, true);
        await Download("cancel.txt", custom, true);
        await Download("rename.txt", custom, true, "approved.txt");
        await Settings("direct", custom, false);
        await browser.ExecuteScriptAsync("document.body.textContent='RED'");
        await Settings("reset", system, false);
        await Settings("get", system, false);
        Log("web-downloads", ("verified", true));
    }

    async Task MeasureWebAdd(Func<string, Task> change, JsonObject spec)
    {
        var samples = new double[50];
        string? size = null;
        for (int i = -1; i < samples.Length; i++)
        {
            var key = Guid.NewGuid().ToString();
            spec["id"] = key;
            var start = await Shell.ExecuteScriptAsync($$"""
                window.addStart = performance.timeOrigin + performance.now()
                deck.change('{{deck}}',{type:'add-column',column:{{spec.ToJsonString()}}})
                window.addStart
                """);
            double elapsed = 0;
            await Until("new web tile paint", async () =>
            {
                if (!tiles.TryGetValue(key, out var tile) || !tile.Loaded || !tile.Exposed) return false;
                var value = await tile.Browser.ExecuteScriptAsync($$"""
                    !document.hidden && document.body.textContent==='RED' &&
                    getComputedStyle(document.body).backgroundColor==='rgb(255, 0, 0)' &&
                    performance.timeOrigin + performance.getEntriesByName('first-contentful-paint')[0]?.startTime - {{start}}
                    """);
                return double.TryParse(value, System.Globalization.CultureInfo.InvariantCulture, out elapsed) && elapsed > 0;
            });
            var dimensions = await tiles[key].Browser.ExecuteScriptAsync("[innerWidth,innerHeight,devicePixelRatio]");
            size ??= dimensions;
            if (size != dimensions) throw new Exception("Web tile size changed");
            if (i >= 0) samples[i] = Math.Round(elapsed, 2);
            await change($"{{type:'remove-column',id:'{key}'}}");
            await Until("tile removed", () => Task.FromResult(!tiles.ContainsKey(key)));
        }
        Log("web-perf", ("samples", samples), ("size", size));
    }

    async Task VerifyWeb(Func<string, Task> change)
    {
        var specs = JsonNode.Parse(Environment.GetEnvironmentVariable("LITE_WEB_TILES")!)!.AsArray();
        window.ResizeClient(new SizeInt32(1280, 680));
        foreach (var column in state["decks"]![0]!["columns"]!.AsArray())
            await change($"{{type:'remove-column',id:'{column!["id"]}'}}");
        async Task<Tile> Open(int i, string color)
        {
            var spec = specs[i]!;
            var key = (string)spec["id"]!;
            await change($"{{type:'add-column',column:{spec.ToJsonString()}}}");
            await Until(color, async () => tiles.TryGetValue(key, out var t) && t.Web && t.Loaded && t.Exposed &&
                t.View.Controller!.IsVisible && await t.Browser.ExecuteScriptAsync(
                    $"!document.hidden && document.body.textContent==='{color}' && getComputedStyle(document.body).backgroundColor==='rgb({(i == 0 ? "255, 0, 0" : "0, 0, 255")})'") == "true");
            var tile = tiles[key];
            bool received = false;
            tile.Browser.WebMessageReceived += (_, _) => received = true;
            var probe = await tile.Browser.ExecuteScriptAsync("""
                (() => {
                  try { window.chrome?.webview?.postMessage('bridge-probe') } catch {}
                  return typeof window.deck === 'undefined'
                })()
                """);
            await Task.Delay(100);
            if (tile.Browser.Settings.IsWebMessageEnabled || tile.Browser.Settings.AreHostObjectsAllowed ||
                received || probe != "true") throw new Exception("Unexpected bridge in Web tile");
            return tile;
        }

        if (args.Contains("--web-add"))
        {
            await MeasureWebAdd(change, specs[0]!.AsObject());
            return;
        }
        var red = await Open(0, "RED");
        var browser = red.Browser;
        if (args.Contains("--web-perf"))
        {
            var samples = new double[50];
            string previous = "0";
            for (int i = -1; i < samples.Length; i++)
            {
                if (i >= 0) browser.Reload();
                double paint = 0;
                await Until("web paint", async () =>
                {
                    var value = await browser.ExecuteScriptAsync(
                        $"performance.timeOrigin>{previous} && !document.hidden && document.body?.textContent==='RED' && performance.getEntriesByName('first-contentful-paint')[0]?.startTime");
                    return double.TryParse(value, System.Globalization.CultureInfo.InvariantCulture, out paint) && paint > 0;
                });
                previous = await browser.ExecuteScriptAsync("performance.timeOrigin");
                if (i >= 0) samples[i] = paint;
            }
            Log("web-perf", ("samples", samples), ("size", await browser.ExecuteScriptAsync("[innerWidth,innerHeight,devicePixelRatio]")));
            return;
        }

        if (args.Contains("--web-store"))
        {
            await VerifyStoreExtensions(red);
            return;
        }
        await VerifyDownloads(red);
        var blue = await Open(1, "BLUE");
        await VerifyExtensions(red, blue);
        var id = (string)specs[0]!["id"]!;
        var target = blue.Url;
        await Shell.ExecuteScriptAsync($$"""
            window.webResult = null
            deck.capabilities.web.webAddress('{{id}}','javascript:alert(1)').then(async invalid => {
              window.webResult = !invalid && await deck.capabilities.web.webAddress('{{id}}','{{target}}')
            })
            """);
        await Until("address", async () => await Shell.ExecuteScriptAsync("window.webResult") == "true" &&
            browser.Source == target && browser.CanGoBack && red.Loaded);
        await Shell.ExecuteScriptAsync($"deck.command('{id}','back')");
        await Until("back", () => Task.FromResult(browser.Source == (string)specs[0]!["url"]! && browser.CanGoForward && red.Loaded));
        await Shell.ExecuteScriptAsync($"deck.command('{id}','forward')");
        await Until("forward", () => Task.FromResult(browser.Source == target && red.Loaded));
        var blueId = (string)specs[1]!["id"]!;
        var redUrl = (string)specs[0]!["url"]!;
        await change("{type:'preferences',patch:{preferredBrowser:'web'}}");
        await change($"{{type:'link-priority',id:'{id}',level:'deck'}}");
        await change($"{{type:'edit-column',id:'{blueId}',patch:{{blockNewWindows:false}}}}");
        await Until("allow new windows", () => Task.FromResult((bool?)blue.Config["blockNewWindows"] == false));
        await blue.Browser.ExecuteScriptAsync($$"""
            document.body.innerHTML='<a style="position:fixed;inset:0" target="_blank" href="{{redUrl}}">open</a>'
            """);
        foreach (var input in new[] { "mousePressed", "mouseReleased" })
            await blue.Browser.CallDevToolsProtocolMethodAsync("Input.dispatchMouseEvent",
                $$"""{"type":"{{input}}","x":24,"y":24,"button":"left","clickCount":1}""");
        await Until("deck link tile", async () => red.Loaded && browser.Source == redUrl &&
            await browser.ExecuteScriptAsync("document.body.textContent") == "\"RED\"");
        if (blue.Browser.Source != target || tiles.Count != 2) throw new Exception("Wrong new-window destination");
        await change($"{{type:'link-priority',id:'{id}',level:'all'}}");
        var origin = await browser.ExecuteScriptAsync("performance.timeOrigin");
        var second = Guid.NewGuid().ToString();
        await change($"{{type:'create-deck',id:'{second}',title:'Web'}}");
        var other = await OpenDeck(second);
        var pos = other.window.Position;
        await Shell.ExecuteScriptAsync($$"""
            window.moved=null
            deck.capabilities.tileDrag.dropTile('{{deck}}','{{id}}',{x:{{pos.X + 100}},y:{{pos.Y + 200}},title:'Web'}).then(ok=>window.moved=ok)
            """);
        await Until("web transfer", async () => await Shell.ExecuteScriptAsync("window.moved") == "true" &&
            other.tiles.GetValueOrDefault(id) == red && red.Exposed && !tiles.ContainsKey(id));
        if (await browser.ExecuteScriptAsync("performance.timeOrigin") != origin || !browser.CanGoBack)
            throw new Exception("Web history lost on transfer");
        await Until("transferred toolbar", async () => await other.Shell.ExecuteScriptAsync(
            "document.querySelector('.web-toolbar button')?.disabled === false") == "true");
        await Shell.ExecuteScriptAsync($"deck.link('{target}',undefined,false,'{blueId}')");
        await Until("global link tile", async () => red.Loaded && browser.Source == target &&
            await browser.ExecuteScriptAsync("document.body.textContent") == "\"BLUE\"");
        browser.Navigate(redUrl);
        await Until("browse away", async () => browser.Source == redUrl &&
            await browser.ExecuteScriptAsync("document.body.textContent") == "\"RED\"");
        other.Park();
        await Shell.ExecuteScriptAsync($"deck.link('{target}',undefined,false,'{blueId}')");
        await Until("reopen global link tile at requested URL", async () => other.window.IsVisible &&
            browser.Source == target && await browser.ExecuteScriptAsync("document.body.textContent") == "\"BLUE\"");
        await Shell.ExecuteScriptAsync($"deck.link('{redUrl}',undefined,true,'{blueId}')");
        await Until("Shift opens adjacent tile", () => Task.FromResult(tiles.Count == 2 &&
            tiles.Values.Any(t => t != blue && t.Loaded && t.Browser.Source == redUrl)));
        var columns = state["decks"]![0]!["columns"]!.AsArray();
        if ((string?)columns[1]!["url"] != redUrl || columns[1]!["linkPriority"] != null || browser.Source != target)
            throw new Exception("Shift changed link priority or replaced the global tile");
        Log("web-verified", ("isolated", true), ("history", true), ("transfer", true), ("links", true));
    }
}
