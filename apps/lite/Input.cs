using Microsoft.UI.Dispatching;
using Microsoft.Web.WebView2.Core;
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

    // An item without a label is a separator. Chosen actions are numbered from 1.
    static void FillMenu(nint menu, JsonArray items, List<JsonNode?> actions)
    {
        const uint separator = 0x800, popup = 0x10, grayed = 1, ticked = 8;
        foreach (var item in items.OfType<JsonObject>())
        {
            if ((string?)item["label"] is not string label)
            {
                AppendMenu(menu, separator, 0, "");
                continue;
            }
            if (item["items"] is JsonArray children)
            {
                var child = CreatePopupMenu();
                if (child == 0) continue;
                FillMenu(child, children, actions);
                // The parent owns the submenu once it is attached.
                if (!AppendMenu(menu, popup, (nuint)child, label)) DestroyMenu(child);
                continue;
            }
            actions.Add(item["action"]);
            var flags = ((bool?)item["enabled"] == false ? grayed : 0) | ((bool?)item["checked"] == true ? ticked : 0);
            AppendMenu(menu, flags, (nuint)actions.Count, label);
        }
    }

    // The deck builds these items and carries out the chosen one.
    Task<int?> DeckMenu(JsonArray items)
    {
        var done = new TaskCompletionSource<int?>();
        if (menuOpen || panel != null || !GetCursorPos(out var point)) return Task.FromResult<int?>(null);
        menuOpen = true;
        DispatcherQueue.GetForCurrentThread().TryEnqueue(() =>
        {
            var menu = CreatePopupMenu();
            int? chosen = null;
            try
            {
                if (menu == 0 || closed) return;
                var actions = new List<JsonNode?>();
                FillMenu(menu, items, actions);
                Emit("signal", new Signal("", "post-menu", "1"));
                var choice = LocalReading ? fixtureMenuChoice : TrackPopupMenu(menu, 0x102, point.X, point.Y, 0, Handle, 0);
                if (choice > 0 && choice <= actions.Count) chosen = (int?)actions[choice - 1];
            }
            finally
            {
                menuOpen = false;
                if (menu != 0) DestroyMenu(menu);
                if (!closed) Emit("signal", new Signal("", "post-menu", "0"));
                done.TrySetResult(chosen);
            }
        });
        return done.Task;
    }

    // `browser` is the request that a browser tile postponed. It can run WebView2's own image commands.
    void PostMenu(string key, Tile? tile, JsonObject target, CoreWebView2ContextMenuRequestedEventArgs? browser = null)
    {
        if (menuOpen || (tile is { Web: false } && !LocalReading && !tile.View.HasPointer())) return;
        var source = deck;
        var navigation = tile?.Navigation;
        var profile = tile is { Web: false } ? tile.Profile : null;
        bool Current() => !closed && !restarting && deck == source && Shell?.Source == Home &&
            (!parked || tile != null && searches.ContainsKey(tile)) &&
            (tile == null || (tile.Navigation == navigation && (tiles.GetValueOrDefault(key) == tile || searches.ContainsKey(tile) || SharedOwner(tile)) &&
                tile.Exposed && tile.View.Controller!.IsVisible && !tile.Covered));
        if (!Current() || !GetCursorPos(out var point)) return;
        menuOpen = true;
        var deferral = browser?.GetDeferral();
        // A native menu runs a nested message loop. Leave the WebView2 callback first.
        DispatcherQueue.GetForCurrentThread().TryEnqueue(async () =>
        {
            var menu = CreatePopupMenu();
            bool opened = false;
            try
            {
                if (menu == 0 || !Current()) return;
                var page = tile is { Web: true }
                    ? new JsonObject { ["url"] = tile.Browser.Source, ["back"] = tile.Browser.CanGoBack }.ToJsonString() : "null";
                var json = await Shell.ExecuteScriptAsync(
                    $"litePostMenu({state.ToJsonString()},{LiteJson.Encode(deck)},{LiteJson.Encode(key)},{target.ToJsonString()},{(English ? "true" : "false")},{page})");
                if (!Current() || JsonNode.Parse(json) is not JsonArray model) return;
                var actions = new List<JsonNode?>();
                FillMenu(menu, model, actions);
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
                if (actions[choice - 1] is not JsonObject action) return;
                switch ((string?)action["type"])
                {
                    case "copy" when (string?)action["text"] is string copy:
                        if (LocalReading) { fixtureMenuResult = copy; return; }
                        var data = new DataPackage();
                        data.SetText(copy);
                        Clipboard.SetContent(data);
                        break;
                    case "search":
                        Emit("signal", new Signal(key, "post-search", (string?)action["query"], profile));
                        break;
                    case "deck" when action["action"] is JsonObject work:
                        if (LocalReading) fixtureMenuResult = work.ToJsonString();
                        else Emit("signal", new Signal(key, "menu", work.ToJsonString(), profile));
                        break;
                    case "open" when (string?)action["url"] is string url && action["destination"] is JsonObject route:
                        if (LocalReading) fixtureMenuResult = url;
                        else _ = OpenLink(url, profile, (JsonObject)route.DeepClone(), tile);
                        break;
                    case "page" when tile is { Web: true }:
                        WebCommand(tile, (string?)action["command"]);
                        break;
                    case "copy-image" or "save-image" when browser != null:
                        var name = (string?)action["type"] == "copy-image" ? "copyImage" : "saveImageAs";
                        var item = browser.MenuItems.FirstOrDefault(i => i.Name == name);
                        if (item != null) browser.SelectedCommandId = item.CommandId;
                        break;
                    case "copy-image" or "save-image" when tile != null && (string?)action["url"] is string image:
                        _ = MenuImage(key, tile, (string)action["type"]!, image);
                        break;
                }
            }
            catch (COMException ex) { Console.Error.WriteLine(ex.Message); }
            finally
            {
                menuOpen = false;
                try { deferral?.Complete(); }
                catch (COMException) { } // The WebView may have closed while the menu was open.
                if (menu != 0) DestroyMenu(menu);
                if (opened && !closed) Emit("signal", new Signal("", "post-menu", "0"));
                if (opened && tile is { Web: false } && Current()) tile.Notify("command", "menu-close");
            }
        });
    }
}
