using System.Text.Json.Nodes;

namespace TimelineDeck.Lite;

sealed partial class Program
{
    async Task MeasureMedia(Func<string, Task> change, string account)
    {
        var tile = tiles.Values.Single(t => t.Profile == account);
        var page = tile.Browser;
        await change("{type:'preferences',patch:{mediaViewer:true,download:true}}");
        await page.ExecuteScriptAsync("""
            window.fixtureBytes = new Uint8Array(32 * 1024 * 1024)
            for (let i = 0; i < fixtureBytes.length; i++) fixtureBytes[i] = i % 251
            """);
        var expected = new byte[32 * 1024 * 1024];
        for (int i = 0; i < expected.Length; i++) expected[i] = (byte)(i % 251);
        var samples = new double[50];
        for (int i = 0; i <= samples.Length; i++)
        {
            await page.ExecuteScriptAsync("""
                window.measured = null
                ;(async () => {
                  const start = performance.now()
                  const result = await liteMediaProbe({format:'mp4', bytes:fixtureBytes.buffer})
                  window.measured = result === 'ok' ? performance.now() - start : -1
                })().catch(() => window.measured = -1)
                """);
            await Until("media wire transfer", async () => await page.ExecuteScriptAsync("window.measured !== null") == "true");
            double ms = (double)JsonNode.Parse(await page.ExecuteScriptAsync("window.measured"))!;
            if (ms <= 0 || mediaTarget == null || !File.ReadAllBytes(mediaTarget).AsSpan().SequenceEqual(expected))
                throw new Exception("Invalid saved media at iteration " + i);
            File.Delete(mediaTarget);
            if (i > 0) samples[i - 1] = ms;
        }
        var native = await page.ExecuteScriptAsync("typeof Uint8Array.prototype.toBase64 === 'function'");
        Log("media-perf", ("nativeBase64", native == "true"), ("samples", samples), ("p95", samples.Order().ElementAt(47)));
    }
}
