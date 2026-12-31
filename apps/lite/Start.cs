using System.Runtime.InteropServices;
using System.Text.Json.Nodes;

namespace TimelineDeck.Lite;

sealed partial class Program
{
    // The host window has no text field, so its thread never needs an input method.
    // WebView2 owns text input in its own process.
    [DllImport("imm32.dll")] static extern bool ImmDisableIME(uint thread);

    const int StartWidth = 1280, StartHeight = 680;
    StartView? startView;

    void ShowStart()
    {
        if (fixtures || args.Contains("--no-start-view") || AccountTest || (StorageTest && !StartTest)) return;
        var prefs = startup?["prefs"] as JsonObject;
        bool demo = startup?["profiles"] is not JsonArray { Count: > 0 };
        bool english = UseEnglish((string?)prefs?["language"]);
        var theme = (string?)prefs?["theme"];
        bool light = theme == "light" || theme == "system" && !SystemDark;
        bool pinned = startup == null || prefs?["pinToolbar"]?.ToString() == "true";
        // The hint box fits only the default key. React draws a changed one.
        bool searchHint = prefs?["shortcuts"]?["search"] == null;
        StartToolbar Toolbar() => new(window.ClientSize.Width, TileWindow.GetDpiForWindow(Handle),
            english, light, demo, pinned, Maximized, searchHint);
        window.Changed += (_, change) =>
        {
            if (startView != null && !closed && (change.DidSizeChange || change.DidPresenterChange) &&
                window.ClientSize.Width > 0) startView.Resize(window.ClientSize.Width, window.ClientSize.Height, Toolbar());
        };
        startView = new StartView(Handle, window.ClientSize.Width, window.ClientSize.Height, Toolbar(), Caption, () =>
        {
            Mark("startPaint");
            // Runs once the message loop is free again, which is when a click would be handled.
            Microsoft.UI.Dispatching.DispatcherQueue.GetForCurrentThread().TryEnqueue(() =>
            {
                Mark("startInput");
                startInput = Now;
            });
            if (!StartTest) return;
            var click = Environment.GetEnvironmentVariable("LITE_START_CLICK");
            if (click == "caption") captionTest = VerifyNativeCaption();
            if (click is "focus" or "compose" or "submit" or "pin") startView!.Click(click);
            if (click == "search")
                startView!.Click("advanced");
        });
    }

    // A blank account controller can start alongside the shell. Navigation
    // requires the validated column, and the guest needs React's actual bounds.
    sealed class FirstColumn(string id, Tile tile)
    {
        public readonly string Id = id;
        public readonly Tile Tile = tile;
        public readonly TaskCompletionSource<bool> Validated = new();
        public readonly TaskCompletionSource Placed = new();
        public bool DocumentStarted;
        readonly TaskCompletionSource ready = new(TaskCreationOptions.RunContinuationsAsynchronously);
        Task? turn, prepare;
        public void Continue() => ready.TrySetResult();

        // Share one deadline so a stalled first page cannot block other tiles.
        public Task Turn => turn ??= Task.WhenAny(AllowFirstPaint(), Task.Delay(250));

        // Let slow profile initialization overlap blank controllers, not their navigations.
        public Task Prepare => DocumentStarted ? Turn : (prepare ??= PrepareAfterGrace());

        async Task PrepareAfterGrace()
        {
            await Task.WhenAny(Turn, Task.Delay(48));
            if (DocumentStarted || ready.Task.IsCompleted) await Turn;
        }

        // The handshake precedes painting. Leave about one refresh interval
        // before controller creation occupies the UI thread, then start the rest together.
        async Task AllowFirstPaint()
        {
            await ready.Task;
            await Task.Delay(16);
        }
    }
    FirstColumn? firstColumn;

    void WarmFirstColumn()
    {
        if ((bool?)startup?["prefs"]?["sharedSpa"] == true) return;
        if (startView == null || cleanup.Count > 0 ||
            startup?["decks"] is not JsonArray decks ||
            startup["profiles"] is not JsonArray profiles) return;
        var active = decks.OfType<JsonObject>().FirstOrDefault(d => d["id"]?.ToString() == startup["active"]?.ToString());
        if (active?["columns"] is not JsonArray columns || columns.FirstOrDefault() is not JsonObject col ||
            col["kind"]?.ToString() == "web" || col["id"]?.ToString() is not string id ||
            col["profile"]?.ToString() is not string profile || !Guid.TryParseExact(profile, "D", out _) || retired.Contains(profile) ||
            !profiles.OfType<JsonObject>().Any(p => p["id"]?.ToString() == profile) ||
            col["url"]?.ToString() is not string url || !IsGuestUrl(url)) return;
        guestSource = File.ReadAllTextAsync(Path.Combine(Assets, "guest.js"));
        firstColumn = new(id, new Tile(Handle, url, profile));
        Attach(id, firstColumn.Tile, firstColumn);
    }

    void ValidateFirstColumn()
    {
        if (firstColumn is not { } first) return;
        var active = state["decks"]!.AsArray().First(d => (string)d!["id"]! == deck);
        if (active!["columns"]!.AsArray().FirstOrDefault() is not JsonObject c ||
            c["kind"]?.ToString() == "web" || first.Id != (string)c["id"]! ||
            first.Tile.Profile != (string)c["profile"]! || first.Tile.Url != (string)c["url"]! ||
            !Registered(first.Tile.Profile))
        {
            ReleaseFirstColumn();
            return;
        }
        first.Validated.TrySetResult(true);
    }

    void ReleaseFirstColumn()
    {
        if (firstColumn is not { } first) return;
        firstColumn = null;
        if (tiles.GetValueOrDefault(first.Id) != first.Tile)
        {
            first.Tile.View.Close();
            first.Validated.TrySetResult(false);
            first.Continue();
        }
        first.Placed.TrySetResult();
    }

    async Task HandOver()
    {
        if (startView == null) return;
        var painted = new TaskCompletionSource();
        shellPainted = () => painted.TrySetResult();
        await Shell.ExecuteScriptAsync("liteStart.painted()");
        // A stalled frame must not leave the copy above the working controls.
        await Task.WhenAny(painted.Task, Task.Delay(3000));
        for (int i = 0; i < 100 && startView.Pressing; i++) await Task.Delay(15);
        if (closed) return;
        if (captionTest != null) await captionTest;
        var clicks = startView.Clicks;
        var wheel = startView.Wheel;
        // GDI leaves the startup view's alpha at zero, including the body.
        startView.Close();
        EnableShellTransparency();
        startView = null;
        Mark("handover");
        if (clicks.Count > 0) ui.MoveFocus(Microsoft.Web.WebView2.Core.CoreWebView2MoveFocusReason.Programmatic);
        if (clicks.Count == 0 && wheel == 0) return;
        var input = new JsonObject
        {
            ["wheel"] = wheel,
            ["clicks"] = new JsonArray(clicks.Select(c => (JsonNode)c.Id).ToArray())
        };
        await Shell.ExecuteScriptAsync("liteStart.replay(" + input.ToJsonString() + ")");
    }

    Action? shellPainted;
}
