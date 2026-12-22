using Microsoft.UI.Windowing;
using Microsoft.Web.WebView2.Core;

namespace TimelineDeck.Lite;

sealed partial class Program
{
    string? fixturePrelude;
    TaskCompletionSource? slowResponse;

    async void ServeSlow(Tile t, CoreWebView2WebResourceRequestedEventArgs request)
    {
        var deferral = request.GetDeferral();
        try
        {
            t.Requests.Add(Environment.TickCount64);
            if (slowResponse != null) await slowResponse.Task;
            if (!closed && tiles.ContainsValue(t))
                request.Response = env.CreateWebResourceResponse(new MemoryStream([123, 125]).AsRandomAccessStream(),
                    200, "OK", "Content-Type: application/json; charset=utf-8");
        }
        finally { deferral.Complete(); }
    }

    async Task VerifyTiming()
    {
        var (model, html) = ReadDeck("4");
        var columns = model["decks"]![0]!["columns"]!.AsArray();
        while (columns.Count > 1) columns.RemoveAt(1);
        var column = columns[0]!;
        column["kind"] = "home";
        column["url"] = "https://x.com/home";
        column["refreshSeconds"] = 5;
        var key = (string)column["id"]!;
        html[key] = """
            <!doctype html><main><article data-testid="tweet">Original</article></main>
            <a data-testid="AppTabBar_Home_Link" href="/home">Home</a>
            <script>
            document.addEventListener('mouseenter', e=>e.stopPropagation(), true)
            document.querySelector('a').onclick=async e=>{
              e.preventDefault()
              const result=await fetch('/i/api/graphql/slow/HomeLatestTimeline',{cache:'no-store'})
              await result.json()
              document.querySelector('article').textContent='Updated'
            }
            </script>
            """;
        fixturePrelude = """
            (() => {
              const interval = window.setInterval
              window.setInterval = (fn, ms, ...args) => {
                if (ms !== 1000) return interval(fn,ms,...args)
                window.blockedTimer=true
                return 0
              }
            })();
            """;
        slowResponse = new(TaskCreationOptions.RunContinuationsAsynchronously);
        var presenter = OverlappedPresenter.Create();
        presenter.SetBorderAndTitleBar(false, false);
        presenter.IsAlwaysOnTop = true;
        var cover = AppWindow.Create(presenter);
        try
        {
            await Load((model, html));
            await Until("timer fixture", () => Task.FromResult(tiles.TryGetValue(key, out var t) && t.Ready && t.Exposed));
            var tile = tiles[key];
            var r = tile.View.Clip;
            await Until("timer blocked", async () => await tile.Browser.ExecuteScriptAsync("window.blockedTimer") == "true");
            cover.MoveAndResize(new Windows.Graphics.RectInt32(r.Left - 8, r.Top - 8, r.Right - r.Left + 16, r.Bottom - r.Top + 16));
            cover.Show();
            await Until("timer suspended", () => Task.FromResult(tile.Covered && tile.Suspended));
            await Task.Delay(5500);
            if (tile.Requests.Count != 0) throw new Exception("Hidden Home fetched");
            cover.Move(new Windows.Graphics.PointInt32(r.Left + 32, r.Top - 8));
            await Until("host restarted Home", () => Task.FromResult(tile.Requests.Count == 1 && tile.Network?.Started == true));
            await Until("Home refresh timer", async () => await Shell.ExecuteScriptAsync(
                "[...document.querySelectorAll('progress[data-paused]')].some(p=>p.value===0 && p.max===5)") == "true");
            Log("verified", ("blockedTimer", true), ("exposedPx", 32), ("hiddenFetches", 0));
            await tile.Browser.ExecuteScriptAsync("void fetch('/i/api/graphql/empty/SearchTimeline')");
            await Task.Delay(10000);
            if (tile.Requests.Count != 1 || !tile.Refreshing ||
                await tile.Browser.ExecuteScriptAsync("!!document.querySelector('[data-deck-cover]')") != "true")
                throw new Exception("Lost cover or duplicated slow Home");
            slowResponse.SetResult();
            slowResponse = new(TaskCreationOptions.RunContinuationsAsynchronously);
            await Until("slow Home visible", async () => !tile.Refreshing && await tile.Browser.ExecuteScriptAsync(
                "!document.querySelector('[data-deck-cover]') && document.querySelector('article').textContent==='Updated'") == "true");
            long shown = Environment.TickCount64;
            await Until("timer reset after reveal", async () => await Shell.ExecuteScriptAsync(
                "[...document.querySelectorAll('progress[data-paused]')].some(p=>p.value===5 && p.max===5)") == "true");
            await Until("next Home interval", () => Task.FromResult(tile.Requests.Count == 2));
            long elapsed = tile.Requests[1] - shown;
            if (elapsed < 4800) throw new Exception("Interval started before reveal: " + elapsed);
            Log("verified", ("slowHomeMs", 10000), ("requestsDuringWait", 1), ("afterRevealMs", elapsed));

            await Until("second Home held", () => Task.FromResult(tile.Network?.Started == true));
            await Until("stalled Home uncovered", async () => !tile.Refreshing &&
                await tile.Browser.ExecuteScriptAsync("!document.querySelector('[data-deck-cover]')") == "true");
            long uncovered = Environment.TickCount64 - tile.Requests[1];
            if (uncovered < 18000 || uncovered > 23000) throw new Exception("Cover wait: " + uncovered);
            await Task.Delay(7500);
            if (tile.Requests.Count != 2 || tile.Network == null) throw new Exception("Duplicated stalled Home");
            slowResponse.SetResult();
            slowResponse = null;
            await Until("resume after stalled Home", () => Task.FromResult(tile.Requests.Count == 3));
            Log("verified", ("uncoveredMs", uncovered), ("stalledDuplicates", 0), ("resumed", true));
        }
        finally
        {
            fixturePrelude = null;
            slowResponse?.TrySetResult();
            slowResponse = null;
            cover.Destroy();
        }
    }
}
