using System.Runtime.InteropServices;
using System.Text.Json.Nodes;
using Microsoft.UI.Windowing;
using Windows.Graphics;

namespace TimelineDeck.Lite;

sealed partial class Program
{
    [DllImport("user32.dll", EntryPoint = "GetWindowRect")]
    static extern bool ReadTestBounds(nint hwnd, out ScreenRect bounds);

    // Opt-in desktop trial. Windows owns the drag and chooses the snap zones.
    async Task VerifySnap(Func<string, Task> change)
    {
        var area = WorkAreas().Single();
        Log("work-area", ("x", area.X), ("y", area.Y), ("width", area.Width), ("height", area.Height));
        foreach (bool pinned in new[] { false, true })
        {
            await change($"{{type:'preferences',patch:{{pinToolbar:{(pinned ? "true" : "false")}}}}}");
            foreach (var zone in new[] { "top", "restore", "left", "right", "top-left", "top-right", "bottom-left", "bottom-right" })
            {
                if (zone != "restore")
                {
                    if (Maximized) presenter.Restore();
                    window.MoveAndResize(Physical(new System.Drawing.Rectangle(area.X + area.Width / 4,
                        area.Y + area.Height / 4, area.Width / 2, area.Height / 2)));
                    window.Show();
                }
                if (!pinned && !Maximized)
                    await Shell.ExecuteScriptAsync("document.querySelector('.drawer-zone').dispatchEvent(new PointerEvent('pointermove', {bubbles:true,pointerType:'mouse'}))");
                var selector = pinned || Maximized ? ".tools-open .topbar" : ".quiet .reveal-tools";
                await Until("toolbar state", async () => await Shell.ExecuteScriptAsync(
                    $"!!document.querySelector('{selector}')?.offsetHeight") == "true");
                await Task.Delay(300);
                var gap = JsonNode.Parse(await Shell.ExecuteScriptAsync($$"""
                    (()=>{
                      const bar=document.querySelector('{{selector}}').getBoundingClientRect()
                      const x=bar.width*.34-12, y=bar.y+bar.height/2
                      if(document.elementFromPoint(x,y)?.closest('button,.searchbox')) return null
                      return {clientX:x,clientY:y}
                    })()
                    """)) ?? throw new Exception("No free toolbar gap");
                var point = ScreenPoint(gap.AsObject());
                Log("drag", ("pinned", pinned), ("zone", zone), ("hwnd", Handle.ToInt64()), ("x", point.X), ("y", point.Y));
                if (await Task.Run(Console.ReadLine).WaitAsync(TimeSpan.FromSeconds(45)) != "done")
                    throw new Exception("Snap trial cancelled");
                await Task.Delay(450);
                if (DwmGetWindowAttribute(Handle, 9, out ScreenRect frame, 16) != 0)
                    throw new Exception("Cannot read snapped bounds");
                await Task.Delay(700);
                if (DwmGetWindowAttribute(Handle, 9, out ScreenRect later, 16) != 0 || later != frame)
                    throw new Exception("Window moved after drop");
                Log("drop", ("zone", zone), ("maximized", Maximized), ("left", frame.Left),
                    ("top", frame.Top), ("right", frame.Right), ("bottom", frame.Bottom));
            }
        }
    }

    [DllImport("user32.dll")] static extern nint GetFocus();

