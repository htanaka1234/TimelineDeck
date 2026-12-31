using Microsoft.Web.WebView2.Core;
using System.ComponentModel;
using System.Runtime.InteropServices;
using Windows.Foundation;

namespace TimelineDeck.Lite;

// A child window clips the page without resizing its viewport when the deck scrolls.
sealed class TileWindow
{
    const uint Child = 0x40000000, ClipChildren = 0x02000000, ClipSiblings = 0x04000000;
    const uint NoActivate = 0x0010;
    readonly nint handle;
    bool closed;
    Rect pixels;
    int left, top, width, height;
    double scale = 1;
    public CoreWebView2Controller? Controller { get; private set; }
    public bool Focused { get; private set; }
    public Rect Bounds
    {
        get
        {
            if (!GetWindowRect(handle, out var clip)) throw new Win32Exception();
            var bounds = Controller!.Bounds;
            return new Rect((clip.Left + bounds.X) / scale, (clip.Top + bounds.Y) / scale,
                bounds.Width / scale, bounds.Height / scale);
        }
    }

    public Program.ScreenRect Clip => GetWindowRect(handle, out var r)
        ? new(r.Left, r.Top, r.Right, r.Bottom) : throw new Win32Exception();

    public bool IsOnTop()
    {
        if (!GetWindowRect(handle, out var clip)) throw new Win32Exception();
        var point = new System.Drawing.Point((clip.Left + clip.Right) / 2, (clip.Top + clip.Bottom) / 2);
        return ContainsPoint(handle, point);
    }

    public TileWindow(nint parent)
    {
        handle = CreateWindowExW(0, "STATIC", null, Child | ClipChildren | ClipSiblings, 0, 0, 0, 0, parent, 0, 0, 0);
        if (handle == 0) throw new Win32Exception();
    }

    public static CoreWebView2ControllerWindowReference Parent(nint hwnd) =>
        CoreWebView2ControllerWindowReference.CreateFromWindowHandle((ulong)hwnd);

    public nint InputWindow { get; private set; }
    Program.WindowProc? input;

    public string? HoverEdge(int x, int y, double zoom, bool jumpUp)
    {
        // Input is relative to the full WebView, including the part behind the title.
        if (pixels.X + x < 0 || pixels.X + x >= width || pixels.Y + y < 0 || pixels.Y + y >= height)
            return null;
        if (y >= 30 * scale || (jumpUp && Math.Abs(x - pixels.Width / 2) <= (12 * zoom + 10) * scale))
            return "body";
        return $"title:{Math.Floor(x / scale / 4 + 0.5) * 4}";
    }

    public async Task InitializeAsync(CoreWebView2Environment env, string? profile = null, Program.WindowProc? onInput = null)
    {
        var parent = Parent(handle);
        var options = profile == null ? env.CreateCoreWebView2ControllerOptions() : Profiles.Options(env, profile);
        if (onInput != null) options.AllowHostInputProcessing = true;
        var controller = await env.CreateCoreWebView2ControllerAsync(parent, options);
        if (closed) { controller.Close(); return; }
        Controller = controller;
        if (onInput != null)
        {
            InputWindow = Program.GetWindow(handle, 5); // GW_CHILD
            input = onInput;
            if (!Program.SetWindowSubclass(InputWindow, input, 1, 0))
                throw new InvalidOperationException("Cannot watch WebView input");
        }
        controller.GotFocus += (_, _) => Focused = true;
        controller.LostFocus += (_, _) => Focused = false;
        controller.IsVisible = false;
        controller.Bounds = pixels;
    }

    public void Place(Rect box, Rect clip, double dpiScale)
    {
        int Px(double value) => (int)Math.Round(value * dpiScale);
        int x = Px(clip.X), y = Px(clip.Y);
        var bounds = (x, y, Px(clip.Right) - x, Px(clip.Bottom) - y);
        if (scale != dpiScale || bounds != (left, top, width, height))
        {
            scale = dpiScale;
            (left, top, width, height) = bounds;
            if (!SetWindowPos(handle, 0, left, top, width, height, NoActivate))
                throw new Win32Exception();
        }
        var next = new Rect(Px(box.X) - x, Px(box.Y) - y, Px(box.Right) - Px(box.X), Px(box.Bottom) - Px(box.Y));
        if (next == pixels) return;
        pixels = next;
        if (Controller != null) Controller.Bounds = pixels;
    }

