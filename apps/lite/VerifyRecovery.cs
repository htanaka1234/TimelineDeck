namespace TimelineDeck.Lite;

sealed partial class Program
{
    async Task VerifyRecovery()
    {
        var (model, html) = ReadDeck("4");
        var columns = model["decks"]![0]!["columns"]!.AsArray();
        while (columns.Count > 1) columns.RemoveAt(1);
        var column = columns[0]!;
        column["refreshSeconds"] = 5;
        var key = (string)column["id"]!;
        var search = (string)column["url"]!;
        column["kind"] = "lists";
        column["url"] = "https://x.com/i/lists/123";
        html[key] = """
            <!doctype html><main><article style="height:3000px">List</article></main>
            <script>
            window.moves = []
            addEventListener('wheel', e => window.moves.push(Math.sign(e.deltaY)), true)
            </script>
            """;
        await Load((model, html));
        await Until("list column", () => Task.FromResult(tiles.TryGetValue(key, out var t) && t.Ready && t.Exposed));
        var list = tiles[key];
        pages[key] = "<!doctype html><main>Loading</main>";
        await Until("list handoff", () => Task.FromResult(list.Next is { Ready: true, Loaded: true }));
        if (await list.Browser.ExecuteScriptAsync("window.moves.join(',')==='1,-1,1,-1' && scrollY===0") != "true")
            throw new Exception("List wheel attempts " + await list.Browser.ExecuteScriptAsync("[window.moves,scrollY]"));
        await list.Next!.Browser.ExecuteScriptAsync("document.querySelector('main').innerHTML='<article>New list</article>'");
        await Until("list replacement", () => Task.FromResult(tiles[key] != list && tiles[key].View.IsOnTop()));
        Log("verified", ("listWheelRecovery", true));

        // X places the first post below a list's banner, out of view in a short tile.
        // The guest then has no post to copy and needs a capture from the host.
        html[key] = """
            <!doctype html><main><div style="height:2000px">Banner</div><article style="height:3000px">List</article></main>
            <script>
            window.moves = []
            window.covers = []
            addEventListener('wheel', e => {
                window.moves.push(Math.sign(e.deltaY))
                window.covers.push(!!document.querySelector('[data-deck-cover]'))
            }, true)
            </script>
            """;
        await Load((model, html));
        await Until("short list column", () => Task.FromResult(tiles.TryGetValue(key, out var t) && t.Ready && t.Exposed));
        list = tiles[key];
        await Until("captured cover", async () => await list.Browser.ExecuteScriptAsync(
            "window.moves.join(',')==='1,-1' && window.covers.every(Boolean)") == "true");
        await Until("captured cover removed", async () => await list.Browser.ExecuteScriptAsync(
            "!document.querySelector('[data-deck-cover]') && scrollY===0") == "true");
        Log("verified", ("captureCover", true));

        column["kind"] = "search";
        column["url"] = search;
        html[key] = """
            <!doctype html><main><article>Original</article><button onclick="this.textContent='Clicked'">Read</button></main>
            """;
        await Load((model, html));
        await Until("recovery column", () => Task.FromResult(tiles.TryGetValue(key, out var t) && t.Ready && t.Exposed));
        var front = tiles[key];
        Task Attempt(int version) => Until("incremental attempt", () => Task.FromResult(front.Version > version && !front.Refreshing));
        await Attempt(front.Version);
        await front.Browser.ExecuteScriptAsync("void fetch('/i/api/graphql/empty/SearchTimeline').then(r=>r.json()).then(()=>window.empty=true)");
        await Until("empty timeline", async () => await front.Browser.ExecuteScriptAsync("window.empty") == "true");
        pages[key] = "<!doctype html><main>Loading</main>";
        await Attempt(front.Version);
        await Attempt(front.Version);
        if (tiles[key] != front || front.Next != null) throw new Exception("Early recovery");
        Log("verified", ("emptyTimelineReset", true), ("misses", 2));
        await Until("background navigation", () => Task.FromResult(front.Next is { Ready: true, Loaded: true }));
        var next = front.Next!;
        await Task.Delay(500);
        if (next.Rendered || !front.View.IsOnTop() || next.View.IsOnTop()) throw new Exception("Premature handoff");
        await front.Browser.ExecuteScriptAsync("document.documentElement.dispatchEvent(new MouseEvent('mouseenter'))");
        await Until("hover", () => Task.FromResult(front.Pointed));
        await next.Browser.ExecuteScriptAsync("document.querySelector('main').innerHTML='<article>Replacement</article>'");
        await Until("background paint", () => Task.FromResult(next.Rendered));
        await Task.Delay(500);
        if (tiles[key] != front || !front.View.IsOnTop() || next.View.IsOnTop() ||
            await front.Browser.ExecuteScriptAsync("document.querySelector('button').click();document.querySelector('button').textContent==='Clicked'") != "true")
            throw new Exception("Lost interactive original");
        await front.Browser.ExecuteScriptAsync("document.documentElement.dispatchEvent(new MouseEvent('mouseleave'))");
        await Until("handoff", () => Task.FromResult(tiles[key] == next && next.View.IsOnTop()));
        Log("verified", ("pointerHold", true), ("handoff", true));

        async Task Retained()
        {
            if (tiles[key] != next || next.Next != null || next.Refreshing || !next.View.IsOnTop() ||
                await next.Browser.ExecuteScriptAsync("document.querySelector('article').textContent==='Replacement'") != "true")
                throw new Exception("Lost original after failed reload");
        }
        void Start(string body)
        {
            pages[key] = body;
            next.Refreshing = true;
            Replace(key, next);
        }
        Start("");
        await Until("failed navigation", () => Task.FromResult(next.Next == null));
        await Retained();
        await Until("reload failure with previous load time", async () => await Shell.ExecuteScriptAsync(
            "!!document.querySelector('.reload-failure time') && document.querySelector('.reload-failure').textContent.includes('エラー番号 404')") == "true");
        Log("verified", ("http404Retained", true));
        Start("<!doctype html><main>Loading</main>");
        await Until("pending replacement", () => Task.FromResult(next.Next?.Loaded == true));
        SetVisible(false);
        SetVisible(true);
        await Retained();
        long start = Environment.TickCount64;
        Start("<!doctype html><main>Loading</main>");
        await Task.Delay(44000);
        if (next.Next is not { Loaded: true, Rendered: false }) throw new Exception("Early timeout");
        await Until("replacement timeout", () => Task.FromResult(next.Next == null));
        await Retained();
        Log("verified", ("hiddenCancelled", true), ("timeoutMs", Environment.TickCount64 - start));
    }
}
