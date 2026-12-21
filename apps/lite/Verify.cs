using System.Text.Json;
using Microsoft.UI.Windowing;

namespace TimelineDeck.Lite;

sealed partial class Program
{
    async Task Verify()
    {
        Task Check(string test) => Until(test, async () => await Shell.ExecuteScriptAsync(test) == "true");
        await Check("!!document.querySelector('.post')");
        var originalRevision = revision;
        await Shell.ExecuteScriptAsync("window.deck.change('wrong',{type:'preferences',patch:{pageZoom:175}}).then(()=>window.denied=false,()=>window.denied=true)");
        await Check("window.denied===true");
        if (revision != originalRevision || (int?)state["prefs"]!["pageZoom"] == 175) throw new Exception("Cross-deck write");
        await Shell.ExecuteScriptAsync("""
            window.deck.capabilities.demo.demo({id:'test',body:'Lite demo',avatar:'face',handle:'lite',name:'Lite',stats:[0,0,0],minutes:1})
            """);
        await Check("!!document.querySelector('[data-post=test]')");
        await Shell.ExecuteScriptAsync("document.querySelector('[data-post=test] .bm').click()");
        await Check("!!document.querySelector('[data-post=test] .bm.active')");
        await Shell.ExecuteScriptAsync("window.deck.panel({mode:'settings',page:0})");
        await Check("!!document.querySelector('.settings-body')");
        await Shell.ExecuteScriptAsync("document.querySelector('.modal-head button:last-child').click()");
        await Check("!document.querySelector('.settings-body')");
        await Shell.ExecuteScriptAsync($"window.deck.change('{deck}',{{type:'preferences',patch:{{pageZoom:125}}}})");
        await Until("change", () => Task.FromResult((int?)state["prefs"]!["pageZoom"] == 125));
        await Shell.ExecuteScriptAsync("window.deck.boot().then(b=>window.currentZoom=b.state.prefs.pageZoom)");
        await Check("window.currentZoom===125");
        await Load("demo");
        await Check("!!document.querySelector('.post')&&!document.querySelector('[data-post=test]')");
        Log("verified", ("demo", true), ("settings", true), ("reset", true));
        await Load("4");
        await Shell.ExecuteScriptAsync("document.querySelector('.surface').style.setProperty('--column-width','1px')");
        await Until("four visible guests", () => Task.FromResult(tiles.Count == 4 && tiles.Values.All(t => t.Ready && t.Exposed)));
        await Check("document.querySelectorAll('.column .web').length===4 && !document.querySelector('.column .web .spinner')");
        foreach (var tile in tiles.Values)
            if (await tile.Browser.ExecuteScriptAsync("typeof window.deck") != "\"undefined\"") throw new Exception("Exposed deck");
        var first = tiles.Values.First().Browser;
        await first.ExecuteScriptAsync("""
            chrome.webview.postMessage(JSON.stringify({v:1,kind:'request',method:'change',params:{change:{type:'preferences',patch:{pageZoom:175}}}}))
            const child=document.createElement('iframe')
            child.srcdoc='<p>child</p>'
            document.body.append(child)
            """);
        await Until("frame isolated", async () => await first.ExecuteScriptAsync("child.contentDocument.body.innerText==='child' && typeof child.contentWindow.deck==='undefined'") == "true");
        await first.ExecuteScriptAsync("child.remove()");
        if ((int?)state["prefs"]!["pageZoom"] == 175) throw new Exception("Guest write");
        await Shell.ExecuteScriptAsync("window.dispatchEvent(new KeyboardEvent('keydown',{key:'Control',ctrlKey:true}))");
        int n = 0;
        foreach (var tile in tiles.Values)
        {
            n++;
            await Until("tile number", async () => await tile.Browser.ExecuteScriptAsync("document.querySelector('.deck-tile-number')?.textContent") == "\"" + n + "\"");
        }
        await Shell.ExecuteScriptAsync("window.dispatchEvent(new KeyboardEvent('keyup',{key:'Control'}))");
        foreach (var tile in tiles.Values)
            await Until("hidden number", async () => await tile.Browser.ExecuteScriptAsync("!document.querySelector('.deck-tile-number')") == "true");
        foreach (var zoom in new[] { 1, 1.25 })
        {
            await Shell.ExecuteScriptAsync("document.documentElement.style.zoom=" + LiteJson.Encode(zoom));
            await Task.Delay(250);
            var widths = JsonSerializer.Deserialize(await Shell.ExecuteScriptAsync("""
                [...document.querySelectorAll('.column .web')].map(el=>{const r=el.getBoundingClientRect();return Math.round(r.right)-Math.round(r.left)})
                """), LiteJson.Default.DoubleArray)!;
            foreach (int index in new[] { 1, 0, 2, 1 })
            {
                await Shell.ExecuteScriptAsync($"window.dispatchEvent(new KeyboardEvent('keydown',{{key:'{index + 1}',code:'Digit{index + 1}',ctrlKey:true,bubbles:true}}))");
                await Check($"document.querySelectorAll('.column')[{index}].classList.contains('active')");
                await Until("selection width", () => Task.FromResult(widths.Length == 4 && tiles.Values.Select((t, i) => Math.Abs(t.View.Bounds.Width - widths[i]) <= 1).All(x => x)));
                await Until("tile hit test", () => Task.FromResult(tiles.Values.Where(t => t.Exposed).All(t => t.View.IsOnTop())));
                var boxes = tiles.Values.Select(t => t.View.Bounds).ToArray();
                for (int i = 0; i < boxes.Length; i++)
                    foreach (var other in boxes.Skip(i + 1))
                    {
                        var overlap = boxes[i];
                        overlap.Intersect(other);
                        if (overlap.Width > 0 && overlap.Height > 0) throw new Exception("Overlapping tiles");
                    }
            }
            Log("verified", ("zoom", zoom), ("widths", widths));
        }
        await Until("notice covered", async () => await first.ExecuteScriptAsync(
            "!!document.querySelector('[data-deck-cover]')") == "true");
        await Until("notice applied and uncovered", async () => await first.ExecuteScriptAsync(
            "!document.querySelector('[data-deck-cover]') && document.querySelector('time').textContent.startsWith('Update ') && scrollY===0") == "true");
        var requests = tiles.Values.First().Requests;
        var count = requests.Count;
        // insertRule changes the live CSS without changing a style tag's text.
        // A stale cover would now fail the article geometry check and block refresh.
        await first.ExecuteScriptAsync("""
            getSelection().selectAllChildren(document.querySelector('time'))
            const rules = document.head.appendChild(document.createElement('style')).sheet
            rules.insertRule('main article { width: 75% !important }')
            """);
        await Until("next notice", async () => await first.ExecuteScriptAsync("!!document.querySelector('main button[data-deck-notice]')") == "true");
        await Task.Delay(1250);
        if (requests.Count != count) throw new Exception("Refresh discarded a selection");
        await first.ExecuteScriptAsync("getSelection().removeAllRanges()");
        await Until("unselected notice applied", async () => requests.Count == count + 1 &&
            await first.ExecuteScriptAsync("!document.querySelector('[data-deck-cover]')") == "true");
        Log("verified", ("noticeRefresh", true));
        await VerifyTransfer(tiles.Values.First());
        await Shell.ExecuteScriptAsync("window.deck.panel({mode:'settings',page:0})");
        await Check("!!document.querySelector('.settings-body')");
        await Until("settings above tiles", () => Task.FromResult(tiles.Values.All(t => !t.View.Controller!.IsVisible)));
        Log("verified", ("settingsAboveTiles", true));
    }

    async Task VerifyTransfer(Tile tile)
    {
        var target = AppWindow.Create();
        target.Show();
        try
        {
            await tile.Browser.ExecuteScriptAsync("""
                document.body.appendChild(document.createElement('input')).value='test'
                """);
            // Use the guest's wheel path so post-refresh anchoring recognizes intentional scrolling.
            tile.Notify("command", "still-wheel:150");
            await Until("scroll before transfer", async () => await tile.Browser.ExecuteScriptAsync("scrollY===150") == "true");
            tile.View.MoveTo(Microsoft.UI.Win32Interop.GetWindowFromWindowId(target.Id));
            await Task.Delay(300);
            bool preserved = await tile.Browser.ExecuteScriptAsync("scrollY===150 && document.querySelector('input')?.value==='test'") == "true";
            Log("transfer", ("preserved", preserved));
            if (!preserved) throw new Exception("Transfer lost input or scroll position");
        }
        finally
        {
            tile.View.MoveTo(Handle);
            target.Destroy();
        }
    }
}
