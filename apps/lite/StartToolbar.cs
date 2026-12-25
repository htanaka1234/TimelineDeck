using System.Runtime.InteropServices;

namespace TimelineDeck.Lite;

// Match .topbar in packages/web/src/style.css. Coordinates are CSS pixels
// until the last step, so adjacent edges round to the same physical pixel.
sealed class StartToolbar
{
    readonly int width;
    readonly double scale;
    readonly bool english, light, pinned, compact, narrow;
    readonly StartRegion search, compose, pin, advanced, submit;
    readonly StartRegion? login;
    readonly StartRegion[] buttons;
    readonly bool maximized, searchHint;
    public int BarHeight => Px(narrow && width / scale <= 455 ? 82 : 46);
    public StartRegion[] Regions { get; }

    int Px(double value) => (int)Math.Round(value * scale);
    StartRegion Box(string id, double x, double y, double w, double h) =>
        new(id, Px(x), Px(y), Px(x + w) - Px(x), Px(y + h) - Px(y));

    public StartToolbar(int width, uint dpi, bool english, bool light, bool demo, bool pinned, bool maximized, bool searchHint)
    {
        this.maximized = maximized;
        this.searchHint = searchHint;
        (this.width, this.english, this.light, this.pinned) = (width, english, light, pinned);
        scale = dpi / 96d;
        double view = width / scale;
        compact = view <= 980;
        narrow = view <= 759;
        bool stacked = view <= 455;
        double gap = narrow ? 12 : compact ? 16 : 24;
        double write = narrow ? 32 : english ? 106.47 : 82.27;
        double signIn = narrow ? 32 : english ? 104 : 100.83;
        int buttonWidth = compact ? 32 : 39;
        int controls = buttonWidth * 3 + 6;
        double group = write + gap + 32 + controls + (demo ? signIn + 6 : 0);
        double size = stacked ? view - 16 : narrow ? view - 16 - gap - group : Math.Clamp((view - 16) * .32, 240, 480);
        double left = narrow ? 8 : Math.Max(8, Math.Min((view - size) / 2, view - 8 - group - gap - size));
        double end = left + size;
        double y = stacked ? 43 : 7;
        double button = english ? 62.28 : 48;
        search = Box("focus", left, y, size, 32);
        advanced = Box("advanced", end - button - 39, y, 32, 32);
        submit = Box("submit", end - button - 4, y + 3, button, 26);
        compose = Box("compose", stacked ? 8 : end + gap, 7, write, 32);
        pin = Box("pin", view - 40 - controls, 7, 32, 32);
        if (demo) login = Box("login", view - 46 - signIn - controls, 7, signIn, 32);
        buttons = new[] { "minimize", "maximize", "close-window" }
            .Select((id, i) => Box(id, view - 8 - (3 - i) * buttonWidth, 7, buttonWidth, 32)).ToArray();
        Regions = login == null ? [search, advanced, submit, compose, pin, ..buttons] : [search, advanced, submit, compose, pin, login, ..buttons];
    }

