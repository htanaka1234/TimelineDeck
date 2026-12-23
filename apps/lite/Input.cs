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

    void PostMenu(string key, Tile tile, JsonObject target)
    {
        static string? Read(JsonNode? node) => node is JsonValue v && v.TryGetValue<string>(out var text) &&
            text.Length <= 65536 && !string.IsNullOrWhiteSpace(text) ? text : null;
        var text = Read(target["text"]);
        var body = Read(target["body"]);
        if (menuOpen || (text == null && body == null) || (!LocalReading && !tile.View.HasPointer())) return;
        var version = tile.Version;
        bool Current() => !closed && tile.Version == version && (tiles.GetValueOrDefault(key) == tile || searches.ContainsKey(tile)) &&
            tile.Exposed && tile.View.Controller!.IsVisible && !tile.Covered;
        if (!Current()) return;
        menuOpen = true;
        // A native menu runs a nested message loop. Leave the WebView2 callback first.
        DispatcherQueue.GetForCurrentThread().TryEnqueue(() =>
        {
            var menu = CreatePopupMenu();
            try
            {
                if (menu == 0 || !Current() || !GetCursorPos(out var point)) return;
                bool en = (bool)tile.Config["en"]!;
                if (text != null && text != body) AppendMenu(menu, 0, 1, en ? "Copy" : "コピー");
                if (body != null) AppendMenu(menu, 0, 2, en ? "Copy post text" : "本文をコピー");
                if (text != null)
                {
                    AppendMenu(menu, 0, 3, en ? "Search X" : "X で検索");
                    AppendMenu(menu, 0, 4, en ? "Search the web" : "ウェブで検索");
                }
                tile.Notify("command", "menu-open");
                var owner = searches.TryGetValue(tile, out var result)
                    ? Microsoft.UI.Win32Interop.GetWindowFromWindowId(result.Id) : Handle;
                bool nativeTest = LocalReading && args.Contains("--system-menu");
                if (nativeTest) Log("menu", ("owner", owner.ToInt64()), ("select", fixtureMenuChoice));
                var choice = LocalReading && !nativeTest ? fixtureMenuChoice : TrackPopupMenu(menu, 0x102, point.X, point.Y, 0, owner, 0);
                if (nativeTest) Log("chosen", ("choice", choice));
                if (!Current()) return;
                if (choice is 1 or 2)
                {
                    if (LocalReading)
                    {
                        fixtureMenuResult = choice == 1 ? text : body;
                        return;
                    }
                    var data = new DataPackage();
                    data.SetText((choice == 1 ? text : body)!);
                    Clipboard.SetContent(data);
                }
                if (choice == 3) Emit("signal", new Signal(key, "post-search", text, tile.Profile));
                if (choice == 4 && text != null)
                {
                    var url = "https://www.google.com/search?q=" + Uri.EscapeDataString(text);
                    if (LocalReading) fixtureMenuResult = url;
                    else if (!fixtures && !AccountTest && !StorageTest) Links.Open(state, url, tile.Profile);
                }
            }
            catch (COMException ex) { Console.Error.WriteLine(ex.Message); }
            finally
            {
                menuOpen = false;
                if (menu != 0) DestroyMenu(menu);
                if (Current()) tile.Notify("command", "menu-close");
            }
        });
    }
}
