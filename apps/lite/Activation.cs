using Microsoft.UI.Dispatching;
using Microsoft.Web.WebView2.Core;
using System.Runtime.InteropServices;

namespace TimelineDeck.Lite;

sealed partial class Program
{
    [DllImport("user32.dll")] static extern nint GetForegroundWindow();
    [DllImport("user32.dll")] static extern nint GetActiveWindow();
    [DllImport("user32.dll")] static extern bool SetForegroundWindow(nint hwnd);

    bool OnJumpButton(Tile tile)
    {
        if (string.IsNullOrEmpty(tile.HeadButtons) || tile.Viewer || (bool?)tile.Config["expanded"] == true ||
            !GetCursorPos(out var point)) return false;
        var bounds = tile.View.Bounds;
        double scale = Scale, zoom = tile.Zoom;
        double dx = (point.X / scale - bounds.X - bounds.Width / 2) / zoom;
        foreach (char button in tile.HeadButtons)
        {
            // Match headButton in packages/core/src/timeline-heads.ts.
            bool up = button == 'u';
            double edge = up ? point.Y / scale - bounds.Y : bounds.Bottom - point.Y / scale;
            double dy = edge / zoom - (up ? 8 : Math.Max(16 / zoom, 14)) - 12;
            if (dx * dx + dy * dy < 144) return true;
        }
        return false;
    }

    nint TileInput(string key, Tile tile, nint hwnd, uint message, nuint w, nint l)
    {
        const uint MouseActivate = 0x21, MouseMove = 0x200, MouseWheel = 0x20a, MouseLeave = 0x2a3;
        if (tile.Web && tile.Exposed && (message == 0x202 || // WM_LBUTTONUP
            message == 0x100 && w is 13 or 32 && (l & (1 << 30)) == 0)) // Enter or Space, no repeats
            tile.DownloadInput = Environment.TickCount64;
        bool move = message == MouseMove && (w & 0x73) == 0; // No mouse buttons held.
        if ((move || message is MouseLeave or 0x201 or 0x204 or 0x207 or 0x20b) &&
            !closed && !hidden && tile.Exposed && !tile.Viewer && tiles.GetValueOrDefault(key) == tile &&
            (string?)tile.Config["mode"] == "column" && (bool?)tile.Config["expanded"] != true)
        {
            var edge = move ? tile.View.HoverEdge((short)l, (short)(l >> 16), tile.Zoom,
                tile.HeadButtons?.Contains('u') == true) : "leave";
            long now = Environment.TickCount64;
            if (edge != null && (edge != tile.LastEdge || now - tile.LastEdgeAt >= 150))
            {
                tile.LastEdge = edge;
                tile.LastEdgeAt = now;
                Emit("signal", new Signal(key, "edge", edge, tile.Profile));
            }
        }
        bool click = message == MouseActivate && (l & 0xffff) == 1 && (l >> 16 & 0xffff) is 0x201 or 0x203;
        bool wheel = message == MouseWheel && (w >> 16 & 0xffff) != 0 && (w & 0xc) == 0 &&
            (bool?)state["prefs"]?["activateOnScroll"] != false;
        if ((click || wheel) && !closed && !hidden && tile.Exposed && tiles.GetValueOrDefault(key) == tile)
        {
            var root = Handle;
            bool background = GetForegroundWindow() != root || GetActiveWindow() != root;
            var clip = tile.View.Clip;
            bool activate = background && clip.Area > 0 &&
                Uncovered(clip, CoversAbove(root)).Sum(r => r.Area) * 2 <= clip.Area;
            if (wheel || (activate && !OnJumpButton(tile)))
            {
                if (wheel && activate) SetForegroundWindow(root);
                DispatcherQueue.GetForCurrentThread().TryEnqueue(() =>
                {
                    if (closed || !tile.Exposed || tiles.GetValueOrDefault(key) != tile) return;
                    if (GetForegroundWindow() == root && !tile.View.Focused)
                        tile.View.Controller!.MoveFocus(CoreWebView2MoveFocusReason.Programmatic);
                    Emit("signal", new Signal(key, "focus", "", tile.Profile));
                });
                if (click) return 2; // MA_ACTIVATEANDEAT
            }
        }
        return DefSubclassProc(hwnd, message, w, l);
    }
}
