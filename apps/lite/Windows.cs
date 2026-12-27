using Microsoft.UI.Windowing;
using Microsoft.Web.WebView2.Core;
using System.Drawing;
using System.Runtime.InteropServices;
using System.Text.Json.Nodes;
using Windows.Graphics;

namespace TimelineDeck.Lite;

sealed partial class Program
{
    bool captionMaximized;
    bool initialBoundsRestored;
    Placement? beforeFullscreen;
    bool Fullscreen => beforeFullscreen != null;
    bool Maximized => !Fullscreen && presenter.State == OverlappedPresenterState.Maximized;

    double watchedCaptionHeight;
    async Task WatchCaptionExit(double height)
    {
        bool watching = watchedCaptionHeight > 0;
        watchedCaptionHeight = height;
        if (watching) return;
        while (!closed && !restarting && !hidden && !Maximized && !Fullscreen && (bool?)state["prefs"]?["pinToolbar"] != true &&
            GetCursorPos(out var point) && TileWindow.ContainsPoint(Handle, point) && ScreenToClient(Handle, ref point) &&
            point.X >= 0 && point.X < window.ClientSize.Width && point.Y >= 0 && point.Y < watchedCaptionHeight * Scale)
            await Task.Delay(50);
        watchedCaptionHeight = 0;
        if (!closed && !restarting) Emit("signal", new Signal("", "caption", "leave"));
    }

    [DllImport("user32.dll")] static extern bool ReleaseCapture();
    [DllImport("user32.dll")] static extern short GetAsyncKeyState(int key);
    [DllImport("user32.dll")] static extern int GetSystemMetrics(int index);
    [DllImport("user32.dll")] static extern short GetKeyState(int key);
    [DllImport("user32.dll")] static extern bool ShowWindow(nint hwnd, int command);

    bool Pressed(string action, CoreWebView2AcceleratorKeyPressedEventArgs e)
    {
        const int shift = 16, control = 17, alt = 18, leftWin = 91, rightWin = 92;
        return GetKeyState(alt) >= 0 && GetKeyState(leftWin) >= 0 && GetKeyState(rightWin) >= 0 &&
            Shortcuts.Uses(state["prefs"], action, Shortcuts.Combo(e.VirtualKey, GetKeyState(control) < 0, GetKeyState(shift) < 0));
    }

    void TileQuitKey(CoreWebView2AcceleratorKeyPressedEventArgs e)
    {
        if (!Pressed("quit", e)) return;
        e.Handled = true;
        if (e.KeyEventKind == CoreWebView2KeyEventKind.KeyDown && e.PhysicalKeyStatus.WasKeyDown == 0)
            Caption("quit");
    }

    void FullscreenKey(CoreWebView2AcceleratorKeyPressedEventArgs e)
    {
        if (panel != null || !Pressed("fullscreen", e)) return;
        e.Handled = true;
        if (e.KeyEventKind == CoreWebView2KeyEventKind.KeyDown && e.PhysicalKeyStatus.WasKeyDown == 0)
            Microsoft.UI.Dispatching.DispatcherQueue.GetForCurrentThread().TryEnqueue(() => Caption("fullscreen"));
    }

    void ToggleFullscreen()
    {
        if (beforeFullscreen is { } prior)
        {
            window.SetPresenter(presenter);
            beforeFullscreen = null;
            if (prior.Maximized && !Maximized) presenter.Maximize();
            else if (!prior.Maximized && Bounds != prior.Bounds) window.MoveAndResize(Physical(prior.Bounds));
            Present();
        }
        else
        {
            Remember();
            beforeFullscreen = new(Bounds, Maximized);
            window.SetPresenter(AppWindowPresenterKind.FullScreen);
        }
        Emit("signal", new Signal("", "fullscreen", Fullscreen ? "1" : "0"));
    }

