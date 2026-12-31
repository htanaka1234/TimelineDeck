using System.Drawing;
using System.Runtime.InteropServices;
using System.Text.Json.Nodes;

namespace TimelineDeck.Lite;

sealed partial class Program
{
    DragPreview? outline;
    Program? hover;
    string? departing;

    [DllImport("user32.dll")] static extern bool ScreenToClient(nint hwnd, ref Point point);

    [DllImport("user32.dll")] static extern bool ClientToScreen(nint hwnd, ref Point point);

    Point ScreenPoint(JsonObject p)
    {
        // Screen DIP origins are ambiguous across monitors. Transform from the captured client instead.
        if (p.ContainsKey("clientX") && p.ContainsKey("clientY"))
        {
            var point = new Point((int)Math.Round(Value(p, "clientX") * Scale), (int)Math.Round(Value(p, "clientY") * Scale));
            if (ClientToScreen(Handle, ref point)) return point;
        }
        return new((int)Math.Round(Value(p, "x") * Scale), (int)Math.Round(Value(p, "y") * Scale));
    }

    Program? Target(Point p)
    {
        var candidates = DeckHosts.Where(h => !h.parked && !h.closed && h.window.IsVisible &&
            !IsIconic(h.Handle) && h.Bounds.Contains(p)).ToArray();
        if (candidates.Length < 2) return candidates.FirstOrDefault();
        var seen = new HashSet<nint>();
        for (var hwnd = GetWindow(Handle, 0); hwnd != 0 && seen.Add(hwnd); hwnd = GetWindow(hwnd, 2))
            foreach (var h in candidates)
                if (h.Handle == hwnd) return h;
        return null;
    }

    Rectangle Detached(Point p) => Positions.Preview(p, new Size((int)Math.Ceiling((310 + 204) * Scale),
        (int)(620 * Scale)), WorkAreas());

    JsonObject ClientPoint(Point screen)
    {
        ScreenToClient(Handle, ref screen);
        return new JsonObject { ["x"] = screen.X / Scale, ["y"] = screen.Y / Scale };
    }

    void Drag(JsonObject? point)
    {
        if (point != null && (parked || !tiles.ContainsKey((string)point["tile"]!))) point = null;
        var p = point == null ? default : ScreenPoint(point);
        var target = point == null ? null : Target(p);
        if (hover != target && hover != null && !hover.closed)
            _ = hover.Shell.ExecuteScriptAsync("window.liteInsertion?.(null,false)");
        hover = target == this ? null : target;
        if (point != null && target == null)
            (outline ??= new()).Show(Physical(Detached(p)));
        else outline?.Hide();
        if (hover != null) _ = hover.Shell.ExecuteScriptAsync(
            $"window.liteInsertion?.({hover.ClientPoint(p).ToJsonString()},false)");
    }

    void Adopt(Program target, Tile t)
    {
        var key = (string)t.Config["key"]!;
        t.CancelMedia();
        StopLookups(t);
        if (!t.Web) FinishRefresh(t);
        t.View.MoveTo(target.Handle);
        tiles.Remove(key);
        t.Owner = target;
        t.Covered = false;
        t.Changing = false;
        t.SuspendVersion++;
        t.Pointed = false;
        target.tiles.Add(key, t);
    }

    async Task<bool> Drop(JsonObject request)
    {
        outline?.Hide();
        if (parked || (string?)request["deck"] != deck || request["point"] is not JsonObject point ||
            (string?)request["tile"] is not string key) return false;
        var t = tiles.GetValueOrDefault(key);
        bool Current() => t == null ? sharedPages.Values.Any(page => page.Contains(key)) :
            tiles.GetValueOrDefault(key) == t && t.Ready && (string?)t.Config["mode"] is "column" or "web";
        if (!Current()) return false;
        var p = ScreenPoint(point);
        var target = Target(p);
        if (target != hover) Drag(null);
        hover = null;
        if (target == this) return false;
        var id = target?.deck ?? Guid.NewGuid().ToString();
        var destination = new JsonObject { ["id"] = id, ["type"] = target == null ? "new" : "deck" };
        if (target == null) destination["title"] = (string?)point["title"] ?? "TimelineDeck";
        else destination["point"] = target.ClientPoint(p);
        var stamp = revision;
        var json = await (target ?? this).Shell.ExecuteScriptAsync(
            $"moveLiteTile({state.ToJsonString()},{request["tile"]!.ToJsonString()},{destination.ToJsonString()})");
        if (stamp != revision || closed || JsonNode.Parse(json) is not JsonObject updated || parked || target?.parked == true ||
            !Current()) return false;
        // A shared WebView stays with its deck. The destination mounts only the moved column.
        if (target == null || t == null || target.sharedPages.ContainsKey(t.Profile))
        {
            try { SaveAccounts(updated); }
            catch (Exception ex) when (ex is IOException or UnauthorizedAccessException) { return false; }
            state = updated;
            if (target == null) await OpenDeck(id, Detached(p), t);
            else Publish();
            return true;
        }

        // Only the destination needs a speculative layout. Keep the source alive
        // and hold the writer lock until the durable replacement succeeds.
        var data = EncodeAccounts(updated);
        departing = key;
        try
        {
            Adopt(target, t);
            target.state = updated;
            target.revision++;
            target.Emit("snapshot", target.Snapshot());
            if (!fixtures) await Task.Run(() => Storage.Write(AccountFile, data));
            state = updated.DeepClone().AsObject();
        }
        catch (Exception ex) when (ex is IOException or UnauthorizedAccessException)
        {
            target.Adopt(this, t);
            Publish();
            return false;
        }
        finally { departing = null; }
        Publish(target);
        if (parked) SaveWindows();
        return true;
    }
}
