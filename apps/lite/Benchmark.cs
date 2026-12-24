using Microsoft.Web.WebView2.Core;
using Windows.Graphics.Imaging;
using Windows.Storage.Streams;
using System.Diagnostics;

namespace TimelineDeck.Lite;

sealed partial class Program
{
    ProcessStart[] ProcessStarts(DateTime origin) =>
        env.GetProcessInfos().Select(info =>
        {
            using var process = Process.GetProcessById(info.ProcessId);
            return new ProcessStart(info.Kind.ToString(), (process.StartTime.ToUniversalTime() - origin).TotalMilliseconds);
        }).OrderBy(p => p.ms).ToArray();

    async Task MeasureController(DateTime origin)
    {
        var starts = ProcessStarts(origin);
        var parent = TileWindow.Parent(Handle);
        var timer = Stopwatch.StartNew();
        var second = await env.CreateCoreWebView2ControllerAsync(parent);
        timer.Stop();
        second.Close();
        Log("controller", ("starts", starts), ("secondMs", timer.Elapsed.TotalMilliseconds));
    }

    async Task MeasureFrames()
    {
        var done = new TaskCompletionSource(TaskCreationOptions.RunContinuationsAsynchronously);
        void Frame(CoreWebView2 sender, CoreWebView2WebMessageReceivedEventArgs e)
        {
            if (e.Source == Home && e.TryGetWebMessageAsString() == FrameMessage) done.TrySetResult();
        }
        Shell.WebMessageReceived += Frame;
        try
        {
            await Shell.ExecuteScriptAsync($"requestAnimationFrame(()=>requestAnimationFrame(()=>chrome.webview.postMessage('{FrameMessage}')))");
            await done.Task.WaitAsync(TimeSpan.FromSeconds(30));
            Log("frames");
            if (args.Contains("--timing"))
                Console.WriteLine(await Shell.ExecuteScriptAsync("""
                    ({
                      type: 'timing',
                      age: performance.now(),
                      interactive: performance.getEntriesByType('navigation')[0].domInteractive,
                      paint: performance.getEntriesByName('first-contentful-paint')[0]?.startTime,
                      posts: document.querySelectorAll('.post').length
                    })
                    """));
        }
        finally { Shell.WebMessageReceived -= Frame; }
    }

    const string FrameMessage = """{"perf":"frames"}""";

    async Task CheckGraphics()
    {
        await MeasureLayer("ui");
        var renderer = await Shell.ExecuteScriptAsync("""
            (() => {
              const gl = document.createElement('canvas').getContext('webgl')
              const info = gl?.getExtension('WEBGL_debug_renderer_info')
              return info ? gl.getParameter(info.UNMASKED_RENDERER_WEBGL) : null
            })()
            """);
        Log("graphics", ("hardware", hardware), ("renderer", System.Text.Json.JsonSerializer.Deserialize(renderer, LiteJson.Default.String)));
    }

    static async Task MeasureLayer(string layer)
    {
        await Task.Delay(3000);
        Log("layer", ("layer", layer));
        await Task.Delay(1000);
    }