    void Caption(string? action)
    {
        if (closed || restarting) return;
        switch (action)
        {
            case "fullscreen" when panel == null && !parked: ToggleFullscreen(); break;
            case "minimize" when Fullscreen: ShowWindow(Handle, 6); break; // SW_MINIMIZE
            case "minimize": presenter.Minimize(); break;
            case "maximize" when !Fullscreen:
                if (Maximized) presenter.Restore();
                else presenter.Maximize();
                break;
            case "close-window": PostMessageW(Handle, 0x0010, 0, 0); break; // WM_CLOSE
            case "quit":
                Microsoft.UI.Dispatching.DispatcherQueue.GetForCurrentThread().TryEnqueue(() => WindowAction(Root.Quit));
                break;
            case "drag-window" when !Fullscreen && GetCursorPos(out var point):
                // Let Windows handle snapping, moving from maximized and multi-monitor coordinates.
                const int swapButton = 23, leftButton = 1, rightButton = 2;
                if (GetAsyncKeyState(GetSystemMetrics(swapButton) == 0 ? leftButton : rightButton) >= 0) return;
                ReleaseCapture();
                PostMessageW(Handle, 0x00A1, 2, (point.Y << 16) | (point.X & 0xffff));
                break;
        }
    }

    // All deck controllers live on one dispatcher and share a settings writer.
    static readonly List<Program> hosts = [];
    static IEnumerable<Program> DeckHosts => hosts.Where(h => h.panel == null);
    static Program Root => hosts[0];
    Positions? positions;
    Tray? tray;
    bool parked;
    string[] group = [];
    string[]? restoring;

    void SelectInitialWindow()
    {
        if (fixtures || StorageTest || StartTest || startup?["decks"] is not JsonArray decks) return;
        var ids = decks.OfType<JsonObject>().Select(d => d["id"]?.ToString()).OfType<string>().ToArray();
        var active = startup["active"]?.ToString();
        if (active == null || !ids.Contains(active)) return;
        positions = new(folder);
        restoring = positions.Restore(ids, active);
        startup["active"] = restoring[0];
    }
    string[] DeckIds() => state["decks"]!.AsArray().Select(d => (string)d!["id"]!).ToArray();
    string[] OpenIds() => DeckHosts.Where(h => !h.parked).Select(h => h.deck).Distinct().ToArray();
    Rectangle Bounds => new(window.Position.X, window.Position.Y, window.Size.Width, window.Size.Height);
    static RectInt32 Physical(Rectangle r) => new(r.X, r.Y, r.Width, r.Height);
    static Rectangle[] WorkAreas()
    {
        var areas = DisplayArea.FindAll();
        var result = new Rectangle[areas.Count];
        for (int i = 0; i < result.Length; i++)
        {
            var a = areas[i];
            var r = a.WorkArea;
            result[i] = new Rectangle(a.OuterBounds.X + r.X, a.OuterBounds.Y + r.Y, r.Width, r.Height);
        }
        return result;
    }

    void Remember()
    {
        if (parked || closed || Fullscreen || deck == "" || Root.positions == null) return;
        if (presenter.State == OverlappedPresenterState.Restored)
            Root.positions.Set(deck, Bounds, false);
        else if (presenter.State == OverlappedPresenterState.Maximized && Root.positions.Get(deck) is { } prior)
            Root.positions.Set(deck, prior.Bounds, true);
    }

    void SaveWindows()
    {
        if (Root.positions == null || Root.restoring != null || state == null) return;
        foreach (var h in DeckHosts) h.Remember();
        Root.positions.Save(OpenIds(), DeckIds());
    }

    int pendingSave;
    async void ScheduleSave()
    {
        if (panel != null || Root.positions == null || parked || Root.restoring != null) return;
        int version = ++pendingSave;
        await Task.Delay(350);
        if (!closed && !restarting && version == pendingSave && !parked) SaveWindows();
    }

    void FitWindow()
    {
        if (Root.positions == null || Root.restoring != null || parked || Fullscreen || presenter.State != OverlappedPresenterState.Restored) return;
        // Snapped frames may extend beyond the work area by the invisible resize border.
        var outer = Bounds;
        var visible = DwmGetWindowAttribute(Handle, 9, out ScreenRect frame, 16) == 0
            ? Rectangle.FromLTRB(frame.Left, frame.Top, frame.Right, frame.Bottom) : outer;
        var fitted = Positions.Fit(visible, WorkAreas());
        if (fitted != visible)
            window.MoveAndResize(Physical(new Rectangle(outer.X + fitted.X - visible.X,
                outer.Y + fitted.Y - visible.Y, outer.Width + fitted.Width - visible.Width,
                outer.Height + fitted.Height - visible.Height)));
        SaveWindows();
    }