    public void Paint(nint dc, int height, StartRegion? hover, StartRegion? pressed, List<StartRegion> clicks)
    {
        // Colors below are RGB, GDI uses COLORREF.
        // The transparent part of the React bar shows WebView2's default
        // background. Controls use the glass color composited over it.
        int bg = light ? 0xf8f9fb : 0x0e1115, text = light ? 0x121a26 : 0xeef3f8;
        int muted = light ? 0x292f3b : 0xd8dde2, line = light ? 0xcfd1d5 : 0x36393e;
        int accent = light ? 0x0879ce : 0x40a9ff, over = light ? 0xf0f2f5 : 0x171a1e;
        bool Active(StartRegion r) => pressed == r || clicks.Contains(r);
        bool Hot(StartRegion r) => hover == r || Active(r);
        int saved = SaveDC(dc);
        SelectObject(dc, GetStockObject(8)); // NULL_PEN
        var brush = GetStockObject(18); // DC_BRUSH
        SelectObject(dc, brush);
        SetBkMode(dc, 1);
        int barHeight = search.Y + search.Height + Px(7);
        var bar = new Rect(0, 0, width, barHeight);
        var body = new Rect(0, barHeight, width, height);
        SetDCBrushColor(dc, light ? 0xffffff : 0x121212);
        FillRect(dc, in bar, brush);
        SetDCBrushColor(dc, Bgr(light ? 0xf4f6f9 : 0x0e1218));
        FillRect(dc, in body, brush);

        void Panel(StartRegion r, int radius, int fill, int border = -1)
        {
            void Round(int inset, int color)
            {
                int d = 2 * (Px(radius) - inset);
                SetDCBrushColor(dc, Bgr(color));
                // GDI excludes the last row and column with a null pen.
                RoundRect(dc, r.X + inset, r.Y + inset, r.X + r.Width - inset + 1, r.Y + r.Height - inset + 1, d, d);
            }
            if (border >= 0) Round(0, border);
            Round(border < 0 ? 0 : (int)scale, fill);
        }
        void Label(StartRegion r, string value, int size, int color, int offset = 0, bool bold = false, bool key = false)
        {
            var face = key || english ? (bold ? "Segoe UI Semibold" : "Segoe UI") : "Meiryo UI";
            var font = CreateFontW(-Px(size), 0, 0, 0, bold ? (english ? 600 : 700) : 400, 0, 0, 0, 1, 0, 0, 5, 0, face);
            var old = SelectObject(dc, font);
            SetTextColor(dc, Bgr(color));
            var rect = new Rect(r.X + Px(offset), r.Y, r.X + r.Width, r.Y + r.Height);
            DrawTextW(dc, value, -1, ref rect, offset == 0 ? 0x25 : 0x24);
            SelectObject(dc, old);
            DeleteObject(font);
        }
        bool focus = Active(search) || Active(submit);
        Panel(search, 10, bg, focus ? accent : hover == search || hover == advanced || hover == submit ? muted : line);
        Icon(dc, search, 10, muted, bg);
        Label(search, english ? "Search X" : "X を検索", 14, muted, 29);
        if (searchHint && !compact && !focus)
        {
            var key = new StartRegion("", advanced.X - Px(46), Px(12), Px(43), Px(22));
            Panel(key, 5, over, line);
            Label(key, "Ctrl K", 12, muted, key: true);
        }
        if (Hot(advanced)) Panel(advanced, 8, over);
        Icon(dc, advanced, 8, Hot(advanced) ? text : muted, Hot(advanced) ? over : bg);
        Panel(submit, 7, Hot(submit) ? 0x0669bc : light ? 0xe5f0fa : 0x102435);
        Label(submit, english ? "Search" : "検索", 14, Hot(submit) ? 0xffffff : accent, bold: true);

        int blue = Hot(compose) ? 0x0775d0 : light ? 0x3686c9 : 0x08589b;
        Panel(compose, 8, blue);
        Icon(dc, compose, narrow ? 8 : 14, 0xffffff, blue);
        if (!narrow) Label(compose, english ? "Compose" : "ポスト", 13, 0xffffff, 37, true);
        bool selected = maximized || pinned ^ (pressed == pin) ^ (clicks.Count(c => c == pin) % 2 != 0);
        int tint = selected ? (light ? 0xb9d7ef : 0x1b3852) : Hot(pin) ? over : bg;
        Panel(pin, 8, tint, selected ? accent : line);
        Icon(dc, pin, 8, selected || Hot(pin) ? text : muted, tint);
        if (login != null)
        {
            if (!narrow)
            {
                var flag = Box("", 8, 12, english ? 46 : 33, 22);
                Panel(flag, 8, bg, line);
                Label(flag, english ? "Demo" : "デモ", 12, muted);
            }
            int fill = Hot(login) ? over : bg;
            Panel(login, 8, fill, line);
            Icon(dc, login, 8, text, fill);
            if (!narrow) Label(login, english ? "Sign in to X" : "X にログイン", 13, text, 31);
        }
        Panel(buttons[0] with { Width = buttons.Sum(b => b.Width) }, 8, bg, line);
        foreach (var b in buttons)
        {
            bool close = Hot(b) && b.Id == "close-window";
            int fill = close ? 0xd52d43 : Hot(b) ? over : bg;
            if (Hot(b)) Panel(b, 8, fill);
            Icon(dc, b, -1, close ? 0xffffff : muted, fill);
        }
        RestoreDC(dc, saved);
    }

    static int Bgr(int rgb) => (rgb & 255) << 16 | (rgb & 0xff00) | rgb >> 16;

