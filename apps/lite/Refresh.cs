using Microsoft.Web.WebView2.Core;
using Microsoft.UI.Dispatching;
using System.Runtime.InteropServices;
using System.Text.Json;
using System.Text.Json.Nodes;
using Windows.Storage.Streams;

namespace TimelineDeck.Lite;

sealed partial class Program
{
    [StructLayout(LayoutKind.Sequential)]
    struct LastInput { public uint Size, Time; }
    [DllImport("user32.dll")] static extern bool GetLastInputInfo(ref LastInput input);

    bool lastIdle;

    bool Idle()
    {
        var minutes = (int?)state["prefs"]?["idleMinutes"] ?? 0;
        var input = new LastInput { Size = 8 };
        bool idle = minutes > 0 && GetLastInputInfo(ref input) &&
            unchecked((uint)Environment.TickCount - input.Time) >= minutes * 60000L;
        if (lastIdle != idle)
        {
            lastIdle = idle;
            Emit("signal", new Signal("", "idle", idle ? "1" : "0"));
        }
        return idle;
    }

    static bool AutoEnabled(Tile t) => (int?)t.Config["display"]?["refreshSeconds"] > 0 ||
        new Uri(t.Url).AbsolutePath.StartsWith("/notifications", StringComparison.Ordinal);

    bool Available(Tile t) => !t.Pointed && Active(t);

    bool Active(Tile t, bool manual = false) => !closed && !restarting && !hidden && t.Ready && t.Exposed && !t.Covered &&
        !t.Viewer && !t.Editing && !Idle() && (bool?)t.Config["expanded"] != true &&
        (manual || (bool?)t.Config["busy"] != true) && tiles.ContainsValue(t);

    // The shared guest renderer sends its one-second ticks together. Keep their
    // order in the root shell, including when a pause or response arrives next.
    readonly List<(JsonObject Input, TaskCompletionSource<JsonNode?> Result)> clockQueue = [];
    int clockTicks, clockCalls;

    Task<JsonNode?> QueueTick(JsonObject input)
    {
        var result = new TaskCompletionSource<JsonNode?>(TaskCreationOptions.RunContinuationsAsynchronously);
        clockQueue.Add((input, result));
        if (clockQueue.Count == 1 && !DispatcherQueue.GetForCurrentThread().TryEnqueue(
                DispatcherQueuePriority.Low, FlushTicks))
            FlushTicks();
        return result.Task;
    }

    async void FlushTicks()
    {
        if (clockQueue.Count == 0) return;
        var batch = clockQueue.ToArray();
        clockQueue.Clear();
        try
        {
            if (perf) { clockCalls++; clockTicks += batch.Length; }
            var inputs = new JsonArray(batch.Select(item => (JsonNode)item.Input).ToArray());
            var results = closed || restarting ? null :
                JsonNode.Parse(await Shell.ExecuteScriptAsync(inputs.ToJsonString() + ".map(window.liteRefresh)"));
            for (int i = 0; i < batch.Length; i++) batch[i].Result.SetResult(results?[i]);
        }
        catch (Exception ex)
        {
            foreach (var item in batch) item.Result.TrySetException(ex);
        }
    }

    // Keep decisions in the trusted shell. A guest cannot choose a sender or an account.
    async Task<JsonNode?> Evaluate(Tile t, string type, JsonObject? input = null)
    {
        if (earlyLayout != null) await shellReady.Task;
        if (closed || restarting) return null;
        input ??= new();
        input["type"] = type;
        if (type == "finish") input["key"] = (string?)t.Config["key"];
        input["sender"] = t.Sender;
        input["url"] = t.Url;
        input["profile"] = t.Profile;
        if (t.Timeline != null) input["sharedTimeline"] = (string)t.Config["key"]!;
        input["now"] = DateTimeOffset.UtcNow.ToUnixTimeMilliseconds();
        // One account budget and one clock per sender, even after moving a tile.
        if (this != Root) input["remote"] = true;
        JsonNode? result;
        if (type == "tick") result = await Root.QueueTick(input);
        else
        {
            Root.FlushTicks();
            result = JsonNode.Parse(await Root.Shell.ExecuteScriptAsync("window.liteRefresh(" + input.ToJsonString() + ")"));
        }
        if (this != Root && type is "tick" or "finish")
        {
            if (!closed && tiles.ContainsValue(t) && result?["timer"] is { } timer)
                Emit("signal", new Signal((string)t.Config["key"]!, "timer", timer.ToJsonString(), t.Profile));
            return result?["command"];
        }
        return result;
    }

    async void RecordTraffic(Tile t, string type, JsonObject data)
    {
        try
        {
            if (await Evaluate(t, type, data) is JsonArray limits && !closed && !restarting)
                foreach (var h in hosts.Where(h => h.Shell != null && !h.closed))
                    h.Emit("signal", new Signal("", "limits", limits.ToJsonString()));
        }
        catch (Exception ex) { if (!closed && !restarting) Fail(ex); }
    }