    void WatchWindows()
    {
        if (panel != null)
        {
            window.Closing += (_, e) =>
            {
                e.Cancel = true;
                Microsoft.UI.Dispatching.DispatcherQueue.GetForCurrentThread().TryEnqueue(ClosePanel);
            };
            return;
        }
        if (fixtures || StorageTest || StartTest) return;
        window.Closing += (_, e) =>
        {
            if (restarting || Root.positions == null || Root.restoring != null || state == null) return;
            e.Cancel = true;
            WindowAction(CloseDeck);
        };
    }

    void ParkMinimizedDeck()
    {
        if (closed || !IsIconic(Handle)) return;
        WindowAction(() =>
        {
            if (!closed && Root.tray?.Available == true && IsIconic(Handle)) CloseDeck();
        });
    }

    void CloseDeck()
    {
        if (closed || parked) return;
        if (OpenIds().Length > 1)
        {
            Root.group = [deck];
            Park();
        }
        else if (Root.tray?.Available == true) HideAll();
        else Root.Quit();
    }

    static async void WindowAction(Action action)
    {
        await changes.WaitAsync();
        try { if (!Root.closed && !restarting) action(); }
        finally { changes.Release(); }
    }

    void Quit()
    {
        SaveWindows();
        Root.window.Destroy();
    }

    void Present()
    {
        var d = state["decks"]!.AsArray().FirstOrDefault(d => (string?)d!["id"] == deck);
        if (d == null || ((fixtures || StartTest) && panel == null)) return;
        var top = (bool?)d["alwaysOnTop"] == true;
        if (panel != null && PanelMode is not ("compose" or "search"))
            top = DeckHosts.Any(h => !h.parked && (GetWindowLongW(h.Handle, -20) & 8) != 0); // WS_EX_TOPMOST
        if (!Fullscreen && presenter.IsAlwaysOnTop != top) presenter.IsAlwaysOnTop = top;
        if (panel != null) return;
        var deckTitle = (string?)d["title"];
        if (string.IsNullOrEmpty(deckTitle)) deckTitle = English ? "Main deck" : "メインデッキ";
        var title = deckTitle + " – TimelineDeck Air";
        if (window.Title != title) window.Title = title;
    }

    void RestoreBounds(bool keepOrigin = false, int minimum = 1)
    {
        var saved = Root.positions?.Get(deck);
        var r = saved?.Bounds ?? Bounds;
        if (keepOrigin) r.Location = Bounds.Location;
        window.MoveAndResize(Physical(Positions.Fit(r, WorkAreas(), minimum)));
        if (!keepOrigin && saved?.Maximized == true) presenter.Maximize();
    }

    IEnumerable<Tray.Item?> TrayItems()
    {
        bool en = English;
        yield return new(en ? "Show hidden decks" : "隠したデッキを表示", () => WindowAction(RestoreGroup));
        yield return new(en ? "Hide all decks" : "すべてのデッキを隠す", () => WindowAction(HideAll));
        yield return null;
        foreach (var d in state["decks"]!.AsArray())
        {
            string id = (string)d!["id"]!;
            string? title = (string?)d["title"];
            if (string.IsNullOrEmpty(title)) title = en ? "Main deck" : "メインデッキ";
            yield return new(title, () => OpenFromTray(id));
        }
        yield return null;
        yield return new(en ? "Settings" : "設定", () => OpenFromTray());
        yield return new(en ? "Quit TimelineDeck Air" : "TimelineDeck Air を終了", () => WindowAction(Quit));
    }

    async void OpenFromTray(string? id = null)
    {
        await changes.WaitAsync();
        try
        {
            if (closed || restarting) return;
            if (id != null)
            {
                if (DeckIds().Contains(id)) await OpenDeck(id);
                return;
            }
            if (PanelWindow("settings") is { } settings) settings.BringForward();
            else
            {
                var owner = DeckHosts.FirstOrDefault(h => !h.parked) ??
                    DeckHosts.FirstOrDefault(h => group.Contains(h.deck)) ?? this;
                await owner.OpenPanel(new() { ["mode"] = "settings" });
            }
        }
        catch (Exception ex) { if (!closed) Fail(ex); }
        finally { changes.Release(); }
    }

