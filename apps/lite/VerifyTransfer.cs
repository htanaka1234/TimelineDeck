using System.Text.Json.Nodes;
using Windows.Graphics;

namespace TimelineDeck.Lite;

sealed partial class Program
{
    async Task VerifyTransfer(string account)
    {
        var home = state["decks"]![0]!["columns"]!.AsArray().Single()!;
        var key = (string)home["id"]!;
        var browser = tiles[key].Browser;
        var other = await OpenDeck((string)state["decks"]![1]!["id"]!);
        var hosts = new[] { this, other };
        for (int i = 0; i < hosts.Length; i++)
        {
            var host = hosts[i];
            host.window.Move(new PointInt32(i * 760, 0));
            host.window.ResizeClient(new SizeInt32(i == 0 ? 760 : 840, 600));
            var anchor = home.DeepClone();
            string id = Guid.NewGuid().ToString();
            anchor["id"] = id;
            anchor["profile"] = account;
            anchor["kind"] = "bookmarks";
            anchor["url"] = "https://x.com/i/bookmarks";
            anchor["refreshSeconds"] = 0;
            await host.Shell.ExecuteScriptAsync($"deck.change('{host.deck}',{{type:'add-column',column:{anchor.ToJsonString()}}})");
            await Until("bookmark anchor", async () => host.tiles.TryGetValue(id, out var t) && t.Ready && t.Exposed &&
                await t.Browser.ExecuteScriptAsync("document.body.dataset.account==='bob'") == "true");
        }

        var origin = await browser.ExecuteScriptAsync("performance.timeOrigin");
        var samples = new double[50];
        var sizes = new string[2];
        for (int n = 0; n <= samples.Length; n++)
        {
            var source = hosts[n % 2];
            int to = 1 - n % 2;
            var target = hosts[to];
            var position = target.window.Position;
            await browser.ExecuteScriptAsync("""
                window.painted = null
                window.onresize = () => requestAnimationFrame(() => requestAnimationFrame(() => {
                  if (!document.hidden && !window.painted)
                    window.painted = { at: performance.timeOrigin + performance.now(), size: [innerWidth, innerHeight, devicePixelRatio] }
                }))
                """);
            await source.Shell.ExecuteScriptAsync($$"""
                window.dropStart = null
                window.dropOK = null
                ;(async () => {
                  const drag = deck.capabilities.tileDrag
                  const point = {x: {{position.X + 100}}, y: {{position.Y + 280}}}
                  drag.dragTile('{{source.deck}}', {tile:'{{key}}', ...point})
                  await new Promise(requestAnimationFrame)
                  window.dropStart = performance.timeOrigin + performance.now()
                  window.dropOK = await drag.dropTile('{{source.deck}}','{{key}}',{...point,title:'Home'})
                })().catch(() => window.dropOK = false)
                """);
            await Until("drop response", async () => await source.Shell.ExecuteScriptAsync("window.dropOK !== null") == "true");
            if (await source.Shell.ExecuteScriptAsync("window.dropOK") != "true") throw new Exception($"Drop {n} rejected");
            await Until("target paint " + n, async () => target.tiles.TryGetValue(key, out var t) && t.Exposed &&
                t.View.Controller!.IsVisible && await browser.ExecuteScriptAsync("!!window.painted") == "true");
            if (source.tiles.ContainsKey(key) || await browser.ExecuteScriptAsync("performance.timeOrigin") != origin)
                throw new Exception("Transfer lost home page");
            var start = (double)JsonNode.Parse(await source.Shell.ExecuteScriptAsync("window.dropStart"))!;
            var end = JsonNode.Parse(await browser.ExecuteScriptAsync("window.painted"))!;
            var size = end["size"]!.ToJsonString();
            var elapsed = (double)end["at"]! - start;
            if (elapsed <= 0 || sizes[to] != null && sizes[to] != size)
                throw new Exception($"Invalid transfer {n}: {elapsed} ms, {size}");
            sizes[to] = size;
            if (n > 0) samples[n - 1] = elapsed;
        }
        if (sizes[0] == sizes[1]) throw new Exception("Missing size change");
        Log("transfer-perf", ("left", sizes[0]), ("right", sizes[1]), ("samples", samples), ("p95", samples.Order().ElementAt(47)));
    }
}
