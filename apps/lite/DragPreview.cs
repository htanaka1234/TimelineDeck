using System.Runtime.InteropServices;
using Windows.Graphics;

namespace TimelineDeck.Lite;

sealed class DragPreview : IDisposable
{
    const uint ToolWindow = 0x80, Layered = 0x80000, Transparent = 0x20, NoActivate = 0x08000000;
    const uint Popup = 0x80000000, NoSize = 1, NoFocus = 0x10;
    public nint Handle { get; private set; }
    (int Width, int Height, int Edge) painted;

    public void Show(RectInt32 physicalOuterBounds)
    {
        var b = physicalOuterBounds;
        if (b.Width <= 0 || b.Height <= 0 || (long)b.Width * b.Height > int.MaxValue / 4) { Hide(); return; }
        if (Handle == 0)
        {
            Handle = CreateWindowExW(ToolWindow | Layered | Transparent | NoActivate, "STATIC", "",
                Popup, b.X, b.Y, 0, 0, 0, 0, 0, 0);
            if (Handle == 0) return;
        }
        // Move the existing surface without reallocating a bitmap on each pointer event.
        if (!SetWindowPos(Handle, -1, b.X, b.Y, 0, 0, NoSize | NoFocus)) { Hide(); return; }
        int edge = Math.Max(1, (int)Math.Round(TileWindow.GetDpiForWindow(Handle) * 3.0 / 96));
        var size = (b.Width, b.Height, edge);
        if (painted != size)
        {
            if (!Paint(b.Width, b.Height, edge)) { Hide(); return; }
            painted = size;
        }
        ShowWindow(Handle, 8); // SW_SHOWNA
    }

    bool Paint(int width, int height, int edge)
    {
        var dc = CreateCompatibleDC(0);
        if (dc == 0) return false;
        var header = new BitmapHeader { Size = 40, Width = width, Height = -height, Planes = 1, Bits = 32 };
        var bitmap = CreateDIBSection(dc, in header, 0, out var pixels, 0, 0);
        try
        {
            if (bitmap == 0) return false;
            // Premultiplied BGRA for Electron's #40a9ff edge and 0x26-alpha interior.
            var border = new int[width];
            Array.Fill(border, unchecked((int)0xff40a9ff));
            var middle = (int[])border.Clone();
            if (width > edge * 2) Array.Fill(middle, 0x260a1926, edge, width - 2 * edge);
            for (int y = 0; y < height; y++)
            {
                var row = y < edge || y >= height - edge ? border : middle;
                Marshal.Copy(row, 0, pixels + (nint)y * width * 4, width);
            }
            var previous = SelectObject(dc, bitmap);
            if (previous == 0) return false;
            var size = new Pair(width, height);
            var origin = new Pair(0, 0);
            uint sourceAlpha = 0x01ff0000;
            const uint UseAlpha = 2;
            bool painted = UpdateLayeredWindow(Handle, 0, 0, in size, dc, in origin, 0, in sourceAlpha, UseAlpha);
            SelectObject(dc, previous);
            return painted;
        }
        finally
        {
            if (bitmap != 0) DeleteObject(bitmap);
            DeleteDC(dc);
        }
    }

    public void Hide()
    {
        if (Handle != 0) ShowWindow(Handle, 0);
    }

    public void Dispose()
    {
        if (Handle == 0) return;
        DestroyWindow(Handle);
        Handle = 0;
        painted = default;
    }

    [StructLayout(LayoutKind.Sequential)]
    struct BitmapHeader
    {
        public uint Size;
        public int Width, Height;
        public ushort Planes, Bits;
        public uint Compression, ImageSize;
        public int XPixelsPerMeter, YPixelsPerMeter;
        public uint ColorsUsed, ColorsImportant;
    }
    [StructLayout(LayoutKind.Sequential)]
    readonly record struct Pair(int X, int Y);

    [DllImport("user32.dll", CharSet = CharSet.Unicode)]
    static extern nint CreateWindowExW(uint exStyle, string name, string title, uint style, int x, int y,
        int width, int height, nint parent, nint menu, nint instance, nint param);
    [DllImport("user32.dll")] static extern bool DestroyWindow(nint hwnd);
    [DllImport("user32.dll")] static extern bool ShowWindow(nint hwnd, int command);
    [DllImport("user32.dll")] static extern bool SetWindowPos(nint hwnd, nint after, int x, int y, int width, int height, uint flags);
    [DllImport("user32.dll")] static extern bool UpdateLayeredWindow(nint hwnd, nint dest, nint point, in Pair size,
        nint source, in Pair origin, uint colorKey, in uint blend, uint flags);
    [DllImport("gdi32.dll")] static extern nint CreateCompatibleDC(nint dc);
    [DllImport("gdi32.dll")] static extern bool DeleteDC(nint dc);
    [DllImport("gdi32.dll")] static extern nint CreateDIBSection(nint dc, in BitmapHeader header, uint usage, out nint pixels, nint section, uint offset);
    [DllImport("gdi32.dll")] static extern nint SelectObject(nint dc, nint obj);
    [DllImport("gdi32.dll")] static extern bool DeleteObject(nint obj);
}
