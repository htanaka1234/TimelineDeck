using Microsoft.Web.WebView2.Core;

namespace TimelineDeck.Lite;

sealed partial class Program
{
    bool CanReplace(Tile front)
    {
        var manual = front.Next?.Manual == true;
        return Active(front, manual) && (manual ||
            (AutoEnabled(front) && (int?)state["prefs"]?["rateReservePercent"] != 100));
    }

    async void Replace(string key, Tile front, bool manual = false)
    {
        if (front.Next != null) return;
        var deadline = Environment.TickCount64 + 45000;
        try
        {
            var next = front.Next = new Tile(Handle, front.Url, front.Profile, front) { Manual = manual };
            next.Config = front.Config.DeepClone().AsObject();
            next.Config["staging"] = true;
            next.Config["lookupRegions"] = false;
            next.Config["visible"] = false;
            next.Config["paused"] = false;
            var source = front.Browser.Source;
            Attach(key, next);
            long clearSince = 0;
            while (!closed && tiles.GetValueOrDefault(key) == front && front.Next == next)
            {
                if (!CanReplace(front) || front.Browser.Source != source) { FinishRefresh(front); return; }
                bool ready = next.Loaded && next.Ready && next.Rendered;
                long now = Environment.TickCount64;
                if (next.Failed || (!ready && now >= deadline))
                {
                    FinishRefresh(front);
                    Emit("signal", new Signal(key, "reloadFailed", next.Failed ? next.Failure ?? "network" : "timeout", front.Profile));
                    return;
                }
                // The deadline applies to rendering, never to the time spent reading.
                if (!ready || front.Pointed || (!fixtures && front.View.HasPointer())) clearSince = 0;
                else if (clearSince == 0) clearSince = now;
                else if (now - clearSince >= 120)
                {
                    next.Config = front.Config.DeepClone().AsObject();
                    next.Exposed = true;
                    next.Number = front.Number;
                    next.Unread = front.Unread;
                    next.Refreshing = true;
                    Configure(next);
                    if (front.Heads != null)
                    {
                        next.Heads = front.Heads;
                        next.Notify("heads", front.Heads);
                    }
                    front.Next = next.Original = null;
                    tiles[key] = next;
                    bool focused = front.View.Focused;
                    StopLookups(front);
                    front.CancelMedia();
                    front.View.Close();
                    FinishRefresh(next);
                    Emit("signal", new Signal(key, "location", next.Browser.Source, next.Profile));
                    Emit("signal", new Signal(key, "loading", "0"));
                    Emit("signal", new Signal(key, "reloadSucceeded", "", next.Profile));
                    if (focused) next.View.Controller!.MoveFocus(CoreWebView2MoveFocusReason.Programmatic);
                    return;
                }
                await Task.Delay(60);
            }
        }
        catch (Exception ex)
        {
            if (!closed && tiles.GetValueOrDefault(key) == front)
            {
                FinishRefresh(front);
                if (fixtures) Fail(ex);
                Log("reloadFailed", ("error", ex.HResult));
                Emit("signal", new Signal(key, "reloadFailed", "", front.Profile));
            }
        }
    }
}
