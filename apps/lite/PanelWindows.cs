using System.Drawing;
using System.Text.Json.Nodes;

namespace TimelineDeck.Lite;

sealed partial class Program
{
    JsonObject? panel;
    bool panelReady;
    string? PanelMode => panel?["mode"]?.ToString();
    static bool Scoped(string? mode) => mode is "compose" or "search" or "add" or "edit";
    bool ScopedPanel => Scoped(PanelMode);

    string PanelKey(string? mode, string? column = null) => mode switch
    {
        "setup" => "login",
        "edit" => deck + "/edit-" + column,
        _ => Scoped(mode) ? deck + "/" + mode : mode ?? ""
    };
    static Program? PanelWindow(string key) =>
        hosts.FirstOrDefault(h => h.panel != null && h.PanelKey(h.PanelMode, h.panel["column"]?.ToString()) == key);

    void ReleaseChildren()
    {
        foreach (var h in hosts.Where(h => h.deck == deck && h.ScopedPanel && h.PanelMode != "compose").ToArray())
            h.window.Destroy();
    }

    async void ClosePanel()
    {
        await changes.WaitAsync();
        try
        {
            if (closed || restarting) return;
            var pending = panels.Pending;
            window.Destroy();
            if (PanelMode == "search") Root.Publish();
            if (pending != null) await Root.Discard(pending, Root.state);
        }
        catch (Exception ex) { Fail(ex); }
        finally { changes.Release(); }
    }

    async Task OpenPanel(JsonObject next)
    {
        if (closed || restarting || parked) return;
        var mode = next["mode"]?.ToString();
        var column = next["column"]?.ToString();
        if (mode == "edit" && !state["decks"]!.AsArray().Any(d => (string?)d!["id"] == deck &&
            d["columns"]!.AsArray().Any(c => (string?)c!["id"] == column))) return;
        var key = PanelKey(mode, column);
        var existing = PanelWindow(key);
        if (mode == "setup" && existing != this) return;
        if (existing != null && existing != this && mode is not ("settings" or "detail" or "picture" or "search")
            && !(mode == "add" && panel != null))
        {
            existing.BringForward();
            return;
        }

        var access = existing?.panels ?? new Panels();
        if (mode == "login" && next["profile"] is JsonObject profile && profile["id"]?.ToString() is string id &&
            (retired.Contains(id) || cleanup.Contains(id) && access.Pending != id)) return;
        if (!access.Open(next, state)) return;
        if (access.Pending is string pending && cleanup.Add(pending))
        {
            try { SaveAccounts(state); }
            catch (Exception ex) when (ex is IOException or UnauthorizedAccessException)
            {
                cleanup.Remove(pending);
                Emit("signal", new Signal("", "error", ex.Message));
                return;
            }
        }
        if (existing != null)
        {
            existing.panel = next;
            if (existing.deck != deck)
            {
                existing.state["active"] = existing.deck = deck;
                existing.revision++;
                existing.Emit("snapshot", existing.Snapshot());
            }
            existing.Emit("panel", next);
            if (existing != this) existing.BringForward();
            return;
        }

        var (width, height) = mode switch
        {
            "settings" => (800, 680),
            "storage" => (660, 700),
            "help" => (540, 560),
            "add" => (570, 630),
            "edit" => (555, 680),
            "login" => (660, 786),
            "search" => (690, 760),
            "compose" => (660, 640),
            "detail" => (540, 660),
            "picture" => (900, 720),
            _ => (0, 0)
        };
        if (width == 0) return;
        var offset = (int)(hosts.Count(h => h.panel != null) % 5 * 24 * Scale);
        var w = (int)(width * Scale);
        var h = (int)(height * Scale);
        var bounds = new Rectangle(Bounds.X + (Bounds.Width - w) / 2 + offset,
            Bounds.Y + (Bounds.Height - h) / 2 + offset, w, h);
        var child = NewHost(deck, next);
        try
        {
            child.panels = access;
            child.window.MoveAndResize(Physical(Positions.Fit(bounds, WorkAreas())));
            child.Present();
            await child.LoadHost();
            if (child.closed) return;
            child.BringForward();
            child.panelReady = true;
            if (mode == "search") Publish();
        }
        catch (Exception ex)
        {
            if (!child.closed) child.window.Destroy();
            if (access.Pending is string abandoned && !Root.closed) await Root.Discard(abandoned, Root.state);
            if (!closed) Emit("signal", new Signal("", "error", ex.Message));
        }
    }
}
