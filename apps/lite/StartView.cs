using System.ComponentModel;
using System.Runtime.InteropServices;

namespace TimelineDeck.Lite;

// Physical pixels in the client area. Id is the control's identity in the shell document.
sealed record StartRegion(string Id, int X, int Y, int Width, int Height);

sealed class StartView
{
    const string ClassName = "TimelineDeckLiteStart";
    delegate nint WindowProc(nint hwnd, uint message, nint w, nint l);
    // Windows keeps the pointer for the life of the class.
    static readonly WindowProc Handler = (hwnd, message, w, l) =>
        current is { } view && view.handle == hwnd ? view.Receive(message, w, l) : DefWindowProcW(hwnd, message, w, l);
    static StartView? current;
    static bool registered;

    int height;
    StartToolbar toolbar;
    StartRegion[] regions;
    readonly Action<string> caption;
    (int X, int Y)? drag;
    readonly Action painted;
    nint handle;
    StartRegion? hover, pressed;
    bool shown;

    public List<StartRegion> Clicks { get; } = new();
    public int Wheel { get; private set; }
    public bool Pressing => pressed != null;
    public StartRegion[] Regions => regions;

    public StartView(nint parent, int width, int height, StartToolbar toolbar, Action<string> caption, Action painted)
    {
        this.caption = caption;
        (this.height, this.toolbar, regions, this.painted) = (height, toolbar, toolbar.Regions, painted);
        if (!registered)
        {
            var type = new WindowClass
            {
                Proc = Marshal.GetFunctionPointerForDelegate(Handler), Name = Marshal.StringToHGlobalUni(ClassName),
                Cursor = LoadCursorW(0, 32512), Style = 8 // CS_DBLCLKS
            };
            if (RegisterClassW(in type) == 0) throw new Win32Exception();
            registered = true;
        }
        handle = CreateWindowExW(0, ClassName, null, 0x56000000, 0, 0, width, height, parent, 0, 0, 0);
        if (handle == 0) throw new Win32Exception();
        current = this;
    }

    public void Resize(int width, int height, StartToolbar toolbar)
    {
        (this.height, this.toolbar, regions) = (height, toolbar, toolbar.Regions);
        SetWindowPos(handle, 0, 0, 0, width, height, 0x0014);
        var area = new Area { Right = width, Bottom = height };
        InvalidateRect(handle, in area, false);
    }

    // WebView2 adds its own child above this one. Tiles are raised again by the caller.
    public void Raise() => SetWindowPos(handle, 0, 0, 0, 0, 0, 0x0013);

    public void Click(string id)
    {
        var region = regions.First(r => r.Id == id);
        nint point = (region.Y + region.Height / 2) << 16 | (region.X + region.Width / 2);
        PostMessageW(handle, 0x0201, 1, point);
        PostMessageW(handle, 0x0202, 0, point);
    }

    public void Close()
    {
        if (handle == 0) return;
        DestroyWindow(handle);
        handle = 0;
        current = null;
    }

    StartRegion? Hit(nint point)
    {
        int x = (short)(point & 0xffff), y = (short)(point >> 16 & 0xffff);
        // Later elements are nested in, or stacked above, earlier ones.
        return regions.LastOrDefault(r => x >= r.X && x < r.X + r.Width && y >= r.Y && y < r.Y + r.Height);
    }

    void Point(StartRegion? next)
    {
        if (next == hover) return;
        Redraw(hover);
        hover = next;
        Redraw(hover);
    }

    void Redraw(StartRegion? region)
    {
        if (region == null) return;
        // Nested buttons also affect the search border and shortcut hint.
        if (region.Id is "advanced" or "submit") region = regions[0];
        var area = new Area { Left = region.X, Top = region.Y, Right = region.X + region.Width, Bottom = region.Y + region.Height };
        InvalidateRect(handle, in area, false);
    }