    async Task RestoreWindows()
    {
        if (fixtures || StorageTest || StartTest) return;
        positions ??= new(folder);
        var ids = restoring != null && restoring.All(DeckIds().Contains) ? restoring : positions.Restore(DeckIds(), deck);
        restoring = null;
        if (deck != ids[0]) state["active"] = deck = ids[0];
        if (!initialBoundsRestored && !Maximized && presenter.State == OverlappedPresenterState.Restored) RestoreBounds();
        if (!AccountTest || args.Contains("--windows"))
            tray = new(Handle, () => WindowAction(RestoreGroup), TrayItems);
        Publish();
        foreach (var id in ids.Skip(1)) await OpenDeck(id);
        SaveWindows();
        ParkMinimizedDeck();
    }

    CancellationTokenSource? columnExpiry;
    int parkVersion;

    void CancelColumnExpiry()
    {
        columnExpiry?.Cancel();
        columnExpiry?.Dispose();
        columnExpiry = null;
    }

    async Task ParkColumn(string key, Tile t, int seconds, CancellationToken expiry)
    {
        try
        {
            var deadline = (double?)await Evaluate(t, "park", new() { ["seconds"] = seconds });
            if (!expiry.CanBeCanceled || deadline == null) return;
            double left;
            while ((left = deadline.Value - DateTimeOffset.UtcNow.ToUnixTimeMilliseconds()) > 0)
                await Task.Delay((int)Math.Min(int.MaxValue, Math.Ceiling(left)), expiry);
            if (!expiry.IsCancellationRequested && !closed && !restarting && parked &&
                tiles.GetValueOrDefault(key) == t && !t.Editing)
                CloseTile(key);
        }
        catch (OperationCanceledException) when (expiry.IsCancellationRequested) { }
        catch (Exception ex) { if (!closed && !restarting && !expiry.IsCancellationRequested) Fail(ex); }
    }

    void HideDeck(bool closingDeck = false)
    {
        parkVersion++;
        if (closingDeck) columnExpiry = new();
        parked = true;
        window.Hide();
        SetVisible(false);
        foreach (var (key, t) in tiles)
            if ((string?)t.Config["mode"] == "column" && (int?)t.Config["display"]?["refreshSeconds"] is int seconds &&
                (closingDeck || seconds > 0))
                _ = ParkColumn(key, t, seconds, columnExpiry?.Token ?? default);
    }

    void Park()
    {
        Remember();
        ReleaseChildren();
        HideDeck(closingDeck: true);
        Publish();
        SaveWindows();
    }

    void HideAll()
    {
        var ids = OpenIds();
        if (ids.Length == 0) return;
        SaveWindows();
        Root.group = ids;
        foreach (var h in hosts.Where(h => h.warmComposer).ToArray()) h.window.Destroy();
        foreach (var h in hosts.Where(h => !h.parked)) h.HideDeck();
    }

    async Task RestoreTimer(string key, Tile t, bool reopen)
    {
        var cycle = parkVersion;
        try
        {
            var timer = await Evaluate(t, reopen ? "reopen" : "resume", new()
            {
                ["seconds"] = t.Config["display"]?["refreshSeconds"]?.DeepClone()
            });
            if (closed || restarting || parked || cycle != parkVersion || tiles.GetValueOrDefault(key) != t) return;
            if (timer != null)
                Emit("signal", new Signal(key, "timer", timer.ToJsonString(), t.Profile));
            else if (reopen && t.Ready && !t.Editing)
            {
                t.Unread = 0;
                t.Browser.Navigate(t.Url);
            }
        }
        catch (Exception ex) { if (!closed && !restarting) Fail(ex); }
    }

    void BringForward()
    {
        bool restoringDeck = parked;
        bool reopenColumns = columnExpiry != null;
        CancelColumnExpiry();
        parked = false;
        if (IsIconic(Handle)) ShowWindow(Handle, 9); // SW_RESTORE
        window.Show();
        SetVisible(true);
        if (restoringDeck)
            foreach (var (key, t) in tiles)
                if ((string?)t.Config["mode"] == "column" && (reopenColumns || AutoEnabled(t)))
                    _ = RestoreTimer(key, t, reopenColumns);
    }

    void RestoreGroup()
    {
        var ids = Root.group;
        Root.group = [];
        foreach (var h in hosts)
            if (!h.warmComposer && (!h.parked || ids.Contains(h.deck) || h.panel != null)) h.BringForward();
        if (OpenIds().Length == 0)
        {
            OpenFromTray(DeckIds()[0]);
            return;
        }
        Publish();
    }

