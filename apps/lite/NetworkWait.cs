using Microsoft.Web.WebView2.Core;
using System.Runtime.InteropServices;
using System.Text.Json;
using System.Text.Json.Nodes;

namespace TimelineDeck.Lite;

sealed partial class Program
{
    // WebResourceResponseReceived retains bodies even when only headers are read.
    // CDP also buffers them by default, so every observer must use the same limits.
    static async Task WatchNetwork(CoreWebView2 browser, Action<JsonElement>? onResponse = null)
    {
        if (onResponse != null)
        {
            var received = browser.GetDevToolsProtocolEventReceiver("Network.responseReceived");
            received.DevToolsProtocolEventReceived += (_, e) =>
            {
                using var data = JsonDocument.Parse(e.ParameterObjectAsJson);
                onResponse(data.RootElement);
            };
        }
        await browser.CallDevToolsProtocolMethodAsync("Network.enable",
            """{"maxTotalBufferSize":0,"maxResourceBufferSize":0,"maxPostDataSize":0}""");
    }

    // Pair the exact request with loadingFinished/loadingFailed, including responses with a slow body.
    sealed class NetworkWait(Program owner, Tile tile, Action? changed = null)
    {
        readonly TaskCompletionSource<Task> started = new(TaskCreationOptions.RunContinuationsAsynchronously);
        readonly Dictionary<string, TaskCompletionSource> pending = new();
        CoreWebView2DevToolsProtocolEventReceiver? requests, finished, failed;
        public bool Started => started.Task.IsCompletedSuccessfully;
        public bool Busy => pending.Count > 0;
        public Task Completion => Started ? started.Task.Result : Task.CompletedTask;
        long deadline;

        public async Task Listen()
        {
            var browser = tile.Browser;
            requests = browser.GetDevToolsProtocolEventReceiver("Network.requestWillBeSent");
            finished = browser.GetDevToolsProtocolEventReceiver("Network.loadingFinished");
            failed = browser.GetDevToolsProtocolEventReceiver("Network.loadingFailed");
            requests.DevToolsProtocolEventReceived += OnRequest;
            finished.DevToolsProtocolEventReceived += OnEnd;
            failed.DevToolsProtocolEventReceived += OnEnd;
            await WatchNetwork(browser);
        }

        async void OnRequest(CoreWebView2 sender, CoreWebView2DevToolsProtocolEventReceivedEventArgs args)
        {
            if (tile.Network != this && tile.Timeline?.Monitor != this || Started || !owner.tiles.ContainsValue(tile)) return;
            string id;
            JsonObject input;
            using (var data = JsonDocument.Parse(args.ParameterObjectAsJson))
            {
                var root = data.RootElement;
                var request = root.GetProperty("request");
                if (!Uri.TryCreate(request.GetProperty("url").GetString(), UriKind.Absolute, out var uri) ||
                    uri.Scheme != "https" || !uri.IsDefaultPort) return;
                id = root.GetProperty("requestId").GetString()!;
                if (changed != null)
                {
                    // X keeps this event stream open for the lifetime of the page.
                    if (uri.AbsolutePath == "/live_pipeline/events") return;
                    if (root.TryGetProperty("type", out var type) && type.GetString() is "Fetch" or "XHR" &&
                        (uri.Host is "x.com" or "twitter.com" || uri.Host.EndsWith(".x.com") || uri.Host.EndsWith(".twitter.com")) &&
                        pending.TryAdd(id, new())) changed();
                    return;
                }
                if (!(uri.AbsolutePath.Contains("/graphql/") || uri.AbsolutePath.EndsWith("/home_timeline.json"))) return;
                input = new() { ["path"] = uri.GetLeftPart(UriPartial.Path), ["method"] = request.GetProperty("method").GetString() };
            }
            var end = new TaskCompletionSource(TaskCreationOptions.RunContinuationsAsynchronously);
            if (!pending.TryAdd(id, end)) return;
            try
            {
                var matches = await owner.Evaluate(tile, "matches", input);
                if (tile.Network == this && (bool?)matches == true && started.TrySetResult(end.Task))
                {
                    deadline = Environment.TickCount64 + 18000;
                    tile.Deadline = deadline + 4500;
                }
                else pending.Remove(id);
            }
            catch (COMException) { pending.Remove(id); }
        }

        void OnEnd(CoreWebView2 sender, CoreWebView2DevToolsProtocolEventReceivedEventArgs args)
        {
            if (pending.Count == 0) return;
            using var data = JsonDocument.Parse(args.ParameterObjectAsJson);
            var id = data.RootElement.GetProperty("requestId").GetString()!;
            if (!pending.Remove(id, out var end)) return;
            end.TrySetResult();
            if (!Busy) changed?.Invoke();
        }

        public async Task Wait(int startMs)
        {
            await Task.WhenAny(started.Task, Task.Delay(startMs));
            if (Started && !Completion.IsCompleted)
                await Task.WhenAny(Completion, Task.Delay((int)Math.Max(0, deadline - Environment.TickCount64)));
        }

        public void Stop()
        {
            if (requests != null) requests.DevToolsProtocolEventReceived -= OnRequest;
            if (finished != null) finished.DevToolsProtocolEventReceived -= OnEnd;
            if (failed != null) failed.DevToolsProtocolEventReceived -= OnEnd;
            started.TrySetCanceled();
            foreach (var end in pending.Values) end.TrySetResult();
        }
    }
}
