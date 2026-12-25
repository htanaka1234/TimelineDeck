using Microsoft.UI.Dispatching;
using System.Runtime.InteropServices;
using System.Text.Json.Nodes;
using Windows.ApplicationModel.DataTransfer;

namespace TimelineDeck.Lite;

sealed partial class Program
{
    [DllImport("user32.dll")] static extern nint CreatePopupMenu();
    [DllImport("user32.dll")] static extern bool DestroyMenu(nint menu);
    [DllImport("user32.dll")] static extern bool GetCursorPos(out System.Drawing.Point point);
    [DllImport("user32.dll", CharSet = CharSet.Unicode)]
    static extern bool AppendMenu(nint menu, uint flags, nuint id, string label);
    [DllImport("user32.dll")]
    static extern int TrackPopupMenu(nint menu, uint flags, int x, int y, int reserved, nint owner, nint rect);

    bool menuOpen;

    void PostMenu(string key, Tile? tile, JsonObject target)
    {
        if (menuOpen || (tile is { Web: false } && !LocalReading && !tile.View.HasPointer())) return;
        var source = deck;
        var navigation = tile?.Navigation;
        var profile = tile is { Web: false } ? tile.Profile : null;
        bool Current() => !closed && !restarting && deck == source && Shell?.Source == Home &&
            (!parked || tile != null && searches.ContainsKey(tile)) &&
            (tile == null || (tile.Navigation == navigation && (tiles.GetValueOrDefault(key) == tile || searches.ContainsKey(tile)) &&
                tile.Exposed && tile.View.Controller!.IsVisible && !tile.Covered));
        if (!Current() || !GetCursorPos(out var point)) return;
        menuOpen = true;
        // A native menu runs a nested message loop. Leave the WebView2 callback first.
        DispatcherQueue.GetForCurrentThread().TryEnqueue(async () =>
        {
            var menu = CreatePopupMenu();
            bool opened = false;
            try
            {
                if (menu == 0 || !Current()) return;
                var json = await Shell.ExecuteScriptAsync(
                    $"litePostMenu({state.ToJsonString()},{LiteJson.Encode(deck)},{LiteJson.Encode(key)},{target.ToJsonString()},{(English ? "true" : "false")})");
                if (!Current() || JsonNode.Parse(json) is not JsonObject model) return;
                var actions = new List<(JsonNode Item, JsonObject? Destination)>();
                foreach (var item in model["items"]!.AsArray())
                {
                    actions.Add((item!, null));
                    AppendMenu(menu, 0, (nuint)actions.Count, (string)item!["label"]!);
                }
                const uint separator = 0x800, popup = 0x10;
                var opening = model["opening"]!.AsArray();
                if (actions.Count > 0 && opening.Count > 0) AppendMenu(menu, separator, 0, "");
                foreach (var item in opening)
                {
                    actions.Add((item!, model["preferred"]!.AsObject()));
                    AppendMenu(menu, 0, (nuint)actions.Count, (string)item!["label"]!);
                }
                if (opening.Count > 0) AppendMenu(menu, separator, 0, "");
                foreach (var item in opening)
                {
                    var child = CreatePopupMenu();
                    if (child == 0) return;
                    if (!AppendMenu(menu, popup, (nuint)child, (string)item!["where"]!))
                    {
                        DestroyMenu(child);
                        return;
                    }
                    bool otherDecks = false;
                    foreach (var option in model["destinations"]!.AsArray())
                    {
                        var destination = option!["destination"]!.AsObject();
                        if (!otherDecks && (string?)destination["type"] == "deck")
                        {
                            AppendMenu(child, separator, 0, "");
                            otherDecks = true;
                        }
                        actions.Add((item!, destination));
                        AppendMenu(child, 0, (nuint)actions.Count, (string)option["label"]!);
                    }
                }
                opened = true;
                Emit("signal", new Signal("", "post-menu", "1"));
                if (tile is { Web: false }) tile.Notify("command", "menu-open");
                var owner = tile != null && searches.TryGetValue(tile, out var result)
                    ? Microsoft.UI.Win32Interop.GetWindowFromWindowId(result.Id) : Handle;
                bool nativeTest = LocalReading && args.Contains("--system-menu");
                if (nativeTest) Log("menu", ("owner", owner.ToInt64()), ("select", fixtureMenuChoice));
                var choice = LocalReading && !nativeTest ? fixtureMenuChoice : TrackPopupMenu(menu, 0x102, point.X, point.Y, 0, owner, 0);
                if (nativeTest) Log("chosen", ("choice", choice));
                if (!Current() || choice <= 0 || choice > actions.Count) return;
                var (selected, route) = actions[choice - 1];
                if ((string?)selected["copy"] is string copy)
                {
                    if (LocalReading) { fixtureMenuResult = copy; return; }
                    var data = new DataPackage();
                    data.SetText(copy);
                    Clipboard.SetContent(data);
                }
                else if ((string?)selected["search"] is string query)
                    Emit("signal", new Signal(key, "post-search", query, profile));
                else if (route != null && (string?)selected["url"] is string url)
                {
                    if (LocalReading) fixtureMenuResult = url;
                    else _ = OpenLink(url, profile, route, tile);
                }
            }
            catch (COMException ex) { Console.Error.WriteLine(ex.Message); }
            finally
            {
                menuOpen = false;
                if (menu != 0) DestroyMenu(menu);
                if (opened && !closed) Emit("signal", new Signal("", "post-menu", "0"));
                if (opened && tile is { Web: false } && Current()) tile.Notify("command", "menu-close");
            }
        });
    }
}
