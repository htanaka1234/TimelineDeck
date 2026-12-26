using System.Text.Json;
using System.Text.Json.Nodes;
using System.Runtime.InteropServices;
using Microsoft.UI.Windowing;

namespace TimelineDeck.Lite;

sealed partial class Program
{
    async Task VerifyTileTitle()
    {
        var tile = tiles.Values.ElementAt(1);
        var origin = window.Position;
        if (!GetCursorPos(out var cursor)) throw new Exception("Cannot read pointer position");
        const string shown = "getComputedStyle(document.querySelector('.col-head')).opacity === '1'";
        bool CoveredByTitle() => tile.View.Clip.Top > (tile.View.Bounds.Y + 30) * Scale;
        void PointAt(int y)
        {
            var bounds = tile.View.Bounds;
            window.Move(new(window.Position.X + cursor.X - (int)Math.Round((bounds.X + 65) * Scale),
                window.Position.Y + cursor.Y - (int)Math.Round((bounds.Y + y) * Scale)));
        }
        try
        {
            PointAt(31);
            await Until("pointer over WebView", () => Task.FromResult(tile.View.HasPointer()));
            SendMessageW(tile.View.InputWindow, 0x200, 1, ((int)Math.Round(22 * Scale) << 16) | (int)Math.Round(65 * Scale));
            await Task.Delay(650);
            if (await Shell.ExecuteScriptAsync(shown) == "true") throw new Exception("Title shown outside edge or during drag");
            for (int i = 0; i < 2; i++)
            {
                PointAt(22);
                await Until("tile title shown", async () => CoveredByTitle() && await Shell.ExecuteScriptAsync(shown) == "true");
                PointAt(90);
                await Until("tile title hidden", async () => !CoveredByTitle() && await Shell.ExecuteScriptAsync(shown) == "false");
            }
        }
        finally { window.Move(origin); }
        Log("verified", ("tileTitle", true));
    }

    async Task VerifyToolbarHover()
    {
        await Shell.ExecuteScriptAsync("document.querySelector('.window-group > button[aria-pressed=true]').click()");
        await Until("toolbar unpinned", async () => await Shell.ExecuteScriptAsync(
            "!!document.querySelector('.window-group > button[aria-pressed=false]')") == "true");
        if (!GetCursorPos(out var cursor)) throw new Exception("Cannot read pointer position");
        var gap = ScreenPoint(new JsonObject { ["clientX"] = 300d, ["clientY"] = 20d });
        var origin = window.Position;
        window.Move(new(origin.X + cursor.X - gap.X, origin.Y + cursor.Y - gap.Y));
        await Task.Delay(400);
        await Shell.ExecuteScriptAsync("""
            document.querySelector('.reveal-tools')?.dispatchEvent(new PointerEvent('pointermove', {bubbles:true, pointerType:'mouse'}))
            """);
        const string visible = "getComputedStyle(document.querySelector('.topbar')).visibility === 'visible'";
        await Until("toolbar shown", async () => await Shell.ExecuteScriptAsync(visible) == "true");
        await Shell.ExecuteScriptAsync("""
            for (const type of ['pointerover','pointermove','pointerout'])
                document.querySelector('.topbar').dispatchEvent(new PointerEvent(type, {bubbles:true, pointerType:'mouse', clientX:300, clientY:20}))
            """);
        await Task.Delay(600);
        if (!GetCursorPos(out var current) || current != cursor) throw new Exception("Pointer moved during test");
        var held = await Shell.ExecuteScriptAsync(visible) == "true";
        Log("toolbar", ("held", held));
        if (!held) throw new Exception("Toolbar disappeared under stationary pointer");
        window.Move(new(window.Position.X, cursor.Y + 60));
        await Until("toolbar hidden after exit", async () => await Shell.ExecuteScriptAsync(visible) == "false");
        Log("toolbar", ("hiddenAfterExit", true));
    }

    async Task<Program> WaitPanel(string key)
    {
        var id = PanelKey(key);
        await Until(key + " window", () => Task.FromResult(PanelWindow(id)?.panelReady == true));
        return PanelWindow(id)!;
    }