    nint Receive(uint message, nint w, nint l)
    {
        switch (message)
        {
            case 0x000F: // WM_PAINT
                var dc = BeginPaint(handle, out var paint);
                toolbar.Paint(dc, height, hover, pressed, Clicks);
                EndPaint(handle, in paint);
                if (!shown)
                {
                    shown = true;
                    painted();
                }
                return 0;
            case 0x0014: return 1; // WM_ERASEBKGND
            case 0x0200: // WM_MOUSEMOVE
                if (drag is { } start && (w & 1) != 0 &&
                    (Math.Abs((short)l - start.X) >= 4 || Math.Abs((short)(l >> 16) - start.Y) >= 4))
                {
                    ReleaseCapture();
                    caption("drag-window");
                    return 0;
                }
                var track = new Track { Size = Marshal.SizeOf<Track>(), Flags = 2, Window = handle };
                TrackMouseEvent(ref track);
                Point(Hit(l));
                return 0;
            case 0x02A3: Point(null); return 0; // WM_MOUSELEAVE
            case 0x0203: // WM_LBUTTONDBLCLK
            case 0x0201: // WM_LBUTTONDOWN
                pressed = Hit(l);
                if (pressed == null && (short)(l >> 16) < toolbar.BarHeight)
                {
                    if (message == 0x0203) { caption("maximize"); return 0; }
                    drag = ((short)l, (short)(l >> 16));
                }
                SetCapture(handle);
                Redraw(pressed);
                return 0;
            case 0x0202: // WM_LBUTTONUP
                var target = pressed;
                ReleaseCapture();
                pressed = null;
                Redraw(target);
                if (target != null && target == Hit(l))
                {
                    if (target.Id is "minimize" or "maximize" or "close-window") caption(target.Id);
                    else Clicks.Add(target);
                }
                return 0;
            case 0x0215: // WM_CAPTURECHANGED
                drag = null;
                Redraw(pressed);
                pressed = null;
                return 0;
            case 0x020A: Wheel -= (short)(w >> 16 & 0xffff); return 0; // WM_MOUSEWHEEL
            case 0x020E: Wheel += (short)(w >> 16 & 0xffff); return 0; // WM_MOUSEHWHEEL
        }
        return DefWindowProcW(handle, message, w, l);
    }

    [StructLayout(LayoutKind.Sequential)] struct Area { public int Left, Top, Right, Bottom; }
    [StructLayout(LayoutKind.Sequential)] struct Track { public int Size, Flags; public nint Window; public int Hover; }
    [StructLayout(LayoutKind.Sequential)]
    struct PaintInfo { public nint Dc; public int Erase; public Area Area; public int Restore, Update; public long R0, R1, R2, R3; }
    [StructLayout(LayoutKind.Sequential)]
    struct WindowClass
    {
        public uint Style; public nint Proc; public int ClassExtra, WindowExtra;
        public nint Instance, Icon, Cursor, Background, Menu, Name;
    }
    [DllImport("user32.dll", SetLastError = true)] static extern ushort RegisterClassW(in WindowClass type);
    [DllImport("user32.dll", CharSet = CharSet.Unicode, SetLastError = true)]
    static extern nint CreateWindowExW(uint exStyle, string name, string? title, uint style, int x, int y,
        int width, int height, nint parent, nint menu, nint instance, nint param);
    [DllImport("user32.dll")] static extern bool DestroyWindow(nint hwnd);
    [DllImport("user32.dll")] static extern nint DefWindowProcW(nint hwnd, uint message, nint w, nint l);
    [DllImport("user32.dll")] static extern bool PostMessageW(nint hwnd, uint message, nint w, nint l);
    [DllImport("user32.dll")] static extern bool SetWindowPos(nint hwnd, nint after, int x, int y, int width, int height, uint flags);
    [DllImport("user32.dll")] static extern nint LoadCursorW(nint instance, nint name);
    [DllImport("user32.dll")] static extern nint BeginPaint(nint hwnd, out PaintInfo paint);
    [DllImport("user32.dll")] static extern bool EndPaint(nint hwnd, in PaintInfo paint);
    [DllImport("user32.dll")] static extern bool InvalidateRect(nint hwnd, in Area area, bool erase);
    [DllImport("user32.dll")] static extern bool TrackMouseEvent(ref Track track);
    [DllImport("user32.dll")] static extern nint SetCapture(nint hwnd);
    [DllImport("user32.dll")] static extern bool ReleaseCapture();
}