    async Task VerifyFullscreen(Program other, Tile tile)
    {
        void PressF11(Microsoft.Web.WebView2.Core.CoreWebView2Controller controller)
        {
            controller.MoveFocus(Microsoft.Web.WebView2.Core.CoreWebView2MoveFocusReason.Programmatic);
            var target = GetFocus();
            if (target == 0) throw new Exception("No focused WebView");
            PostMessageW(target, 0x100, 0x7a, 0x00570001);
            PostMessageW(target, 0x101, 0x7a, unchecked((int)0xc0570001));
        }

        SetForegroundWindow(Handle);
        var original = Bounds;
        var neighbor = other.Bounds;
        var screen = DisplayArea.GetFromWindowId(window.Id, DisplayAreaFallback.Primary).OuterBounds;
        foreach (bool maximize in new[] { false, true })
        {
            if (maximize) presenter.Maximize();
            await Until("starting window state", () => Task.FromResult(Maximized == maximize));
            if (maximize) PressF11(tile.View.Controller!);
            else await Shell.ExecuteScriptAsync("""document.querySelector('.drawer-brand [aria-keyshortcuts="F11"]').click()""");
            await Until("fullscreen deck", async () =>
                window.Position.X == screen.X && window.Position.Y == screen.Y &&
                window.ClientSize.Width == screen.Width && window.ClientSize.Height == screen.Height &&
                await Shell.ExecuteScriptAsync("""!!document.querySelector('.app.fullscreen.tools-open .window-buttons [aria-keyshortcuts="F11"]')""") == "true");
            if (other.Bounds != neighbor || await other.Shell.ExecuteScriptAsync("!!document.querySelector('.app.fullscreen')") != "false")
                throw new Exception("Fullscreen changed another deck");
            if (maximize) PressF11(ui);
            else await Shell.ExecuteScriptAsync("""document.querySelector('.window-buttons [aria-keyshortcuts="F11"]').click()""");
            await Until("exit fullscreen", async () => Maximized == maximize &&
                await Shell.ExecuteScriptAsync("!!document.querySelector('.app:not(.fullscreen)')") == "true");
            if (maximize) presenter.Restore();
            await Until("restore original bounds", () => Task.FromResult(Bounds == original));
        }
    }

    async Task VerifyMinimize(Program? neighbor)
    {
        foreach (var native in new[] { false, true })
        {
            if (native && args.Contains($"--verify-shortcut={OpenIds().Length}"))
            {
                SetForegroundWindow(Handle);
                await Until("shortcut target", () => Task.FromResult(GetForegroundWindow() == Handle));
                Log("press-win-down", ("hwnd", Handle.ToInt64()));
            }
            else if (native) PostMessageW(Handle, 0x0112, 0xF020, 0); // WM_SYSCOMMAND / SC_MINIMIZE
            else await Shell.ExecuteScriptAsync("document.querySelector('.window-buttons button').click()");
            await Until("minimize to tray", () => Task.FromResult(parked && !window.IsVisible));
            if (OpenIds().Contains(deck) || (neighbor != null && (!neighbor.window.IsVisible || neighbor.parked)))
                throw new Exception("Minimizing affected another deck or left the deck open");
            RestoreGroup();
            await Until("tray restore", () => Task.FromResult(!parked && window.IsVisible && !IsIconic(Handle) &&
                OpenIds().Contains(deck) && OpenIds().Length == (neighbor == null ? 1 : 2)));
            Log("minimize-restored", ("native", native), ("decks", OpenIds().Length));
        }
    }