    Task WaitPanelClosed(string key) =>
        Until(key + " closed", () => Task.FromResult(PanelWindow(PanelKey(key)) == null));

    async Task Verify()
    {
        Task Check(string test) => Until(test, async () => await Shell.ExecuteScriptAsync(test) == "true");
        await Check("!!document.querySelector('.post')");
        await Check("!!document.querySelector('.window-group > button[aria-pressed=true]')");
        await Check("!!document.querySelector('#navigation button[aria-keyshortcuts~=F9][aria-pressed=true]')");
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
        var settings = await WaitPanel("settings");
        if (settings.Handle == Handle || await settings.Shell.ExecuteScriptAsync("!!document.querySelector('.settings-body')") != "true")
            throw new Exception("Expected separate settings window");
        var deckBounds = Bounds;
        var before = settings.Bounds;
        settings.window.MoveAndResize(new(before.X + 16, before.Y + 16, before.Width, before.Height - 40));
        await Until("move and resize settings", () => Task.FromResult(
            settings.Bounds.Location != before.Location && settings.Bounds.Height < before.Height));
        if (Bounds != deckBounds) throw new Exception("Moving settings changed the deck bounds");
        await Check("!!document.querySelector('.post') && !document.querySelector('.settings-body')");
        await Shell.ExecuteScriptAsync("document.querySelector('[data-post=test] .bm').click()");
        await Check("!!document.querySelector('[data-post=test] .bm:not(.active)')");
        await settings.Shell.ExecuteScriptAsync($"window.deck.change('{deck}',{{type:'preferences',patch:{{pageZoom:125}}}})");
        await Until("change", () => Task.FromResult((int?)state["prefs"]!["pageZoom"] == 125));
        await Shell.ExecuteScriptAsync("window.deck.boot().then(b=>window.currentZoom=b.state.prefs.pageZoom)");
        await Check("window.currentZoom===125");
        await Shell.ExecuteScriptAsync("window.deck.panel({mode:'settings',page:2}).then(()=>window.reopened=true)");
        await Check("window.reopened===true");
        if (await WaitPanel("settings") != settings) throw new Exception("Settings window duplicated");
        await settings.Shell.ExecuteScriptAsync("document.querySelector('.modal-head button:last-child').click()");
        await WaitPanelClosed("settings");
        await Load("demo");
        await Check("!!document.querySelector('.post')&&!document.querySelector('[data-post=test]')");
        Log("verified", ("demo", true), ("settings", true), ("reset", true));
        await Load("4");
        await Shell.ExecuteScriptAsync("document.querySelector('.surface').style.setProperty('--column-width','1px')");
        await Check("""
            (() => {
                const deck = document.querySelector('.surface')
                if (deck.scrollWidth > deck.clientWidth || deck.offsetHeight !== deck.clientHeight) return false
                deck.style.setProperty('--column-width', '51%')
                const visible = deck.scrollWidth > deck.clientWidth && deck.offsetHeight > deck.clientHeight
                deck.scrollLeft = deck.scrollWidth
                const moved = deck.scrollLeft > 0
                deck.style.setProperty('--column-width', '1px')
                return visible && moved && deck.scrollLeft === 0 && deck.offsetHeight === deck.clientHeight
            })()
            """);
        await Until("four visible guests", () => Task.FromResult(tiles.Count == 4 && tiles.Values.All(t => t.Ready && t.Exposed)));
        await Check("document.querySelectorAll('.column .web').length===4 && !document.querySelector('.column .web .spinner')");
        foreach (var tile in tiles.Values)
            if (await tile.Browser.ExecuteScriptAsync("typeof window.deck") != "\"undefined\"") throw new Exception("Exposed deck");
        if (args.Contains("--tile-title"))
        {
            await VerifyTileTitle();
            return;
        }
        if (args.Contains("--toolbar-hover"))
        {
            await VerifyToolbarHover();
            return;
        }
        var first = tiles.Values.First().Browser;
        await first.ExecuteScriptAsync($$$"""
            const session=crypto.randomUUID()
            window.tryWrite=w=>{
              const send=(seq,method,params)=>w.chrome.webview.postMessage(JSON.stringify({v:1,kind:'request',id:session+'/'+seq,method,params}))
              send(1,'hello',{role:'deck'})
              send(2,'change',{deck:'{{{deck}}}',change:{type:'preferences',patch:{pageZoom:175}},clear:[]})
            }
            tryWrite(window)
            const child=document.createElement('iframe')
            child.srcdoc='<p>child</p>'
            document.body.append(child)
            """);
        await Until("frame isolated", async () => await first.ExecuteScriptAsync("child.contentDocument.body.innerText==='child' && typeof child.contentWindow.deck==='undefined'") == "true");
        if (await first.ExecuteScriptAsync("""
            (()=>{const w=child.contentWindow
            if(w.chrome?.webview) tryWrite(w)
            return [window,w].every(x=>!x.deck&&!x.process&&!x.require&&!x.liteRefresh)})()
            """) != "true") throw new Exception("Exposed host environment");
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
        await VerifyActivation();
        if (args.Contains("--activation")) return;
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
        await VerifyDisplayPower();
        await VerifyOcclusion();
        await VerifyTransfer(tiles.Values.First());
        await first.ExecuteScriptAsync("void fetch('/i/api/graphql/test/SearchTimeline')");
        await Check("window.liteRefresh({type:'limits',now:Date.now()}).some(x=>x.operation==='SearchTimeline' && x.limit===5 && x.remaining===3)");
        Log("verified", ("rateHeaders", true));
        VerifyStaleLayout();
        await Shell.ExecuteScriptAsync("window.deck.panel({mode:'settings',page:0})");
        settings = await WaitPanel("settings");
        await Check("!!document.querySelector('.surface') && !document.querySelector('.settings-body')");
        if (!tiles.Values.Any(t => t.Exposed)) throw new Exception("Settings replaced deck tiles");
        PostMessageW(settings.Handle, 0x10, 0, 0);
        await WaitPanelClosed("settings");
        Log("verified", ("independentSettings", true));
        fixturePrelude = IgnoreCursor;
        try
        {
            await VerifyNotifications();
            await VerifyOffscreen();
            await VerifyRecovery();
        }
        finally { fixturePrelude = null; }
        await VerifyTiming();
    }

