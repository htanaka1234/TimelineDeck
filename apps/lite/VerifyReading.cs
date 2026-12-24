using System.Text.Json.Nodes;

namespace TimelineDeck.Lite;

sealed partial class Program
{
    async Task<Tile> PreloadedComposer(string owner)
    {
        var host = await WaitPanel("compose");
        var handle = (string)state["profiles"]!.AsArray().Single(p => (string?)p!["id"] == owner)!["handle"]!;
        await Until("preloaded composer controller for " + handle, () => Task.FromResult(
            host.tiles.TryGetValue("compose", out var t) && t.Ready));
        var tile = host.tiles["compose"];
        if (tile.Profile != owner) throw new Exception("Wrong preloaded profile for " + handle);
        await Until("preloaded post button for " + handle, async () => await tile.Browser.ExecuteScriptAsync(
            "!!document.querySelector('[data-testid=tweetButton]')") == "true");
        if (await tile.Browser.ExecuteScriptAsync("document.body.dataset.account") != LiteJson.Encode(handle))
            throw new Exception("Wrong preloaded session for " + handle);
        if (host.window.IsVisible || tile.View.Controller!.IsVisible || host.fixturePosts.Count != 0)
            throw new Exception("Preloading showed a window or sent a post");
        return tile;
    }

    async Task VerifyReading(Func<string, Task> change, Func<string, Task> check, JsonArray columns, string alice, string bob)
    {
        string Key(string owner) => (string)columns.Single(c => (string?)c!["profile"] == owner)!["id"]!;
        var a = Key(alice);
        var b = Key(bob);
        async Task<Tile> Visible(Program host, string key, string owner)
        {
            await Until("visible " + key + " " + owner, () => Task.FromResult(host.tiles.TryGetValue(key, out var t) &&
                t.Ready && t.Profile == owner && t.Exposed && t.View.Controller!.IsVisible));
            return host.tiles[key];
        }
        var first = await Visible(this, a, alice);
        var other = await Visible(this, b, bob);
        // Reading fixtures run unattended and need an active profile lookup.
        if (Idle()) Log("reading-idle");
        await change("{type:'preferences',patch:{idleMinutes:0}}");
        await Until("profile preview available", () => Task.FromResult(CanVisit(other)));
        LookupSignal(other, "profile-preview", "fixture");
        await Until("isolated profile", () => Task.FromResult(
            Cached(other, "fixture")?["text"]?.ToString() == "Local profile for bob"));
        if (Cached(first, "fixture") != null) throw new Exception("Shared profile cache");
        await change($"{{type:'edit-column',id:'{b}',patch:{{profile:'{alice}'}}}}");
        var second = await Visible(this, b, alice);
        await change($"{{type:'edit-column',id:'{a}',patch:{{refreshSeconds:0,filter:{{regions:[],languages:['ja'],showRegion:false}}}}}}");
        foreach (var tile in new[] { first, second })
            await tile.Browser.ExecuteScriptAsync("""
                document.querySelector('main>div').innerHTML=['ja','en'].map((lang,i)=>
                `<div data-testid="cellInnerDiv"><article data-testid="tweet"><a href="/fixture/status/${i+1}"><time>4m</time></a>
                <div data-testid="tweetText" lang="${lang}">${lang}</div></article></div>`).join('')
                """);
        const string rows = "[...document.querySelectorAll('[data-testid=tweetText]')].filter(e=>e.offsetHeight).map(e=>e.lang).join()";
        await Until("independent filters", async () => await first.Browser.ExecuteScriptAsync(rows) == "\"ja\"" &&
            await second.Browser.ExecuteScriptAsync(rows) == "\"ja,en\"");
        Log("filtered");
        await VerifyTimeline(change, a, first, second);
        var c = Guid.NewGuid().ToString();
        var d = Guid.NewGuid().ToString();
        foreach (var key in new[] { c, d })
        {
            var copy = columns[0]!.DeepClone();
            copy["id"] = key;
            copy["profile"] = alice;
            await change($"{{type:'add-column',column:{copy.ToJsonString()},below:'{a}'}}");
            await Visible(this, key, alice);
        }
        await change($"{{type:'edit-column',id:'{a}',patch:{{height:{{unit:'px',value:180}}}}}}");
        await change("{type:'equalize'}");
        string Box(string key) => $"document.getElementById('web-{key}').closest('.column').getBoundingClientRect()";
        await check($"({Box(a)}.height===180 && Math.abs({Box(c)}.height-{Box(d)}.height)<=1 && {Box(c)}.width==={Box(a)}.width)");
        await change($"{{type:'place-tile',id:'{a}',drop:{{target:'{b}',side:'below'}}}}");
        await check($"({Box(a)}.height===180 && {Box(a)}.x==={Box(b)}.x && {Box(a)}.x!=={Box(c)}.x)");
        if (tiles[a] != first) throw new Exception("Moved tile lost its controller");
        Log("layout");
        await change($"{{type:'edit-column',id:'{d}',patch:{{url:'https://x.com/i/lists/442211',kind:'lists',title:''}}}}");
        await Until("list", () => Task.FromResult(tiles.TryGetValue(d, out var t) && t.Ready && t.Url.EndsWith("/442211")));
        var list = tiles[d].Browser;
        await list.ExecuteScriptAsync("document.title='(2) 鉄道ニュース / X'");
        var title = $"document.getElementById('web-{d}').closest('.column').querySelector('.col-title').textContent";
        await check(title + "==='鉄道ニュース'");
        await change($"{{type:'edit-column',id:'{d}',patch:{{title:'手動名'}}}}");
        await list.ExecuteScriptAsync("document.title='(5) Updated / X'");
        await check(title + "==='手動名'");
        Log("list-title");

        await change("{type:'preferences',patch:{warm:true,reset:false,pinToolbar:true}}");
        var preloaded = await PreloadedComposer(alice);
        await Shell.ExecuteScriptAsync($"deck.panel({{mode:'compose',deck:'{deck}',primary:'{alice}',profile:'{alice}'}})");
        async Task Shortcut(Tile tile, string key, int code)
        {
            foreach (var phase in new[] { "keyDown", "keyUp" })
                await tile.Browser.CallDevToolsProtocolMethodAsync("Input.dispatchKeyEvent",
                    $$"""{"type":"{{phase}}","modifiers":2,"key":"{{key}}","windowsVirtualKeyCode":{{code}}}""");
        }
        var compose = await WaitPanel("compose");
        if (await Visible(compose, "compose", alice) != preloaded) throw new Exception("Recreated preloaded composer");
        Log("composer-alice");
        await compose.Shell.ExecuteScriptAsync("document.querySelector('.profile-select button').click()");
        await Until("posting accounts", async () => await compose.Shell.ExecuteScriptAsync(
            "!!document.querySelector('.profile-select .account-option')") == "true");
        await compose.Shell.ExecuteScriptAsync("[...document.querySelectorAll('.profile-select .account-option')].find(b=>b.textContent.includes('bob')).click()");
        var composer = await Visible(compose, "compose", bob);
        await Until("bob fixture", async () => await composer.Browser.ExecuteScriptAsync("document.body?.dataset.account==='bob' && document.readyState==='complete' && !!document.querySelector('style') && !!document.querySelector('button')") == "true");
        composer.View.Controller!.MoveFocus(Microsoft.Web.WebView2.Core.CoreWebView2MoveFocusReason.Programmatic);
        await Shortcut(composer, "Enter", 13);
        await Until("post request", () => Task.FromResult(compose.fixturePosts.Count > 0));
        if (!compose.window.IsVisible || !composer.Exposed) throw new Exception("Premature close");
        await composer.Browser.ExecuteScriptAsync("history.pushState({},'', '/home')");
        await Until("posted window closed", () => Task.FromResult(compose.closed));
        await Until("posted", () => Task.FromResult((string?)state["decks"]![0]!["lastPoster"] == bob));
        foreach (var owner in new[] { bob, alice })
        {
            if (owner == alice)
            {
                await PreloadedComposer(bob);
                await change("{type:'preferences',patch:{reset:true}}");
            }
            preloaded = await PreloadedComposer(owner);
            await check("!!document.querySelector('button.write')");
            await Shell.ExecuteScriptAsync("document.querySelector('button.write').click()");
            var draft = await WaitPanel("compose");
            var opened = await Visible(draft, "compose", owner);
            if (opened != preloaded) throw new Exception("Lost preloaded posting account");
            if (owner == bob)
            {
                await opened.Browser.ExecuteScriptAsync("document.body.append(Object.assign(document.createElement('textarea'),{value:'unsent'}))");
                await change("{type:'preferences',patch:{warm:false}}");
                await Shell.ExecuteScriptAsync("document.querySelector('button.write').click()");
                await change("{type:'preferences',patch:{warm:true}}");
                if (draft.closed || !draft.window.IsVisible ||
                    await opened.Browser.ExecuteScriptAsync("document.querySelector('textarea')?.value==='unsent'") != "true")
                    throw new Exception("Preload setting discarded a draft");
            }
            await draft.Shell.ExecuteScriptAsync("document.querySelector('.modal-head button:last-child').click()");
            await Until("draft closed", () => Task.FromResult(draft.closed));
            if (draft.fixturePosts.Count != 0) throw new Exception("Cancelled draft posted");
        }
        await PreloadedComposer(alice);
        await change("{type:'preferences',patch:{warm:false}}");
        await WaitPanelClosed("compose");
        if (compose.fixturePosts is not ["https://post.invalid/bob"]) throw new Exception("Unexpected posts " + string.Join(",", compose.fixturePosts));
        Log("reading", ("post", compose.fixturePosts.Single()));
    }
}