    async Task VerifyWindows(string account, Func<string, Task> change)
    {
        if (!AccountTest) throw new InvalidOperationException("Requires isolated account fixtures");
        if (tray?.Available != true) throw new Exception("Tray icon was not registered");
        await change("{type:'window',patch:{pinSidebar:false}}");
        await Until("sidebar edge", async () => await Shell.ExecuteScriptAsync("!!document.querySelector('.drawer-edge')") == "true");
        await Shell.ExecuteScriptAsync("""
            document.querySelector('.drawer-edge').dispatchEvent(new PointerEvent('pointerover', {bubbles:true,pointerType:'mouse'}))
            """);
        await Until("sidebar preview", async () => await Shell.ExecuteScriptAsync("!!document.querySelector('aside')") == "true");
        const string aligned = """
            (()=>{
              const zone=document.querySelector('.drawer-zone').getBoundingClientRect()
              const panel=document.querySelector('aside').getBoundingClientRect()
              return panel.left===zone.left && panel.top===zone.top && panel.bottom===zone.bottom
            })()
            """;
        var preview = await Shell.ExecuteScriptAsync(aligned);
        await Shell.ExecuteScriptAsync("document.querySelector('.drawer-edge').click()");
        await Until("pinned sidebar", async () => await Shell.ExecuteScriptAsync("!!document.querySelector('.drawer-open aside')") == "true");
        var pinned = await Shell.ExecuteScriptAsync(aligned);
        Log("sidebar", ("preview", preview), ("pinned", pinned));
        if (preview != "true" || pinned != "true")
            throw new Exception($"Sidebar alignment: preview={preview}, pinned={pinned}");

        var first = deck;
        var home = state["decks"]!.AsArray().Single(d => (string?)d!["id"] == first)!;
        var key = (string)home["columns"]!.AsArray().Single(c => (string?)c!["profile"] == account)!["id"]!;
        async Task<Program> Create(string title)
        {
            var id = Guid.NewGuid().ToString();
            await Shell.ExecuteScriptAsync($$"""
                window.created=null;
                deck.change('{{first}}',{type:'create-deck',id:'{{id}}',title:'{{title}}',primary:'{{account}}'})
                    .then(ok=>window.created=ok)
                """);
            await Until("create " + title, async () => await Shell.ExecuteScriptAsync("window.created") == "true");
            return await OpenDeck(id);
        }

        await VerifyMinimize(null);
        var second = await Create("Second");
        await second.VerifyMinimize(this);
        await VerifyFullscreen(second, tiles[key]);
        var third = await Create("Third");
        await second.Shell.ExecuteScriptAsync($$"""
            deck.panel({mode:'compose',deck:'{{second.deck}}',primary:'{{account}}',profile:'{{account}}'})
            """);
        var compose = await second.WaitPanel("compose");
        await Until("shared Alice login", async () => compose.tiles.TryGetValue("compose", out var composer) &&
            composer.Ready && composer.Exposed && composer.Profile == account &&
            await composer.Browser.ExecuteScriptAsync("document.body?.dataset.account==='alice' && !!document.querySelector('[data-testid=tweetButton]')") == "true");
        var draft = compose.tiles["compose"];
        await draft.Browser.ExecuteScriptAsync("""
            document.body.append(Object.assign(document.createElement('textarea'),{id:'draft',value:'unsent'}))
            """);
        var limit = new JsonObject
        {
            ["operation"] = "HomeTimeline", ["status"] = 200, ["limit"] = 5, ["remaining"] = 4
        };
        var copy = home["columns"]!.AsArray().Single(c => (string?)c!["id"] == key)!.DeepClone();
        var copyId = Guid.NewGuid().ToString();
        copy["id"] = copyId;
        await third.Shell.ExecuteScriptAsync($"deck.change('{third.deck}',{{type:'add-column',column:{copy.ToJsonString()}}})");
        await Until("second home", () => Task.FromResult(third.tiles.TryGetValue(copyId, out var other) && other.Ready));
        var remote = third.tiles[copyId];
        limit["reset"] = DateTimeOffset.UtcNow.ToUnixTimeMilliseconds() + 60000;
        await third.Evaluate(remote, "page", new() { ["reading"] = limit.DeepClone() });
        async Task<bool> CanTake(Program host, Tile source, int reserve, int seconds = 120)
        {
            var action = await host.Evaluate(source, "tick", new()
            {
                ["key"] = source.Config["key"]?.DeepClone(), ["state"] = "notice",
                ["location"] = source.Url, ["available"] = true, ["reserve"] = reserve,
                ["display"] = new JsonObject { ["refreshSeconds"] = seconds }
            });
            return action != null;
        }
        var local = tiles[key];
        if (await CanTake(this, local, 100))
            throw new Exception("Automatic request ignored full reserve");
        var decisions = await Task.WhenAll(CanTake(this, local, 50), CanTake(third, remote, 50));
        if (!decisions[0] || decisions[1])
            throw new Exception("Last automatic request was not shared between windows");
        await Evaluate(local, "finish");
        var display = DisplayArea.GetFromWindowId(window.Id, DisplayAreaFallback.Primary);
        var area = display.WorkArea;
        area.X += display.OuterBounds.X;
        area.Y += display.OuterBounds.Y;
        var boundsForTest = new RectInt32(area.X, area.Y, Math.Min((int)(760 * Scale), area.Width / 2),
            Math.Min((int)(600 * Scale), area.Height));
        window.MoveAndResize(boundsForTest);
        boundsForTest.X += boundsForTest.Width;
        third.window.MoveAndResize(boundsForTest);
        window.Show();
        third.window.Show();
        var edge = WorkAreas().Min(a => a.Left);
        window.Move(new PointInt32(edge - window.Size.Width / 3, area.Y));
        await Task.Delay(300);
        var dropped = Bounds;
        SendMessageW(Handle, 0x232, 0, 0); // WM_EXITSIZEMOVE
        if (dropped.X >= edge || Bounds != dropped)
            throw new Exception($"Window moved after drop: {dropped} -> {Bounds}");
        window.Move(new PointInt32(area.X, area.Y));
        await third.Shell.ExecuteScriptAsync($"deck.change('{third.deck}',{{type:'edit-column',id:'{copyId}',patch:{{refreshSeconds:120}}}})");
        await Until("remote interval", () => Task.FromResult((int?)remote.Config["display"]?["refreshSeconds"] == 120));
        await change($"{{type:'edit-column',id:'{key}',patch:{{refreshSeconds:60}}}}");
        await Until("local interval", () => Task.FromResult((int?)local.Config["display"]?["refreshSeconds"] == 60));
        limit["reset"] = DateTimeOffset.UtcNow.ToUnixTimeMilliseconds() + 60000;
        await third.Evaluate(remote, "page", new() { ["reading"] = limit });
        await CanTake(third, remote, 50);
        await CanTake(this, local, 50, 60);
        await CanTake(third, remote, 50);
        const string Intervals = "[...document.querySelectorAll('progress.reload-progress')].map(p=>p.max)";
        await Until("paced intervals in both windows", async () =>
            await Shell.ExecuteScriptAsync(Intervals + ".includes(90)") == "true" &&
            await third.Shell.ExecuteScriptAsync(Intervals + ".includes(180)") == "true");
        Log("paced-intervals", ("first", 90), ("second", 180));
        // The reopen trial below needs an unpaced 30-second clock.
        await Evaluate(local, "page", new() { ["reading"] = new JsonObject
        {
            ["operation"] = "HomeTimeline", ["status"] = 200, ["limit"] = 100, ["remaining"] = 100,
            ["reset"] = DateTimeOffset.UtcNow.ToUnixTimeMilliseconds() + 120000
        } });
        await change($"{{type:'edit-column',id:'{key}',patch:{{refreshSeconds:0}}}}");
        await change("{type:'preferences',patch:{warm:true}}");
        await PreloadedComposer((string)home["primary"]!);
        await third.PreloadedComposer(account);
        third.Park();
        await third.WaitPanelClosed("compose");
        await change("{type:'preferences',patch:{warm:false}}");
        await WaitPanelClosed("compose");
        HideAll();
        await Until("all parked", () => Task.FromResult(
            new[] { this, second, third, compose }.All(p => !p.window.IsVisible && p.parked)));
        await VerifyTray(second);
        RestoreGroup();
        await Until("restore open group", () => Task.FromResult(window.IsVisible && second.window.IsVisible && compose.window.IsVisible &&
            !third.window.IsVisible && third.parked && OpenIds().ToHashSet().SetEquals([first, second.deck])));
        if (compose.tiles.GetValueOrDefault("compose") != draft ||
            await draft.Browser.ExecuteScriptAsync("document.querySelector('#draft')?.value==='unsent'") != "true")
            throw new Exception("Parked composer lost its unsent text");
        second.Park();
        Log("restored-windows", ("draft", true));

        await Until("source tile visible", () => Task.FromResult(tiles.TryGetValue(key, out var source) &&
            source.Ready && source.Exposed && source.View.Controller!.IsVisible));
        var tile = tiles[key];
        var browser = tile.Browser;
        var controller = tile.View.Controller;
        var version = tile.Version;
        var origin = await browser.ExecuteScriptAsync("performance.timeOrigin");
        await browser.ExecuteScriptAsync("""
            const scroller=document.createElement('div')
            scroller.id='scroll-proof'
            scroller.style.cssText='height:80px;overflow:auto'
            scroller.innerHTML='<textarea style="height:900px"></textarea>'
            scroller.firstChild.value='still typing'
            document.body.prepend(scroller)
            scroller.scrollTop=173
            """);
        const string Preserved = """
            document.body.dataset.account==='alice' &&
            document.querySelector('#scroll-proof textarea')?.value==='still typing' &&
            document.querySelector('#scroll-proof')?.scrollTop===173
            """;
        async Task Retained(Program target)
        {
            await Until("attached to " + target.deck, () => Task.FromResult(target.tiles.ContainsKey(key) &&
                target.tiles[key].Ready && target.tiles[key].Exposed && target.tiles[key].View.Controller!.IsVisible));
            if (hosts.Count(p => p.tiles.ContainsKey(key)) != 1 || target.tiles[key].Browser != browser ||
                target.tiles[key].View.Controller != controller || target.tiles[key].Version != version ||
                await browser.ExecuteScriptAsync("performance.timeOrigin") != origin ||
                await browser.ExecuteScriptAsync(Preserved) != "true")
                throw new Exception("Tile reloaded or lost input, scroll or login in " + target.deck);
        }

        async Task Drag(Program from, int x, int y) => await from.Shell.ExecuteScriptAsync(
            $"deck.capabilities.tileDrag.dragTile('{from.deck}',{{tile:'{key}',x:{x},y:{y}}})");
        async Task Drop(Program from, int x, int y) => await from.Shell.ExecuteScriptAsync($$"""
            window.dropOK=null;
            deck.capabilities.tileDrag.dropTile('{{from.deck}}','{{key}}',{x:{{x}},y:{{y}},title:'Detached'})
                .then(ok=>window.dropOK=ok)
            """);
        bool Outline() => outline is { Handle: not 0 } && IsWindowVisible(outline.Handle);
        int x = (int)Math.Round((area.X + area.Width - 20) / Scale);
        int y = (int)Math.Round((area.Y + area.Height / 2) / Scale);
        await Retained(this);
        var foreground = GetForegroundWindow();
        await Until("header ready", async () => await Shell.ExecuteScriptAsync($"document.getElementById('web-{key}').closest('.column').querySelector('.col-title').getBoundingClientRect().width>0") == "true");
        await Shell.ExecuteScriptAsync($"document.getElementById('web-{key}').closest('.column').querySelector('.col-title').focus()");
        var title = await Shell.ExecuteScriptAsync($$"""
            (()=>{const r=document.getElementById('web-{{key}}').closest('.column').querySelector('.col-title').getBoundingClientRect()
                return {x:r.left+r.width/2,y:r.top+r.height/2,type:'mousePressed',buttons:1,button:'left',clickCount:1} })()
            """);
        await Shell.CallDevToolsProtocolMethodAsync("Input.dispatchMouseEvent", title);
        await Shell.ExecuteScriptAsync($$"""
            document.getElementById('web-{{key}}').closest('.column').querySelector('.col-title').dispatchEvent(
              new PointerEvent('pointermove',{pointerId:1,isPrimary:true,bubbles:true,buttons:1,
                screenX:{{x}},screenY:{{y}},clientX:innerWidth+80,clientY:150}))
            """);
        await Until("outside preview", () => Task.FromResult(Outline()));
        if (GetForegroundWindow() != foreground) throw new Exception("Preview stole focus");
        foreach (string type in new[] { "keyDown", "keyUp" })
            await Shell.CallDevToolsProtocolMethodAsync("Input.dispatchKeyEvent",
                $"{{\"type\":\"{type}\",\"key\":\"Escape\",\"code\":\"Escape\",\"windowsVirtualKeyCode\":27}}");
        await Until("Escape clears preview", () => Task.FromResult(!Outline()));
        await Shell.CallDevToolsProtocolMethodAsync("Input.dispatchMouseEvent",
            """{"type":"mouseReleased","button":"left","buttons":0,"x":30,"y":150}""");
        await Until("cancel outside preview", () => Task.FromResult(!Outline()));
        await Retained(this);
        if (DeckHosts.Count() != 3) throw new Exception("Cancel created a window");

        await Drag(this, x, y);
        await Until("preview before detach", () => Task.FromResult(Outline()));
        if (!ReadTestBounds(outline!.Handle, out var bounds)) throw new Exception("Missing preview bounds");
        await Drop(this, x, y);
        await Until("detach response", async () => await Shell.ExecuteScriptAsync("window.dropOK") == "true");
        await Until("detached window", () => Task.FromResult(!Outline() &&
            hosts.Any(p => p != this && !p.parked && p.tiles.ContainsKey(key))));
        var detached = hosts.Single(p => p != this && !p.parked && p.tiles.ContainsKey(key));
        var detachedId = detached.deck;
        await Retained(detached);
        var created = state["decks"]!.AsArray().Single(d => (string?)d!["id"] == detachedId)!;
        if ((string?)created["primary"] != account) throw new Exception("Detached deck did not use the tile account");
        if (!ReadTestBounds(detached.Handle, out var actual) || actual != bounds)
            throw new Exception($"Preview {bounds} differs from detached window {actual}");

        await Until("return destination", () => Task.FromResult(tiles.Values.Any(t => t.Exposed && t.Ready)));
        var remaining = tiles.Values.Single(t => t.Exposed && t.Ready);
        var clip = remaining.View.Clip;
        x = (int)Math.Round(clip.Left / Scale + 15);
        y = (int)Math.Round((clip.Top + clip.Bottom) / (2 * Scale));
        await Drag(detached, x, y);
        await Until("target insertion line", async () =>
            await Shell.ExecuteScriptAsync("!!document.querySelector('.column[class*=insert-]')") == "true");
        // Deny replacement of the isolated settings file for one drop.
        using (File.Open(AccountFile, FileMode.Open, FileAccess.Read, FileShare.Read))
        {
            await Drop(detached, x, y);
            await Until("failed persistence", async () => await detached.Shell.ExecuteScriptAsync("window.dropOK===false") == "true");
            await Retained(detached);
        }
        await Drag(detached, x, y);
        await Drop(detached, x, y);
        await Retained(this);
        await Until("empty deck removed", () => Task.FromResult((!hosts.Contains(detached) || detached.parked) &&
            !OpenIds().Contains(detachedId) && !DeckIds().Contains(detachedId)));
        Log("round-trip", ("reloads", 0), ("scroll", 173), ("scale", Scale));

        if (compose.fixturePosts.Count > 0 || hosts.Any(h => h.fixturePosts.Count > 0))
            throw new Exception("Unexpected request from local page");
        await Shell.ExecuteScriptAsync($"deck.capabilities.openDeck('{second.deck}')");
        await Until("reopen second", () => Task.FromResult(!second.parked));
        await browser.ExecuteScriptAsync("""
            const draft = document.body.appendChild(document.createElement('div'))
            draft.dataset.testid = 'tweetTextarea_0'
            draft.contentEditable = 'true'
            draft.innerText = 'unsent reply'
            """);
        await Until("unsent reply detected", () => Task.FromResult(tile.Editing));
        Park();
        await Task.Delay(300);
        await OpenDeck(first);
        await Retained(this);
        if (await browser.ExecuteScriptAsync("draft.innerText === 'unsent reply'") != "true")
            throw new Exception("Closed column lost its unsent reply");
        await browser.ExecuteScriptAsync("draft.remove()");
        await Until("reply cleared", () => Task.FromResult(!tile.Editing));

        async Task Reopen(int seconds, int delay, bool reload)
        {
            await change($"{{type:'edit-column',id:'{key}',patch:{{refreshSeconds:{seconds}}}}}");
            await Until("refresh interval", () => Task.FromResult(tile.Ready &&
                (int?)tile.Config["display"]?["refreshSeconds"] == seconds));
            Park();
            await Task.Delay(delay);
            if (reload) await Until("closed column released", () => Task.FromResult(!tiles.ContainsKey(key)));
            await OpenDeck(first);
            if (reload)
            {
                await Until("fresh document for Alice", async () => tiles.TryGetValue(key, out var fresh) &&
                    fresh.Ready && fresh.Exposed && fresh.View.Controller!.IsVisible &&
                    await fresh.Browser.ExecuteScriptAsync("document.body?.dataset.account==='alice' && !document.getElementById('scroll-proof')") == "true");
                tile = tiles[key];
            }
            else
            {
                await Until("twenty seconds remaining", async () => await Shell.ExecuteScriptAsync(
                    "[...document.querySelectorAll('progress.reload-progress')].some(p=>p.max===30 && p.value>=18 && p.value<=21)") == "true");
                await Retained(this);
            }
        }
        await Reopen(30, 10000, false);
        await Reopen(5, 5500, true);
        await Reopen(0, 300, true);
        Log("column-reopen", ("preservedSeconds", 10), ("freshLoads", 2));
        await change("{type:'preferences',patch:{rateReservePercent:100}}");
        await change($"{{type:'edit-column',id:'{key}',patch:{{refreshSeconds:5}}}}");
        var navigation = tile.Navigation;
        await Shell.ExecuteScriptAsync($"deck.command('{key}','reload')");
        await Until("manual reload with full reserve", () => Task.FromResult(tile.Ready && tile.Navigation != navigation));
        await change("{type:'preferences',patch:{rateReservePercent:50}}");
        await change($"{{type:'edit-column',id:'{key}',patch:{{refreshSeconds:0}}}}");
        Log("shared-limit", ("manualReload", true));
        await second.Shell.ExecuteScriptAsync($$"""
            deck.change('{{second.deck}}',{type:'window',patch:{alwaysOnTop:true,pinSidebar:true,narrowSidebar:true} })
            """);
        await Until("per-deck presenter", () => Task.FromResult(second.presenter.IsAlwaysOnTop && !presenter.IsAlwaysOnTop));
        var removed = third.deck;
        var stale = TrayItems().OfType<Tray.Item>().Single(item => item.Title == "Third");
        await second.Shell.ExecuteScriptAsync($"deck.change('{second.deck}',{{type:'remove-deck',id:'{removed}'}})");
        await Until("removed hidden deck", () => Task.FromResult(DeckIds().Length == 2));
        stale.Click();
        if (TrayItems().Any(item => item?.Title == "Third")) throw new Exception("Deleted deck in tray");
        await Shell.ExecuteScriptAsync($"deck.capabilities.openDeck('{removed}')");
        await Shell.ExecuteScriptAsync($"window.stale=null;deck.change('{first}',{{type:'rename-deck',id:'{removed}',title:'stale'}}).then(()=>window.stale=true)");
        await Until("late rename", async () => await Shell.ExecuteScriptAsync("window.stale") == "true");
        if (DeckIds().Length != 2 || hosts.Any(h => h.deck == removed && !h.parked) ||
            state["decks"]!.AsArray().Any(d => (string?)d!["title"] == "stale"))
            throw new Exception("Deleted deck edited");
        second.window.MoveAndResize(new RectInt32(65, 45, 700, 490));
        second.Remember();
        second.presenter.Maximize();
        await Until("maximize second", () => Task.FromResult(second.presenter.State == OverlappedPresenterState.Maximized));
        Log("windows");
        await Shell.ExecuteScriptAsync("""
            document.querySelector('.drawer-tools button[aria-label="TimelineDeck Air を終了"], .drawer-tools button[aria-label="Quit TimelineDeck Air"]').click()
            """);
        await Until("sidebar quit", () => Task.FromResult(closed));
    }