    // Isolate automatic refresh tests from the desktop cursor. The
    // notification and handoff trials inject their own enter/leave events.
    const string IgnoreCursor = "document.addEventListener('mouseenter',e=>{if(e.isTrusted)e.stopPropagation()},true);";

    void VerifyStaleLayout()
    {
        var columns = state["decks"]![0]!["columns"]!.AsArray();
        var mounts = new JsonArray();
        foreach (var t in tiles.Values)
        {
            var mount = t.Config.DeepClone();
            mount["box"] = new JsonObject { ["x"] = 0d, ["y"] = 50d, ["width"] = 250d, ["height"] = 200d };
            mounts.Add(mount);
        }
        var removed = columns[0]!;
        columns.RemoveAt(0);
        var wrong = (string)columns[0]!["id"]!;
        mounts.Single(m => (string?)m!["key"] == wrong)!["profile"] = "wrong-account";
        Sync(new() { ["deck"] = deck, ["mounts"] = mounts, ["en"] = false, ["left"] = 0d });
        columns.Insert(0, removed);
        if (tiles.ContainsKey((string)removed["id"]!) || tiles[wrong].Exposed ||
            tiles.Values.Count(t => t.Exposed) != 2) throw new Exception("Stale layout accepted");
        Log("verified", ("staleLayout", true));
    }

