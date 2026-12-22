using System.ComponentModel;
using System.Runtime.InteropServices;

namespace TimelineDeck.Lite;

// Physical pixels in the client area. Id is the control's identity in the shell document.
sealed record StartRegion(string Id, int X, int Y, int Width, int Height);

// The fixed UI as it looked at the last launch. It paints and takes input while
// WebView2 starts, then hands the collected input to the real controls.
sealed class StartView
{
    const string ClassName = "TimelineDeckLiteStart";
    delegate nint WindowProc(nint hwnd, uint message, nint w, nint l);
    // Windows keeps the pointer for the life of the class.
    static readonly WindowProc Handler = (hwnd, message, w, l) =>
        current is { } view && view.handle == hwnd ? view.Receive(message, w, l) : DefWindowProcW(hwnd, message, w, l);
    static StartView? current;
    static bool registered;

    readonly int width, height;
    readonly Task<byte[]> pixels;
    readonly StartRegion[] regions;
    readonly Action painted;
    nint handle;
    StartRegion? hover, pressed;
    bool shown;

    public List<StartRegion> Clicks { get; } = new();
    public int Wheel { get; private set; }
    public bool Pressing => pressed != null;

    public StartView(nint parent, int width, int height, Task<byte[]> pixels, StartRegion[] regions, Action painted)
    {
        (this.width, this.height, this.pixels, this.regions, this.painted) = (width, height, pixels, regions, painted);
        if (!registered)
        {
            var type = new WindowClass
            {
                Proc = Marshal.GetFunctionPointerForDelegate(Handler), Name = Marshal.StringToHGlobalUni(ClassName),
                Cursor = LoadCursorW(0, 32512)
            };
            if (RegisterClassW(in type) == 0) throw new Win32Exception();
            registered = true;
        }
        handle = CreateWindowExW(0, ClassName, null, 0x56000000, 0, 0, width, height, parent, 0, 0, 0);
        if (handle == 0) throw new Win32Exception();
        current = this;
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
        var area = new Area { Left = region.X, Top = region.Y, Right = region.X + region.Width, Bottom = region.Y + region.Height };
        InvalidateRect(handle, in area, false);
    }

    nint Receive(uint message, nint w, nint l)
    {
        switch (message)
        {
            case 0x000F: // WM_PAINT
                var dc = BeginPaint(handle, out var paint);
                Paint(dc);
                EndPaint(handle, in paint);
                if (!shown)
                {
                    shown = true;
                    painted();
                }
                return 0;
            case 0x0014: return 1; // WM_ERASEBKGND
            case 0x0200: // WM_MOUSEMOVE
                var track = new Track { Size = Marshal.SizeOf<Track>(), Flags = 2, Window = handle };
                TrackMouseEvent(ref track);
                Point(Hit(l));
                return 0;
            case 0x02A3: Point(null); return 0; // WM_MOUSELEAVE
            case 0x0201: // WM_LBUTTONDOWN
                pressed = Hit(l);
                SetCapture(handle);
                Redraw(pressed);
                return 0;
            case 0x0202: // WM_LBUTTONUP
                var target = pressed;
                ReleaseCapture();
                pressed = null;
                Redraw(target);
                if (target != null && target == Hit(l)) Clicks.Add(target);
                return 0;
            case 0x0215: // WM_CAPTURECHANGED
                Redraw(pressed);
                pressed = null;
                return 0;
            case 0x020A: Wheel -= (short)(w >> 16 & 0xffff); return 0; // WM_MOUSEWHEEL
            case 0x020E: Wheel += (short)(w >> 16 & 0xffff); return 0; // WM_MOUSEHWHEEL
        }
        return DefWindowProcW(handle, message, w, l);
    }

    void Paint(nint dc)
    {
        var data = pixels.GetAwaiter().GetResult();
        Draw(dc, data, 0, 0, width, height);
        if (hover != null) Tint(dc, data, hover, 20);
        if (pressed != null) Tint(dc, data, pressed, 44);
        foreach (var click in Clicks) Tint(dc, data, click, 32);
    }

    void Tint(nint dc, byte[] data, StartRegion r, int amount)
    {
        int left = Math.Max(0, r.X), top = Math.Max(0, r.Y);
        int w = Math.Min(width, r.X + r.Width) - left, h = Math.Min(height, r.Y + r.Height) - top;
        if (w <= 0 || h <= 0) return;
        var part = new byte[w * h * 4];
        for (int y = 0; y < h; y++) Array.Copy(data, ((top + y) * width + left) * 4, part, y * w * 4, w * 4);
        int to = part[0] + part[1] + part[2] < 384 ? 255 : 0;
        for (int i = 0; i < part.Length; i++) part[i] = (byte)(part[i] + (to - part[i]) * amount / 255);
        Draw(dc, part, left, top, w, h);
    }

    static void Draw(nint dc, byte[] data, int x, int y, int w, int h)
    {
        var info = new BitmapHeader { Size = 40, Width = w, Height = -h, Planes = 1, Bits = 32 };
        SetDIBitsToDevice(dc, x, y, (uint)w, (uint)h, 0, 0, 0, (uint)h, data, in info, 0);
    }

    [StructLayout(LayoutKind.Sequential)] struct Area { public int Left, Top, Right, Bottom; }
    [StructLayout(LayoutKind.Sequential)] struct Track { public int Size, Flags; public nint Window; public int Hover; }
    [StructLayout(LayoutKind.Sequential)]
    struct PaintInfo { public nint Dc; public int Erase; public Area Area; public int Restore, Update; public long R0, R1, R2, R3; }
    [StructLayout(LayoutKind.Sequential)]
    struct BitmapHeader
    {
        public int Size, Width, Height; public short Planes, Bits;
        public int Compression, ImageSize, XPixels, YPixels, Used, Important;
    }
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
    [DllImport("gdi32.dll")]
    static extern int SetDIBitsToDevice(nint dc, int x, int y, uint width, uint height, int sourceX, int sourceY,
        uint start, uint lines, byte[] bits, in BitmapHeader info, uint usage);
}