    async Task NavigateDeck(string target)
    {
        if (panel != null)
        {
            if (DeckHosts.FirstOrDefault(h => h.deck == deck && !h.parked) is { } owner)
                await owner.NavigateDeck(target);
            else await OpenDeck(target);
            return;
        }
        if (DeckHosts.FirstOrDefault(h => h.deck == target) is { } existing)
            existing.BringForward();
        else
        {
            Remember();
            var next = state.DeepClone();
            next["active"] = target;
            var width = await Shell.ExecuteScriptAsync($"liteMinimum({next.ToJsonString()})");
            if (parked || closed || !int.TryParse(width, out var minimum)) return;
            if (Fullscreen) ToggleFullscreen();
            ReleaseChildren();
            state["active"] = deck = target;
            RestoreBounds(true, (int)Math.Ceiling(minimum * Scale) + window.Size.Width - window.ClientSize.Width);
        }
        Publish();
        SaveWindows();
    }

    Program NewHost(string id, JsonObject? child = null)
    {
        var h = new Program(args, perf, fixtures, folder, hardware)
        {
            storage = new Storage(AccountFile), env = env, sessions = sessions, scope = scope, paths = paths, browsers = browsers,
            deck = id, state = state.DeepClone().AsObject(), revision = revision, pages = pages, panel = child,
            presenter = OverlappedPresenter.Create()
        };
        h.state["active"] = id;
        h.window = AppWindow.Create(h.presenter);
        h.ShowWindow();
        return h;
    }

    async Task LoadHost()
    {
        ui = await env.CreateCoreWebView2ControllerAsync(TileWindow.Parent(Handle));
        if (closed) { ui.Close(); return; }
        await SetupShell();
        await Load((state, pages));
    }

    async Task<Program> OpenDeck(string id, Rectangle? bounds = null, Tile? moved = null)
    {
        var h = DeckHosts.FirstOrDefault(h => h.deck == id);
        if (h == null)
        {
            h = NewHost(id);
            if (bounds.HasValue) h.window.MoveAndResize(Physical(bounds.Value));
            else h.RestoreBounds();
            if (moved != null) Adopt(h, moved);
            await h.LoadHost();
        }
        h.BringForward();
        Publish();
        SaveWindows();
        return h;
    }

    void Publish(Program? destination = null)
    {
        var ids = DeckIds();
        int next = hosts.Max(h => h.revision) + 1;
        // Reuse a parked window (and its draft) when it becomes the fallback deck.
        if (!DeckHosts.Any(h => !h.parked && ids.Contains(h.deck)) && DeckHosts.Any(h => !h.parked))
            DeckHosts.FirstOrDefault(h => h.deck == ids[0])?.BringForward();
        foreach (var h in hosts.ToArray())
        {
            if (h != this) h.state = state.DeepClone().AsObject();
            if (h.panel != null && !ids.Contains(h.deck))
            {
                if (h.ScopedPanel) { h.window.Destroy(); continue; }
                h.deck = ids[0];
            }
            else if (h.deck != "" && !ids.Contains(h.deck))
            {
                foreach (var key in h.tiles.Keys.ToArray()) h.CloseTile(key);
                h.ClearTiles();
                if (h.parked || DeckHosts.Any(w => w != h && !w.parked && ids.Contains(w.deck)))
                {
                    h.parked = true;
                    h.window.Hide();
                    h.deck = "";
                    if (h != Root)
                        Microsoft.UI.Dispatching.DispatcherQueue.GetForCurrentThread().TryEnqueue(() =>
                        {
                            if (!h.closed) h.window.Destroy();
                        });
                }
                else h.deck = ids[0];
            }
            h.state["active"] = h.deck == "" ? ids[0] : h.deck;
            h.revision = next;
        }
        if (destination != null && parked) destination.Emit("snapshot", destination.Snapshot());
        foreach (var h in hosts.Where(h => h != destination && h.deck != "" && h.Shell != null))
        {
            if (destination == null) h.Present();
            h.Emit("snapshot", h.Snapshot());
        }
        foreach (var h in DeckHosts.ToArray()) h.PreloadComposer();
    }
}