    async Task VerifyNotifications()
    {
        var (model, html) = ReadDeck("4");
        var columns = model["decks"]![0]!["columns"]!.AsArray();
        while (columns.Count > 1) columns.RemoveAt(1);
        var column = columns[0]!;
        column["kind"] = "notifications";
        column["url"] = "https://x.com/notifications";
        column["refreshSeconds"] = 0;
        var key = (string)column["id"]!;
        html[key] = """
            <!doctype html><meta charset="utf-8">
            <a data-testid="AppTabBar_Notifications_Link" href="/notifications"><span data-testid="unread">2</span></a>
            <main><div data-testid="notification">First</div></main>
            <script>
            window.acks=0
            document.querySelector('a').onclick=e=>{e.preventDefault();window.acks++}
            </script>
            """;
        await Load((model, html));
        await Until("notification tile", () => Task.FromResult(tiles.TryGetValue(key, out var t) && t.Ready && t.Exposed));
        var tile = tiles[key];
        var initial = tile.Version;
        await Until("first notification acknowledged", async () => await tile.Browser.ExecuteScriptAsync("window.acks===1") == "true");
        await tile.Browser.ExecuteScriptAsync("document.querySelector('[data-testid=unread]').textContent='1'");
        await Task.Delay(2200);
        if (tile.Version != initial || await tile.Browser.ExecuteScriptAsync("window.acks") != "1")
            throw new Exception("Repeated notification acknowledgement or early reload");
        await tile.Browser.ExecuteScriptAsync("document.documentElement.dispatchEvent(new MouseEvent('mouseenter'))");
        await Until("notification pointer entered", () => Task.FromResult(tile.Pointed));
        await tile.Browser.ExecuteScriptAsync("document.querySelector('[data-testid=unread]').textContent='3'");
        await Until("unread increase pending while pointed", () => Task.FromResult(tile.Unread == 3 && tile.Pointed));
        if (tile.Next != null || tiles[key] != tile) throw new Exception("Notification refreshed while pointed");
        await tile.Browser.ExecuteScriptAsync("document.documentElement.dispatchEvent(new MouseEvent('mouseleave'))");
        await Until("notification pointer left", () => Task.FromResult(!tile.Pointed));
        await Until("unread increase reloaded", () => Task.FromResult(tiles[key] != tile && tiles[key].Ready));
        var replacement = tiles[key];
        var navigation = replacement.Navigation;
        await RestoreTimer(key, replacement, true);
        await Until("reopen notifications", () => Task.FromResult(replacement.Navigation != navigation && replacement.Ready));
        Log("verified", ("noticeAck", 1), ("unreadReload", true));
    }

    [StructLayout(LayoutKind.Sequential)]
    struct PowerSetting
    {
        public Guid Setting;
        public uint Length;
        public uint Value;
    }

    [DllImport("user32.dll")]
    static extern nint SendMessageW(nint hwnd, uint message, nuint wParam, in PowerSetting setting);