    async Task VerifyRestoredWindows(Func<string, Task> change)
    {
        var second = hosts.Single(p => p != this);
        var d = state["decks"]!.AsArray().Single(d => (string?)d!["id"] == second.deck)!;
        if (OpenIds().Length != 2 || (string?)d["title"] != "Second" || !second.presenter.IsAlwaysOnTop ||
            presenter.IsAlwaysOnTop || (bool?)d["pinSidebar"] != true || (bool?)d["narrowSidebar"] != true ||
            second.presenter.State != OverlappedPresenterState.Maximized)
            throw new Exception("Wrong restored windows or deck settings");
        second.presenter.Restore();
        if (second.Bounds != new System.Drawing.Rectangle(65, 45, 700, 490))
            throw new Exception("Restored normal bounds: " + second.Bounds);
        var first = deck;
        var hidden = Guid.NewGuid().ToString();
        await change($"{{type:'create-deck',id:'{hidden}',title:'Hidden'}}");
        await change($"{{type:'rename-deck',id:'{hidden}',title:'Renamed'}}");
        await change($"{{type:'move-deck',id:'{hidden}',to:0}}");
        if (DeckIds()[0] != hidden || OpenIds().Contains(hidden) || deck != first ||
            (string?)state["decks"]![0]!["title"] != "Renamed") throw new Exception("Hidden deck became active");
        var origin = Bounds.Location;
        positions!.Set(hidden, new System.Drawing.Rectangle(150, 120, 180, 440), false);
        await Shell.ExecuteScriptAsync($"deck.navigate('{hidden}')");
        await Until("switch deck", () => Task.FromResult(deck == hidden));
        if (Bounds.Location != origin || Width < 270) throw new Exception("Deck switch moved or shrank the window");
        await Shell.ExecuteScriptAsync("deck.panel({mode:'settings',page:2})");
        var settings = await WaitPanel("settings");
        await Until("settings from narrow deck", async () =>
            await settings.Shell.ExecuteScriptAsync("(() => {const r=document.querySelector('.modal-head')?.getBoundingClientRect();return !!r && r.left>=0 && r.right<=innerWidth})()") == "true");
        await settings.Shell.ExecuteScriptAsync("document.querySelector('.modal-head button:last-child').click()");
        await WaitPanelClosed("settings");
        await change($"{{type:'remove-deck',id:'{second.deck}'}}");
        await Until("close deleted deck", () => Task.FromResult(hosts.Count == 1));
        await change($"{{type:'remove-deck',id:'{hidden}'}}");
        if (deck != first) throw new Exception("Missing fallback deck");
        await Shell.ExecuteScriptAsync($"window.deleted=null;deck.change('{first}',{{type:'remove-deck',id:'{first}'}}).then(ok=>window.deleted=ok)");
        await Until("protect final deck", async () => await Shell.ExecuteScriptAsync("window.deleted===false") == "true");
        if (DeckIds().Single() != first) throw new Exception("Last deck removed");
        var remaining = Guid.NewGuid().ToString();
        await change($"{{type:'create-deck',id:'{remaining}',title:'Remaining'}}");
        HideAll();
        OpenFromTray();
        settings = await WaitPanel("settings");
        await settings.Shell.ExecuteScriptAsync($"deck.change('{first}',{{type:'remove-deck',id:'{first}'}})");
        await Until("removed last hidden deck", () => Task.FromResult(DeckIds().SequenceEqual([remaining])));
        settings.ClosePanel();
        await WaitPanelClosed("settings");
        RestoreGroup();
        await Until("restore surviving deck", () => Task.FromResult(OpenIds().SequenceEqual([remaining])));
        var restored = DeckHosts.Single(h => h.deck == remaining);
        await Until("restored deck ready", async () => restored.Shell != null && restored.window.IsVisible &&
            await restored.Shell.ExecuteScriptAsync("!!document.querySelector('.app')") == "true");
        Log("windows-restored", ("count", 2), ("maximized", true), ("areas", WorkAreas().Length));
        await restored.Shell.CallDevToolsProtocolMethodAsync("Input.dispatchKeyEvent",
            """{"type":"keyDown","modifiers":2,"key":"q","code":"KeyQ","windowsVirtualKeyCode":81}""");
        await Until("Ctrl+Q quits instead of hiding", () => Task.FromResult(closed));
    }