    public void Raise() => SetWindowPos(handle, 0, 0, 0, 0, 0, 0x0013);

    // Leave other accounts, web tiles and the shell's resize handles uncovered.
    public void ClipTo(Rect[] areas)
    {
        var region = CreateRectRgn(0, 0, 0, 0);
        int Px(double n) => (int)Math.Round(n * scale);
        foreach (var a in areas)
        {
            var rect = CreateRectRgn(Px(a.X)-left, Px(a.Y)-top, Px(a.Right)-left, Px(a.Bottom)-top);
            CombineRgn(region, region, rect, 2); // RGN_OR
            DeleteObject(rect);
        }
        if (SetWindowRgn(handle, region, true) == 0) DeleteObject(region);
    }
    [DllImport("gdi32.dll")] static extern nint CreateRectRgn(int left, int top, int right, int bottom);
    [DllImport("gdi32.dll")] static extern int CombineRgn(nint dest, nint a, nint b, int mode);
    [DllImport("gdi32.dll")] static extern bool DeleteObject(nint obj);
    [DllImport("user32.dll")] static extern int SetWindowRgn(nint hwnd, nint region, bool redraw);

    // Keep a real viewport for layout and animation frames without taking input.
    public void StageBehind(TileWindow front)
    {
        (left, top, width, height) = (front.left, front.top, front.width, front.height);
        pixels = front.pixels;
        scale = front.scale;
        if (!SetWindowPos(handle, front.handle, left, top, width, height, NoActivate | 0x0040))
            throw new Win32Exception();
        if (Controller == null) return;
        Controller.Bounds = pixels;
        Controller.IsVisible = true;
    }

    public bool HasPointer() => GetCursorPos(out var point) && ContainsPoint(handle, point);
    public static bool ContainsPoint(nint parent, System.Drawing.Point point)
    {
        var hit = WindowFromPoint(point);
        return hit == parent || IsChild(parent, hit);
    }

    [DllImport("user32.dll")] static extern bool GetCursorPos(out System.Drawing.Point point);

    public void Show(bool visible)
    {
        if (Controller!.IsVisible == visible) return;
        Controller.IsVisible = visible;
        ShowWindow(handle, visible ? 8 : 0); // SW_SHOWNA / SW_HIDE
    }

    public void MoveTo(nint parent)
    {
        if (SetParent(handle, parent) == 0) throw new Win32Exception();
        width = -1; // SetParent changes the coordinate space even for equal-sized decks.
        Controller!.NotifyParentWindowPositionChanged();
    }

    public void Close()
    {
        closed = true;
        if (input != null) Program.RemoveWindowSubclass(InputWindow, input, 1);
        Controller?.Close();
        DestroyWindow(handle);
    }

    [DllImport("user32.dll")] public static extern uint GetDpiForWindow(nint hwnd);
    [StructLayout(LayoutKind.Sequential)]
    struct WindowRect { public int Left, Top, Right, Bottom; }
    [DllImport("user32.dll", SetLastError = true)] static extern bool GetWindowRect(nint hwnd, out WindowRect rect);
    [DllImport("user32.dll")] static extern nint WindowFromPoint(System.Drawing.Point point);
    [DllImport("user32.dll")] static extern bool IsChild(nint parent, nint child);
    [DllImport("user32.dll", CharSet = CharSet.Unicode, SetLastError = true)]
    static extern nint CreateWindowExW(uint exStyle, string name, string? title, uint style, int x, int y,
        int width, int height, nint parent, nint menu, nint instance, nint param);
    [DllImport("user32.dll", SetLastError = true)]
    static extern bool SetWindowPos(nint hwnd, nint after, int x, int y, int width, int height, uint flags);
    [DllImport("user32.dll", SetLastError = true)] static extern nint SetParent(nint hwnd, nint parent);
    [DllImport("user32.dll")] static extern bool ShowWindow(nint hwnd, int command);
    [DllImport("user32.dll")] static extern bool DestroyWindow(nint hwnd);
}