    async Task VerifyDisplayPower()
    {
        void Display(uint status)
        {
            var setting = new PowerSetting { Setting = SessionDisplayStatus, Length = 4, Value = status };
            SendMessageW(Handle, PowerBroadcast, SettingChange, in setting);
        }

        await Shell.ExecuteScriptAsync("document.querySelector('.surface').style.setProperty('--column-width','51%');document.querySelector('.surface').scrollLeft=0");
        await Until("two exposed", () => Task.FromResult(tiles.Values.Count(t => t.Exposed) == 2));
        var reading = tiles.Values.Last(t => t.Exposed);
        await Until("reading older posts", async () =>
        {
            if (reading.Refreshing) return false;
            return await reading.Browser.ExecuteScriptAsync("""
                window.dispatchEvent(new WheelEvent('wheel',{deltaY:320,bubbles:true}))
                scrollTo(0,320)
                scrollY>100
                """) == "true";
        });
        PowerSetting empty = default;
        SendMessageW(Handle, SessionChange, 7, in empty);
        if (!hidden) throw new Exception("Session lock left tiles active");
        SendMessageW(Handle, PowerBroadcast, 4, in empty);
        SendMessageW(Handle, SessionChange, 8, in empty);
        if (!hidden) throw new Exception("Unlock overrode suspend");
        Display(0);
        SendMessageW(Handle, PowerBroadcast, 18, in empty);
        if (!hidden) throw new Exception("Resume overrode display off");
        await Until("display off", () => Task.FromResult(tiles.Values.All(t => t.Suspended && !t.Changing)));
        int before = tiles.Values.Sum(t => t.Requests.Count);
        await Task.Delay(6000);
        if (tiles.Values.Sum(t => t.Requests.Count) != before) throw new Exception("Display off refreshed a tile");
        presenter.Minimize();
        await Until("minimized", () => Task.FromResult(!windowVisible));
        Display(1);
        if (!hidden || tiles.Values.Any(t => t.View.Controller!.IsVisible)) throw new Exception("Display on overrode hidden window");
        Display(0);
        presenter.Restore();
        await Until("restored", () => Task.FromResult(windowVisible));
        if (!hidden) throw new Exception("Window show overrode display off");
        var start = DateTimeOffset.UtcNow.ToUnixTimeMilliseconds();
        Display(1);
        await Until("resume at top only", () => Task.FromResult(tiles.Values.Any(t =>
            t != reading && t.Exposed && t.Requests.Any(r => r >= start))));
        await Task.Delay(1500);
        if (reading.Requests.Any(r => r >= start) || await reading.Browser.ExecuteScriptAsync("scrollY>100") != "true")
            throw new Exception("Resume overrode reading pause");
        await reading.Browser.ExecuteScriptAsync("scrollTo(0,0)");
        await Until("visible requests after display on", () => Task.FromResult(tiles.Values.Count(t =>
            t.Exposed && t.Requests.Any(r => r >= start)) == 2));
        if (tiles.Values.Any(t => !t.Exposed && (!t.Suspended || t.Requests.Any(r => r >= start))))
            throw new Exception("Display on resumed a hidden tile");
        Log("verified", ("displayOffRequests", 0), ("readingPause", true), ("displayOnColumns", 2));
    }

    async Task VerifyOcclusion()
    {
        var tile = tiles.Values.First(t => t.Exposed);
        var r = tile.View.Clip;
        await tile.Browser.ExecuteScriptAsync("window.beforeCover = true");
        var coverPresenter = OverlappedPresenter.Create();
        coverPresenter.SetBorderAndTitleBar(false, false);
        coverPresenter.IsAlwaysOnTop = true;
        var cover = AppWindow.Create(coverPresenter);
        try
        {
            cover.MoveAndResize(new Windows.Graphics.RectInt32(r.Left - 8, r.Top - 8, r.Right - r.Left + 16, r.Bottom - r.Top + 16));
            cover.Show();
            await Until("covered tile", () => Task.FromResult(tile.Covered && !tile.View.Controller!.IsVisible));
            if (tile.Suspended) throw new Exception("Suspended without grace period");
            await Until("covered suspend", () => Task.FromResult(tile.Suspended));
            var before = tile.Requests.Count;
            await Task.Delay(5500);
            if (tile.Requests.Count != before) throw new Exception("Covered tile fetched");
            cover.Move(new Windows.Graphics.PointInt32(r.Left + 32, r.Top - 8));
            await Until("partly visible refresh", () => Task.FromResult(!tile.Covered && !tile.Suspended && tile.Requests.Count > before));
            if (await tile.Browser.ExecuteScriptAsync("window.beforeCover") != "true")
                throw new Exception("Covered tile was reloaded");
            await tile.Browser.ExecuteScriptAsync("""
                window.draft = document.body.appendChild(document.createElement("div"))
                draft.contentEditable = "true"
                draft.dataset.testid = "tweetTextarea_0"
                draft.textContent = "draft"
                """);
            await Until("editing", () => Task.FromResult(tile.Editing));
            cover.Move(new Windows.Graphics.PointInt32(r.Left - 8, r.Top - 8));
            await Until("covered draft", () => Task.FromResult(tile.Covered));
            await Task.Delay(3500);
            if (tile.Suspended) throw new Exception("Suspended during editing");
            cover.Hide();
            await Until("exposed draft", () => Task.FromResult(!tile.Covered));
            await tile.Browser.ExecuteScriptAsync("window.draft.remove()");
            await Until("editing finished", () => Task.FromResult(!tile.Editing));
            Log("verified", ("coveredRequests", 0), ("partialResume", true), ("draftPreserved", true));
        }
        finally { cover.Destroy(); }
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