    async Task VerifyTray(Program second)
    {
        var menu = TrayItems().OfType<Tray.Item>().ToArray();
        menu.Single(item => item.Title == "設定").Click();
        var settings = await WaitPanel("settings");
        if (!settings.window.IsVisible || OpenIds().Length != 0 ||
            await settings.Shell.ExecuteScriptAsync("!!document.querySelector('.settings-body')") != "true")
            throw new Exception("Tray settings should open without restoring decks");
        await settings.Shell.ExecuteScriptAsync($$"""
            deck.change('{{settings.deck}}',{type:'preferences',patch:{language:'en'} })
            """);
        await Until("English tray menu", () => Task.FromResult(TrayItems().Any(item => item?.Title == "Settings")));
        TrayItems().OfType<Tray.Item>().Single(item => item.Title == "Settings").Click();
        if (await WaitPanel("settings") != settings) throw new Exception("Tray duplicated settings");
        await settings.Shell.ExecuteScriptAsync("document.querySelector('.modal-head button:last-child').click()");
        await WaitPanelClosed("settings");
        menu.Single(item => item.Title == "Second").Click();
        await Until("restore one deck from tray", () => Task.FromResult(
            second.window.IsVisible && OpenIds().SequenceEqual([second.deck])));
        Log("tray", ("settings", true), ("individualDeck", true));
    }
}