    // WebResourceResponseReceived would make WebView2 keep the body of every response
    // in the page's process, even with a handler that never reads it.
    static async Task WatchResponses(Tile t, Func<bool> current)
    {
        var received = t.Browser.GetDevToolsProtocolEventReceiver("Network.responseReceived");
        received.DevToolsProtocolEventReceived += (_, e) =>
        {
            if (current()) t.Owner.ObserveResponse(t, e.ParameterObjectAsJson);
        };
        await t.Browser.CallDevToolsProtocolMethodAsync("Network.enable", WatchNetwork);
    }

    void ObserveResponse(Tile t, string parameters)
    {
        using var data = JsonDocument.Parse(parameters);
        // Timelines are read by scripts. This also leaves out CORS preflights.
        if (!data.RootElement.TryGetProperty("type", out var type) || type.GetString() is not ("Fetch" or "XHR")) return;
        var response = data.RootElement.GetProperty("response");
        if (!Uri.TryCreate(response.GetProperty("url").GetString(), UriKind.Absolute, out var uri) || uri.Scheme != "https" ||
            !uri.IsDefaultPort || !(uri.Host is "x.com" or "twitter.com" ||
            uri.Host.EndsWith(".x.com", StringComparison.Ordinal) || uri.Host.EndsWith(".twitter.com", StringComparison.Ordinal))) return;
        var status = response.GetProperty("status").GetInt32();
        if (status != 429 && (status < 200 || status >= 300)) return;
        var headers = new JsonObject();
        foreach (var header in response.GetProperty("headers").EnumerateObject())
            if (header.Name.ToLowerInvariant() is "x-rate-limit-limit" or "x-rate-limit-remaining" or "x-rate-limit-reset")
                headers[header.Name.ToLowerInvariant()] = new JsonArray(header.Value.GetString());
        if (headers.Count == 0 && status != 429) return;
        RecordTraffic(t, "response", new JsonObject
        {
            // The event does not name the method. Script requests to a timeline only read it.
            ["path"] = uri.GetLeftPart(UriPartial.Path), ["method"] = "GET",
            ["headers"] = headers, ["status"] = status
        });
    }

    async void Tick(string key, Tile t, string status)
    {
        if (parked || t.Deciding || t.Refreshing || t.Network != null || status is not ("ready" or "notice" or "pending" or "paused" or "manual")) return;
        if (t.Timeline != null && (!t.Ready || (!t.Rendered && status != "manual") || t.Timeline.Monitor?.Busy == true)) return;
        t.Deciding = true;
        var version = t.Version;
        try
        {
            var display = t.Config["display"]!;
            var result = await Evaluate(t, status == "manual" ? "manual" : "tick", new JsonObject
            {
                ["key"] = key, ["state"] = status,
                ["display"] = new JsonObject
                {
                    ["refreshSeconds"] = (int)display["refreshSeconds"]!,
                    ["homeTab"] = (string?)display["homeTab"]
                },
                ["location"] = t.Failed ? t.Url : t.Browser.Source, ["available"] = Available(t),
                ["reserve"] = state["prefs"]!["rateReservePercent"]!.DeepClone(),
                ["unreadPending"] = t.Unread
            });
            if (closed || restarting || tiles.GetValueOrDefault(key) != t || result == null) return;
            if (result is not JsonValue value) return;
            if (version != t.Version || t.Timeline?.Monitor?.Busy == true ||
                (status == "manual" ? !t.Exposed || hidden : !Available(t)))
            {
                await Evaluate(t, "finish");
                return;
            }
            var command = (string)value!;
            if (command == "reload")
            {
                t.Unread = 0;
                t.Refreshing = true;
                if (t.Timeline != null)
                {
                    if (t.Failed) t.Browser.Navigate(t.Url);
                    else t.Browser.Reload();
                }
                else Replace(key, t);
                return;
            }
            t.Refreshing = true;
            t.Deadline = Environment.TickCount64 + 8000;
            t.Notify("command", command);
            while (t.Refreshing && t.Next == null && version == t.Version && tiles.GetValueOrDefault(key) == t)
            {
                long left = t.Deadline - Environment.TickCount64;
                if (left <= 0) { FinishRefresh(t); break; }
                await Task.Delay((int)left);
            }
        }
        catch (Exception ex) { if (!closed && !restarting && tiles.ContainsValue(t)) Fail(ex); }
        finally { if (version == t.Version) t.Deciding = false; }
    }

    void FinishRefresh(Tile t)
    {
        if (!t.Refreshing && t.Network == null) return;
        var pending = t.Next;
        t.Next = null;
        pending?.View.Close();
        t.Refreshing = false;
        t.Deciding = false;
        t.Action = null;
        t.Version++;
        if (t.Ready && t.Timeline == null) t.Notify("command", "refresh-uncover");
        // Return the page to the reader even if a connection stalls. Do not
        // issue another automatic request while the original is still open.
        if (t.Ready && t.Network is { } network && !network.Completion.IsCompleted)
            _ = CompleteAfterRequest(t, network);
        else CompleteCycle(t);
    }

