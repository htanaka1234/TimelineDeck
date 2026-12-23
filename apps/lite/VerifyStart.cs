using Microsoft.Web.WebView2.Core;
using System.Text.Json.Nodes;

namespace TimelineDeck.Lite;

sealed partial class Program
{
    bool StartTest => args.Contains("--start-perf");
    static DateTime mainEntry;
    readonly TaskCompletionSource<double> shellFrame = new();
    readonly List<double> tileFrames = new();
    // Shared wall clock with the external process that launched this one.
    static double Now => (DateTime.UtcNow - DateTime.UnixEpoch).TotalMilliseconds;
    double startInput;
    int startupTiles;
    Task? captionTest;
    StartRegion[]? nativeControls;

    async Task VerifyNativeCaption()
    {
        VerifyFrame();
        nativeControls = startView!.Regions;
        startView.Click("maximize");
        await Until("native maximize", () => Task.FromResult(Maximized));
        startView.Click("maximize");
        await Until("native restore", () => Task.FromResult(!Maximized));
    }

    void VerifyFrame()
    {
        if (!presenter.IsResizable || window.Size.Height - window.ClientSize.Height >
            window.Size.Width - window.ClientSize.Width + 2)
            throw new Exception($"Deck frame {window.Size.Width}x{window.Size.Height} / {window.ClientSize.Width}x{window.ClientSize.Height}");
    }

    async Task VerifyCaption()
    {
        var controls = nativeControls!.Where(r => r.Id is "focus" or "compose" or "pin" or "minimize" or "maximize" or "close-window").ToArray();
        var bounds = JsonNode.Parse(await Shell.ExecuteScriptAsync("""
            ['.searchbox','.topbar .write','.window-group > button[aria-pressed]',...Array.from({length:3},(_,i)=>'.window-buttons button:nth-child('+(i+1)+')')]
              .map(s=>{const b=document.querySelector(s).getBoundingClientRect();return [b.x,b.y,b.width,b.height].map(v=>Math.round(v*devicePixelRatio))})
            """))!.AsArray();
        for (int i = 0; i < controls.Length; i++)
        {
            var r = controls[i];
            var values = new[] { r.X, r.Y, r.Width, r.Height };
            if (values.Where((v,j) => Math.Abs((int)bounds[i]![j]! - v) > 1).Any())
                throw new Exception($"Shifted {r} to {bounds[i]}");
        }
        await Shell.ExecuteScriptAsync("document.querySelector('.window-buttons button:nth-child(2)').click()");
        await Until("React maximize", async () => Maximized &&
            await Shell.ExecuteScriptAsync("!!document.querySelector('.app.maximized.tools-open')") == "true");
        VerifyFrame();
        await Shell.ExecuteScriptAsync("document.querySelector('.window-buttons button:nth-child(2)').click()");
        await Until("React restore", async () => !Maximized &&
            await Shell.ExecuteScriptAsync("!!document.querySelector('.app:not(.maximized)')") == "true");
        VerifyFrame();
        await Shell.ExecuteScriptAsync("document.querySelector('.window-buttons button').click()");
        await Until("React minimize", () => Task.FromResult(presenter.State == Microsoft.UI.Windowing.OverlappedPresenterState.Minimized));
        presenter.Restore();
    }
    async void HoldFirstDocument(CoreWebView2WebResourceRequestedEventArgs request)
    {
        var deferral = request.GetDeferral();
        try { await Task.Delay(150); }
        finally
        {
            Mark("firstReleased");
            deferral.Complete();
        }
    }
    void MarkTile(int index, string name)
    {
        if (index > 0) stages.TryAdd($"guest{index}{name}", clock.Elapsed.TotalMilliseconds);
    }
    const string FrameProbe = """

        if (window === top) addEventListener('DOMContentLoaded', function check() {
          if (document.visibilityState === 'visible' && document.body?.textContent.trim())
            requestAnimationFrame(() => requestAnimationFrame(() => chrome.webview.postMessage('tile-frame:' + (performance.timeOrigin + performance.now()))))
          else if (performance.now() < 10000) requestAnimationFrame(check)
        })
        """;

    void WatchFrame(CoreWebView2 browser, int index, Tile tile) => browser.WebMessageReceived += (_, e) =>
    {
        try
        {
            const string prefix = "tile-frame:";
            var text = e.TryGetWebMessageAsString();
            if (!text.StartsWith(prefix, StringComparison.Ordinal)) return;
            if (earlyLayout != null && e.Source == browser.Source && tile.Exposed &&
                !(StartTest && index == 4 && args.Contains("--stall-frame")) &&
                paintedTiles.Add(tile) && paintedTiles.Count == 4)
                fourFrames.TrySetResult();
            if (!StartTest) return;
            // Keep the host receipt time as the benchmark. A busy UI thread can
            // receive this message considerably later than the renderer sent it.
            var received = Now;
            tileFrames.Add(received);
            MarkTile(index, "Frame");
            if (double.TryParse(text.AsSpan(prefix.Length), System.Globalization.CultureInfo.InvariantCulture, out var sent))
            {
                stages.TryAdd("firstFrameDelivery", received - sent);
                stages["lastFrameDelivery"] = received - sent;
            }
        }
        catch (ArgumentException) { }
    };

    async Task MeasureStart()
    {
        var limit = TimeSpan.FromSeconds(10);
        shellPainted = () => shellFrame.TrySetResult(Now);
        await Shell.ExecuteScriptAsync("liteStart.painted()");
        var shell = await shellFrame.Task.WaitAsync(limit);
        var demo = state["profiles"]!.AsArray().Count == 0;
        await Until("visible tiles", () => Task.FromResult(demo || tiles.Count > 0 && tileFrames.Count >= tiles.Values.Count(t => t.Exposed)));
        var replayed = "";
        await cacheWrite;
        var click = Environment.GetEnvironmentVariable("LITE_START_CLICK");
        if (click == "caption") { await VerifyCaption(); replayed = click; }
        if (click is "focus" or "submit")
        {
            await Until("search focus", async () => await Shell.ExecuteScriptAsync("document.activeElement.matches('.searchbox input')") == "true");
            replayed = click;
        }
        if (click == "pin")
        {
            await Until("toolbar pinned", async () => await Shell.ExecuteScriptAsync("document.querySelector('.window-group > button[aria-pressed]')?.ariaPressed === 'true'") == "true");
            replayed = click;
        }
        if (click == "compose")
        {
            var compose = await WaitPanel("compose");
            await Until("compose panel", () => Task.FromResult(compose.tiles.ContainsKey("compose") && compose.panels.Active));
            replayed = click;
        }
        if (click == "search")
        {
            var search = await WaitPanel("search");
            await Until("replayed click", async () =>
                (replayed = await search.Shell.ExecuteScriptAsync("document.body.innerText.slice(0, 20)")) != "\"\"");
        }
        if (pendingIo != null) Console.WriteLine("sql-io:" + string.Join(";", await pendingIo));
        using var process = System.Diagnostics.Process.GetCurrentProcess();
        stages["processToMain"] = (mainEntry - process.StartTime.ToUniversalTime()).TotalMilliseconds;
        var input = startInput > 0 ? startInput : shell;
        stages["mainToInput"] = input - (mainEntry - DateTime.UnixEpoch).TotalMilliseconds;
        Log("start", ("input", input), ("shell", shell), ("tile", tileFrames.FirstOrDefault()), ("last", tileFrames.LastOrDefault()), ("exposed", tileFrames.Count),
            ("native", startInput > 0), ("replayed", replayed), ("tiles", tiles.Count), ("stages", stages));
    }
}
