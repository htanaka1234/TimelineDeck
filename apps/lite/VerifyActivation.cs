using Microsoft.UI.Windowing;
using System.Runtime.InteropServices;
using Windows.Graphics;

namespace TimelineDeck.Lite;

sealed partial class Program
{
    [DllImport("user32.dll")] static extern nint WindowFromPoint(System.Drawing.Point point);
    [DllImport("user32.dll")] static extern nint SendMessageW(nint hwnd, uint message, nuint w, nint l);

    async Task VerifyActivation()
    {
        var tile = tiles.Values.ElementAt(1);
        var r = tile.View.Clip;
        var point = new System.Drawing.Point(r.Left + 45, r.Top + 100);
        var child = WindowFromPoint(point);
        if (child != tile.View.InputWindow) throw new Exception("WebView input window mismatch");
        var presenter = OverlappedPresenter.Create();
        presenter.SetBorderAndTitleBar(false, false);
        presenter.IsAlwaysOnTop = true;
        var cover = AppWindow.Create(presenter);
        var peer = Microsoft.UI.Win32Interop.GetWindowFromWindowId(cover.Id);
        var half = (r.Right - r.Left + 1) / 2;
        async Task Cover(int width)
        {
            int left = r.Right - width;
            cover.MoveAndResize(new RectInt32(left, r.Top - 32, width + 64, r.Bottom - r.Top + 64));
            cover.Show();
            SetForegroundWindow(peer);
            if (DwmGetWindowAttribute(peer, 9, out ScreenRect actual, 16) != 0) throw new Exception("Cover bounds");
            cover.Move(new PointInt32(left - (actual.Left - cover.Position.X), cover.Position.Y));
            await Until("foreground cover", () => Task.FromResult(GetForegroundWindow() == peer &&
                CoversAbove(Handle).Any(b => b.Left == left && b.Top <= r.Top && b.Bottom >= r.Bottom)));
        }
        nint Click(int button = 0x201) => SendMessageW(child, 0x21, (nuint)Handle, (button << 16) | 1);
        void Scroll() => SendMessageW(child, 0x20a, 0xff880000, (point.Y << 16) | (point.X & 0xffff));
        try
        {
            await tile.Browser.ExecuteScriptAsync("window.wheels=0;addEventListener('wheel',()=>window.wheels++,true)");
            await Cover(half - 1);
            if (Click() != 1) throw new Exception("Blocked mostly visible tile");
            Scroll();
            await Until("wheel delivered", async () => await tile.Browser.ExecuteScriptAsync("window.wheels>0") == "true");
            if (GetForegroundWindow() != peer) throw new Exception("Mostly visible tile took focus");
            await Cover(half);
            if (Click() != 2 || Click(0x204) != 1) throw new Exception("Wrong half-covered click handling");
            var prefs = state["prefs"]!.AsObject();
            var previous = prefs["activateOnScroll"];
            try
            {
                prefs["activateOnScroll"] = false;
                Scroll();
                await Until("disabled wheel delivered", async () => await tile.Browser.ExecuteScriptAsync("window.wheels>1") == "true");
                if (GetForegroundWindow() != peer) throw new Exception("Disabled wheel took focus");
            }
            finally { prefs["activateOnScroll"] = previous; }
            Scroll();
            await Until("wheel activation", () => Task.FromResult(GetForegroundWindow() == Handle));
            await Until("activation wheel delivered", async () => await tile.Browser.ExecuteScriptAsync("window.wheels>2") == "true");
            if (Click() != 1) throw new Exception("Blocked active tile");
            Log("verified", ("activation", true));
        }
        finally { cover.Destroy(); }
    }
}
