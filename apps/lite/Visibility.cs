using Microsoft.UI.Dispatching;
using System.Runtime.InteropServices;

namespace TimelineDeck.Lite;

sealed partial class Program
{
    // Physical desktop pixels. The tile child window already clips partially scrolled columns.
    [StructLayout(LayoutKind.Sequential)]
    internal readonly record struct ScreenRect(int Left, int Top, int Right, int Bottom)
    {
        public long Area => (long)(Right - Left) * (Bottom - Top);
    }

    [DllImport("user32.dll")] internal static extern nint GetWindow(nint hwnd, uint command);
    [DllImport("user32.dll")] static extern bool IsWindowVisible(nint hwnd);
    [DllImport("user32.dll")] static extern bool IsIconic(nint hwnd);
    [DllImport("user32.dll")] static extern int GetWindowLongW(nint hwnd, int index);
    [DllImport("user32.dll")] static extern nint MonitorFromRect(in ScreenRect rect, uint flags);
    [DllImport("dwmapi.dll")] static extern int DwmGetWindowAttribute(nint hwnd, uint key, out int value, int size);
    [DllImport("dwmapi.dll")] static extern int DwmGetWindowAttribute(nint hwnd, uint key, out ScreenRect rect, int size);

    static bool Cloaked(nint hwnd) => DwmGetWindowAttribute(hwnd, 14, out int value, 4) == 0 && value != 0;

    static List<ScreenRect> Uncovered(ScreenRect tile, List<ScreenRect> covers)
    {
        var remaining = new List<ScreenRect> { tile };
        foreach (var cover in covers)
        {
            for (int i = remaining.Count - 1; i >= 0; i--)
            {
                var r = remaining[i];
                var left = Math.Max(r.Left, cover.Left);
                var right = Math.Min(r.Right, cover.Right);
                var top = Math.Max(r.Top, cover.Top);
                var bottom = Math.Min(r.Bottom, cover.Bottom);
                if (right <= left || bottom <= top) continue;
                remaining.RemoveAt(i);
                if (r.Top < top) remaining.Add(new(r.Left, r.Top, r.Right, top));
                if (bottom < r.Bottom) remaining.Add(new(r.Left, bottom, r.Right, r.Bottom));
                if (r.Left < left) remaining.Add(new(r.Left, top, left, bottom));
                if (right < r.Right) remaining.Add(new(right, top, r.Right, bottom));
            }
            if (remaining.Count == 0) break;
        }
        return remaining;
    }

    static List<ScreenRect> CoversAbove(nint hwnd)
    {
        var covers = new List<ScreenRect>();
        var seen = new HashSet<nint>();
        // GW_HWNDPREV, ignoring layered and transparent windows just like the Electron host.
        for (var h = GetWindow(hwnd, 3); h != 0 && h != hwnd && seen.Add(h); h = GetWindow(h, 3))
        {
            if (!IsWindowVisible(h) || IsIconic(h) || (GetWindowLongW(h, -20) & 0x80020) != 0 || Cloaked(h)) continue;
            if (DwmGetWindowAttribute(h, 9, out ScreenRect rect, 16) == 0) covers.Add(rect);
        }
        return covers;
    }

    void ScanVisibility()
    {
        if (closed || hidden || restarting || !tiles.Values.Any(t => t.Exposed)) return;
        var hwnd = Handle;
        bool cloaked = Cloaked(hwnd);
        var covers = CoversAbove(hwnd);
        bool Visible(ScreenRect clip) => Uncovered(clip, covers).Any(r => MonitorFromRect(in r, 0) != 0);
        var origin = new System.Drawing.Point();
        ClientToScreen(hwnd, ref origin);
        int X(double x) => origin.X + (int)Math.Round(x * Scale);
        int Y(double y) => origin.Y + (int)Math.Round(y * Scale);
        foreach (var t in tiles.Values)
        {
            if (!t.Exposed) continue;
            bool covered = cloaked || !(t.Timeline is { } source
                ? source.Clips.Any(r => Visible(new(X(r.Left), Y(r.Top), X(r.Right), Y(r.Bottom))))
                : Visible(t.View.Clip));
            if (covered == t.Covered) continue;
            t.Covered = covered;
            Configure(t);
        }
    }

    void WatchVisibility()
    {
        var timer = DispatcherQueue.GetForCurrentThread().CreateTimer();
        timer.Interval = TimeSpan.FromMilliseconds(500);
        bool pulse = false;
        timer.Tick += (_, _) =>
        {
            ScanVisibility();
            pulse = !pulse;
            if (!pulse || closed || restarting || hidden) return;
            PollLookups();
            long now = Environment.TickCount64;
            foreach (var tile in tiles.Values)
            {
                if (tile.Web)
                {
                    RefreshWeb(tile, now);
                    continue;
                }
                if (!tile.Ready || !tile.Exposed || tile.Covered || tile.Refreshing || tile.Deciding ||
                    (string?)tile.Config["mode"] != "column" || !AutoEnabled(tile) || now - tile.LastTick < 1500) continue;
                if (tile.Timeline != null) Tick((string)tile.Config["key"]!, tile, "ready");
                else tile.Notify("command", "refresh-watchdog");
            }
        };
        timer.Start();
        window.Destroying += (_, _) => timer.Stop();
    }
}
