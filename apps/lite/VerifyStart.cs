using Microsoft.Web.WebView2.Core;

namespace TimelineDeck.Lite;

sealed partial class Program
{
    bool StartTest => args.Contains("--start-perf");
    readonly TaskCompletionSource<double> shellFrame = new();
    readonly List<double> tileFrames = new();
    // Shared wall clock with the external process that launched this one.
    static double Now => (DateTime.UtcNow - DateTime.UnixEpoch).TotalMilliseconds;
    double startInput;
    const string FrameProbe = """

        addEventListener('DOMContentLoaded', function check() {
          if (document.visibilityState === 'visible' && document.body?.textContent.trim())
            requestAnimationFrame(() => requestAnimationFrame(() => chrome.webview.postMessage('tile-frame')))
          else requestAnimationFrame(check)
        })
        """;

    void WatchFrame(CoreWebView2 browser) => browser.WebMessageReceived += (_, e) =>
    {
        try { if (e.TryGetWebMessageAsString() == "tile-frame") tileFrames.Add(Now); }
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
        if (Environment.GetEnvironmentVariable("LITE_START_CLICK") == "search")
            await Until("replayed click", async () =>
                (replayed = await Shell.ExecuteScriptAsync("document.querySelector('.app') ? '' : document.body.innerText.slice(0, 20)")) != "\"\"");
        Log("start", ("input", startInput > 0 ? startInput : shell), ("shell", shell), ("tile", tileFrames.FirstOrDefault()), ("last", tileFrames.LastOrDefault()), ("exposed", tileFrames.Count),
            ("native", startInput > 0), ("replayed", replayed), ("tiles", tiles.Count), ("stages", stages));
        if (replayed == "" && !args.Contains("--no-start-view"))
        {
            SaveStart();
            await Until("saved start view", () => Task.FromResult(savedStart != null));
        }
    }
}