    async Task Benchmark()
    {
        // Include the same occlusion checks and stalled-timer recovery as a live deck.
        WatchVisibility();
        // The hidden-tile rounds measure pages that were loaded and then suspended.
        openAll = true;
        bool smoke = args.Contains("--smoke");
        int rounds = smoke ? 1 : 5, duration = smoke ? 6000 : 60000, trials = smoke ? 2 : 50;
        if (args.Contains("--resume-only")) rounds = 0;
        foreach (int columns in new[] { 4, 24 })
        {
            if (args.Any(a => a.StartsWith("--columns=")) && !args.Contains("--columns=" + columns)) continue;
            await Load(columns.ToString());
            await Until("mount " + columns, () => Task.FromResult(tiles.Count == columns && tiles.Values.All(t => t.Ready)));
            var ordered = state["decks"]![0]!["columns"]!.AsArray().Select(c => tiles[(string)c!["id"]!]).ToArray();
            bool split = args.Contains("--split-transition");
            if (split)
                foreach (var info in env.GetProcessInfos())
                    Log("role", ("pid", info.ProcessId), ("kind", info.Kind.ToString()));
            int lastWidth = 0;
            async Task Show(int visible)
            {
                SetVisible(visible != 0);
                if (hidden) window.Hide();
                else
                {
                    window.Show();
                    if (visible != lastWidth)
                    {
                        lastWidth = visible;
                        var width = visible == 2 ? "51%" : "1px";
                        await Shell.ExecuteScriptAsync($"document.querySelector('.surface').style.setProperty('--column-width','{width}');document.querySelector('.surface').scrollLeft=0");
                    }
                }
                await Until("visible " + visible, () => Task.FromResult(ordered.Select((t, i) => !t.Changing && (t.Exposed && !hidden) == (i < visible) && t.Suspended == (i >= visible)).All(x => x)));
            }
            bool twoOnly = args.Contains("--two-only");
            bool allOnly = args.Contains("--all-only");
            int[] order = twoOnly ? [2] : allOnly ? [columns] : [columns, 2, 0];
            if (split && !smoke && rounds > 0)
            {
                await Show(columns);
                Log("warmup", ("columns", columns));
                await Task.Delay(150000);
            }
            if (twoOnly || allOnly)
            {
                await Show(columns);
                if (twoOnly) await Show(2);
                await Task.Delay(10000);
                var spinners = await Shell.ExecuteScriptAsync("""
                    document.getAnimations().filter(a => a.effect?.target?.matches('.column .web .spinner')).length
                    """);
                Log("animations", ("columns", columns), ("spinners", int.Parse(spinners)));
            }
            for (int round = 1; round <= rounds; round++)
            {
                for (int i = 0; i < order.Length; i++)
                {
                    int visible = order[(i + round - 1) % order.Length];
                    await Show(visible);
                    var settledAt = DateTimeOffset.UtcNow.ToUnixTimeMilliseconds();
                    if (split)
                    {
                        Log("transition", ("columns", columns), ("visible", visible), ("round", round));
                        await Task.Delay(2500);
                    }
                    Log("start", ("columns", columns), ("visible", visible), ("round", round));
                    var start = DateTimeOffset.UtcNow.ToUnixTimeMilliseconds();
                    clockTicks = clockCalls = 0;
                    if (!split) settledAt = start;
                    var timer = Stopwatch.StartNew();
                    await Task.Delay(duration);
                    var counts = ordered.Select(t => t.Requests.Count(x => x >= start)).ToArray();
                    var fetchingColumns = counts.Take(visible).Count(x => x > 0);
                    int hiddenRequests = ordered.Skip(visible).Sum(t => t.Requests.Count(x => x >= settledAt));
                    Log("sample", ("columns", columns), ("visible", visible), ("round", round),
                        ("clockTicks", clockTicks), ("clockCalls", clockCalls),
                        ("durationMs", timer.Elapsed.TotalMilliseconds), ("requests", counts.Sum()),
                        ("fetchingColumns", fetchingColumns), ("hiddenRequests", hiddenRequests));
                    if (split || args.Contains("--request-times"))
                        for (int n = 0; n < visible; n++)
                            Log("request-times", ("columns", columns), ("visible", visible), ("round", round),
                                ("tile", n), ("leadMs", start - settledAt),
                                ("ms", ordered[n].Requests.Where(t => t >= settledAt).Select(t => (double)(t - start)).ToArray()));
                    if (hiddenRequests != 0 || fetchingColumns < visible - (smoke ? 1 : 0)) throw new Exception("Unexpected refresh counts: " + string.Join(",", counts));
                }
            }
            if (twoOnly || allOnly) continue;
            await Show(2);
            var first = ordered[0].Browser;
            await first.ExecuteScriptAsync("""
                const marker=document.body.appendChild(document.createElement('div'))
                marker.style.cssText='position:fixed;inset:0;z-index:2147483647;pointer-events:none'
                let trial=0
                document.addEventListener('resume',()=>{
                    marker.style.background=++trial%2?'#ff00ff':'#00ff00'
                    requestAnimationFrame(()=>requestAnimationFrame(()=>window.renderedAt=Date.now()))
                })
                """);
            for (int trial = 1; trial <= trials; trial++)
            {
                await Show(0);
                var shownAt = DateTimeOffset.UtcNow.ToUnixTimeMilliseconds();
                var timer = Stopwatch.StartNew();
                await Show(2);
                await Until("resume frame", async () =>
                {
                    using var stream = new InMemoryRandomAccessStream();
                    await first.CapturePreviewAsync(CoreWebView2CapturePreviewImageFormat.Png, stream);
                    stream.Seek(0);
                    var decoder = await BitmapDecoder.CreateAsync(stream);
                    var transform = new BitmapTransform { Bounds = new BitmapBounds { X = decoder.PixelWidth / 2, Y = decoder.PixelHeight / 2, Width = 1, Height = 1 } };
                    var pixel = (await decoder.GetPixelDataAsync(BitmapPixelFormat.Bgra8, BitmapAlphaMode.Ignore, transform,
                        ExifOrientationMode.IgnoreExifOrientation, ColorManagementMode.DoNotColorManage)).DetachPixelData();
                    int level = trial % 2 * 255;
                    return pixel[0] == level && pixel[1] == 255 - level && pixel[2] == level;
                });
                var resumeMs = timer.Elapsed.TotalMilliseconds;
                long renderedAt = 0;
                await Until("second frame", async () =>
                {
                    var stamp = await first.ExecuteScriptAsync("String(window.renderedAt)");
                    return long.TryParse(stamp.Trim('"'), out renderedAt) && renderedAt >= shownAt;
                });
                Log("resume", ("columns", columns), ("visible", 2), ("trial", trial), ("resumeMs", resumeMs), ("frameMs", renderedAt - shownAt));
            }
        }
    }
}