    async Task CompleteAfterRequest(Tile t, NetworkWait network)
    {
        await network.Completion;
        if (!closed && tiles.ContainsValue(t) && t.Network == network) CompleteCycle(t);
    }

    void CompleteCycle(Tile t)
    {
        t.Network?.Stop();
        t.Network = null;
        // A covered refresh suppresses guest ticks by design. Give the normal
        // interval a turn before deciding that the page timer has stalled.
        t.LastTick = Environment.TickCount64;
        _ = Evaluate(t, "finish");
    }

    async void RefreshStep(Tile t, string type, string? step)
    {
        if (!t.Refreshing || t.Next != null) return;
        try { await Advance(t, type, step); }
        catch (COMException) when (!closed && tiles.ContainsValue(t) && t.Ready)
        {
            t.Notify("command", "refresh-cancel");
        }
        catch (Exception ex) { if (!closed && tiles.ContainsValue(t)) Fail(ex); }
    }

    // Target only this WebView, independently of the desktop cursor and keyboard focus.
    static async Task Wheel(Tile t, int delta)
    {
        var bounds = t.View.Bounds;
        var input = new JsonObject
        {
            ["type"] = "mouseWheel", ["x"] = bounds.Width / 2, ["y"] = bounds.Height / 2,
            ["deltaX"] = 0, ["deltaY"] = delta
        };
        await t.Browser.CallDevToolsProtocolMethodAsync("Input.dispatchMouseEvent", input.ToJsonString());
    }

    // JPEG keeps a large tile with photos below the wire's message limit.
    static async Task<string> Capture(Tile t)
    {
        using var stream = new InMemoryRandomAccessStream();
        await t.Browser.CapturePreviewAsync(CoreWebView2CapturePreviewImageFormat.Jpeg, stream);
        stream.Seek(0);
        using var jpeg = new MemoryStream();
        await stream.AsStreamForRead().CopyToAsync(jpeg);
        return Convert.ToBase64String(jpeg.GetBuffer(), 0, (int)jpeg.Length);
    }

    async Task Advance(Tile t, string type, string? step)
    {
        int version = t.Version;
        bool Current() => version == t.Version && t.Refreshing && t.Next == null && Available(t);
        if (step == "done") { FinishRefresh(t); return; }
        if (!Available(t)) { t.Notify("command", "refresh-cancel"); return; }
        // The guest cannot copy a page without a visible post, or with a visible
        // video or loading image. Cover it with a capture and keep the same action.
        if (step == "image" && t.Action != null)
        {
            var image = await Capture(t);
            if (!Current()) { Cancel(); return; }
            t.Notify("command", (t.Action == "wheel" ? "image-wheel-check:" : "image-refresh-check:") + image);
            return;
        }
        if (step == "short" || (type == "incremental-dom" && step == "capture") ||
            (step == "ready" && t.Action == "activate-tab"))
        {
            var recover = await Evaluate(t, "attempt", new JsonObject { ["step"] = step == "ready" ? "tab" : step });
            if (!Current()) return;
            if ((bool?)recover == true) { Replace((string)t.Config["key"]!, t); return; }
            if (step == "short") { FinishRefresh(t); return; }
            if (step == "capture")
            {
                t.Action = "wheel";
                t.Notify("command", "dom-wheel-check");
                return;
            }
        }
        if (type == "incremental-dom" && step is "notice" or "home" or "tab")
        {
            t.Action = "activate-" + step;
            t.Notify("command", "dom-refresh-check");
        }
        else if (step == "ready" && t.Action != null)
        {
            var action = t.Action;
            t.Action = null;
            var network = t.Network = new NetworkWait(this, t);
            await network.Listen();
            if (!Current()) { Cancel(); return; }
            if (action == "wheel")
            {
                int distance = Math.Max(980, (int)t.View.Bounds.Height + 80);
                _ = Evaluate(t, "wheel");
                await Wheel(t, distance);
                await Task.Delay(1800);
                if (version != t.Version || !tiles.ContainsValue(t)) return;
                if (!Current()) { t.Notify("command", "refresh-cancel"); return; }
                await Wheel(t, -distance - 170);
                await network.Wait(2400);
            }
            else
            {
                t.Notify("command", action);
                await network.Wait(action == "activate-home" ? 1200 : 650);
            }
            if (!Current()) { Cancel(); return; }
            t.Deadline = Environment.TickCount64 + 4000;
            t.Notify("command", action == "wheel" && !network.Started ? "refresh-quiet" : "refresh-settle");
        }
        else if (step == "filtering") t.Deadline = Environment.TickCount64 + 4000;
        else FinishRefresh(t);

        void Cancel()
        {
            if (version == t.Version && tiles.ContainsValue(t) && t.Ready) t.Notify("command", "refresh-cancel");
        }
    }
}