    // Round strokes on the same 24-unit grid as the shell icons. Only
    // rasterize the small glyphs, never read back the window surface.
    void Icon(nint dc, StartRegion r, int offset, int ink, int paper)
    {
        int size = Px(16);
        Span<int> pixels = stackalloc int[size * size];
        double unit = size / 24d;
        for (int j = 0; j < size; j++)
        for (int i = 0; i < size; i++)
        {
            double x = (i + .5) / unit, y = (j + .5) / unit;
            double distance = 24;
            void Stroke(double a, double b, double c, double d)
            {
                double dx = c - a, dy = d - b;
                double t = Math.Clamp(((x - a) * dx + (y - b) * dy) / (dx * dx + dy * dy), 0, 1);
                double u = x - a - dx * t, v = y - b - dy * t;
                distance = Math.Min(distance, Math.Sqrt(u * u + v * v));
            }
            void Circle(double a, double b, double radius) =>
                distance = Math.Abs(Math.Sqrt((x - a) * (x - a) + (y - b) * (y - b)) - radius);
            switch (r.Id)
            {
                case "minimize": Stroke(5, 12, 19, 12); break;
                case "maximize":
                    double a = maximized ? 9 : 5;
                    Stroke(a, a, 19, a); Stroke(19, a, 19, 19); Stroke(19, 19, a, 19); Stroke(a, 19, a, a);
                    if (maximized) { Stroke(6, 15, 5, 15); Stroke(5, 15, 5, 5); Stroke(5, 5, 15, 5); Stroke(15, 5, 15, 6); }
                    break;
                case "close-window": Stroke(6, 6, 18, 18); Stroke(6, 18, 18, 6); break;
                case "focus":
                    Circle(11, 11, 8); Stroke(16.66, 16.66, 21, 21);
                    break;
                case "advanced":
                    Stroke(3, 5, 10, 5); Stroke(14, 3, 14, 7); Stroke(14, 5, 21, 5);
                    Stroke(3, 12, 8, 12); Stroke(8, 10, 8, 14); Stroke(12, 12, 21, 12);
                    Stroke(3, 19, 12, 19); Stroke(16, 17, 16, 21); Stroke(16, 19, 21, 19);
                    break;
                case "compose":
                    if (x >= y + 8) Circle(16, 8, 6);
                    Stroke(5, 19, 5, 11); Stroke(5, 11, 11.76, 3.76);
                    Stroke(5, 19, 13, 19); Stroke(13, 19, 20.24, 12.24);
                    Stroke(2, 22, 16, 8); Stroke(9, 15, 17.5, 15);
                    break;
                case "pin":
                    Stroke(8, 2, 16, 2); Stroke(6, 4, 8, 2); Stroke(16, 2, 18, 4);
                    Stroke(6, 4, 9, 7); Stroke(18, 4, 15, 7);
                    Stroke(9, 7, 9, 12); Stroke(15, 7, 15, 12);
                    Stroke(9, 12, 5, 15); Stroke(15, 12, 19, 15);
                    Stroke(5, 15, 5, 17); Stroke(19, 15, 19, 17);
                    Stroke(5, 17, 19, 17); Stroke(12, 17, 12, 22);
                    break;
                case "login":
                    Stroke(3, 12, 15, 12); Stroke(10, 7, 15, 12); Stroke(10, 17, 15, 12);
                    Stroke(15, 3, 21, 3); Stroke(21, 3, 21, 21); Stroke(21, 21, 15, 21);
                    break;
            }
            double opacity = Math.Clamp(.5 + (1 - distance) * unit, 0, 1);
            int Mix(int shift)
            {
                int a = paper >> shift & 255, b = ink >> shift & 255;
                return (int)Math.Round(a + opacity * (b - a));
            }
            pixels[j * size + i] = opacity == 0 ? paper : (Mix(16) << 16) | (Mix(8) << 8) | Mix(0);
        }
        // Send the glyph in one call. A GDI call per pixel flushes drawing
        // repeatedly on the same thread that pumps WebView2 callbacks.
        var header = new BitmapHeader { Size = 40, Width = size, Height = -size, Planes = 1, Bits = 32 };
        SetDIBitsToDevice(dc, r.X + (offset < 0 ? (r.Width - size) / 2 : Px(offset)), r.Y + Px(8), size, size, 0, 0, 0, size, ref pixels[0], in header, 0);
    }

    [StructLayout(LayoutKind.Sequential)]
    struct BitmapHeader
    {
        public int Size, Width, Height;
        public ushort Planes, Bits;
        public int Compression, ImageSize, XResolution, YResolution, Colors, Important;
    }
    [DllImport("gdi32.dll")]
    static extern int SetDIBitsToDevice(nint dc, int x, int y, int width, int height, int sx, int sy,
        int start, int lines, ref int pixels, in BitmapHeader info, int usage);
    [DllImport("gdi32.dll")] static extern int SaveDC(nint dc);
    [DllImport("gdi32.dll")] static extern bool RestoreDC(nint dc, int saved);
    [DllImport("gdi32.dll")] static extern nint GetStockObject(int id);
    [DllImport("gdi32.dll")] static extern int SetDCBrushColor(nint dc, int color);
    [DllImport("gdi32.dll")] static extern bool RoundRect(nint dc, int x, int y, int right, int bottom, int w, int h);

    [StructLayout(LayoutKind.Sequential)]
    struct Rect(int left, int top, int right, int bottom)
    {
        public int Left = left, Top = top, Right = right, Bottom = bottom;
    }
    [DllImport("user32.dll")] static extern int FillRect(nint dc, in Rect area, nint brush);
    [DllImport("user32.dll", CharSet = CharSet.Unicode)] static extern int DrawTextW(nint dc, string text, int count, ref Rect area, int format);
    [DllImport("gdi32.dll")] static extern nint SelectObject(nint dc, nint obj);
    [DllImport("gdi32.dll")] static extern bool DeleteObject(nint obj);
    [DllImport("gdi32.dll")] static extern int SetBkMode(nint dc, int mode);
    [DllImport("gdi32.dll")] static extern int SetTextColor(nint dc, int color);
    [DllImport("gdi32.dll", CharSet = CharSet.Unicode)]
    static extern nint CreateFontW(int height, int width, int angle, int orientation, int weight, uint italic,
        uint underline, uint strike, uint charset, uint precision, uint clip, uint quality, uint pitch, string face);
}
