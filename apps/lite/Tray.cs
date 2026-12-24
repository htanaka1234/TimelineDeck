using Microsoft.UI.Dispatching;
using System.Runtime.CompilerServices;
using System.Runtime.InteropServices;

namespace TimelineDeck.Lite;

sealed class Tray : IDisposable
{
    const uint Callback = 0x8000 + 0x54D;
    const uint Add = 0, Delete = 2, SetVersion = 4;
    const uint Message = 1, Icon = 2, Tip = 4, ShowTip = 128;
    const uint ContextMenu = 0x7B, LeftDoubleClick = 0x203, KeySelect = 0x401;

    // Keep NOTIFYICONDATAW blittable for Native AOT, including the unused balloon fields.
    [InlineArray(128)] struct TipBuffer { ushort first; }
    [InlineArray(256)] struct InfoBuffer { ushort first; }
    [InlineArray(64)] struct TitleBuffer { ushort first; }
    [StructLayout(LayoutKind.Sequential)]
    struct IconData
    {
        public uint Size;
        public nint Window;
        public uint Id, Flags, CallbackMessage;
        public nint IconHandle;
        public TipBuffer Tooltip;
        public uint State, StateMask;
        public InfoBuffer Info;
        public uint Version;
        public TitleBuffer InfoTitle;
        public uint InfoFlags;
        public Guid Guid;
        public nint BalloonIcon;
    }

    public sealed record Item(string Title, Action Click);
    readonly Action restore;
    readonly Func<IEnumerable<Item?>> items;
    readonly WindowProc proc;
    readonly uint taskbarCreated = RegisterWindowMessageW("TaskbarCreated");
    readonly nint ownedIcon;
    IconData data;
    public bool Available { get; private set; }

    public Tray(nint hwnd, Action restore, Func<IEnumerable<Item?>> items)
    {
        this.restore = restore;
        this.items = items;
        proc = Receive;
        if (!SetWindowSubclass(hwnd, proc, 2, 0)) return;
        var file = Path.Combine(AppContext.BaseDirectory, "dist", "app.ico");
        ownedIcon = LoadImageW(0, file, 1, GetSystemMetrics(49), GetSystemMetrics(50), 0x10);
        data = new IconData
        {
            Size = (uint)Unsafe.SizeOf<IconData>(),
            Window = hwnd,
            Id = 1,
            Flags = Message | Icon | Tip | ShowTip,
            CallbackMessage = Callback,
            IconHandle = ownedIcon != 0 ? ownedIcon : LoadIconW(0, 32512)
        };
        const string name = "TimelineDeck Air";
        for (int i = 0; i < name.Length; i++) data.Tooltip[i] = name[i];
        Install();
    }

    void Install()
    {
        Available = Shell_NotifyIconW(Add, in data);
        if (!Available) return;
        data.Version = 4;
        if (Shell_NotifyIconW(SetVersion, in data)) return;
        Shell_NotifyIconW(Delete, in data);
        Available = false;
    }

    nint Receive(nint hwnd, uint msg, nuint wp, nint lp, nuint id, nuint user)
    {
        if (msg == taskbarCreated && msg != 0) Install();
        if (msg != Callback || (lp >> 16 & 0xffff) != data.Id) return DefSubclassProc(hwnd, msg, wp, lp);
        Action? action = (uint)(lp & 0xffff) switch
        {
            LeftDoubleClick or KeySelect => restore,
            ContextMenu => Menu(unchecked((short)wp), unchecked((short)(wp >> 16))),
            _ => null
        };
        if (action != null)
            DispatcherQueue.GetForCurrentThread().TryEnqueue(() => { if (data.Window != 0) action(); });
        return 0;
    }

    Action? Menu(int x, int y)
    {
        var menu = CreatePopupMenu();
        if (menu == 0) return null;
        try
        {
            // TrackPopupMenuEx pumps messages. Keep each label paired with the original deck ID.
            var entries = items().ToArray();
            for (int i = 0; i < entries.Length; i++)
                if (entries[i] is { } entry)
                    AppendMenuW(menu, 0, (nuint)(i + 1), entry.Title.Replace("&", "&&"));
                else AppendMenuW(menu, 0x800, 0, null);
            SetForegroundWindow(data.Window);
            const uint RightButton = 2, ReturnCommand = 0x100;
            var selected = TrackPopupMenuEx(menu, RightButton | ReturnCommand, x, y, data.Window, 0);
            PostMessageW(data.Window, 0, 0, 0);
            return selected > 0 && selected <= entries.Length ? entries[selected - 1]?.Click : null;
        }
        finally { DestroyMenu(menu); }
    }

    public void Dispose()
    {
        if (data.Window == 0) return;
        RemoveWindowSubclass(data.Window, proc, 2);
        if (Available) Shell_NotifyIconW(Delete, in data);
        if (ownedIcon != 0) DestroyIcon(ownedIcon);
        data.Window = 0;
        Available = false;
    }

    delegate nint WindowProc(nint hwnd, uint message, nuint wp, nint lp, nuint id, nuint user);
    [DllImport("comctl32.dll")] static extern bool SetWindowSubclass(nint hwnd, WindowProc proc, nuint id, nuint data);
    [DllImport("comctl32.dll")] static extern bool RemoveWindowSubclass(nint hwnd, WindowProc proc, nuint id);
    [DllImport("comctl32.dll")] static extern nint DefSubclassProc(nint hwnd, uint msg, nuint wp, nint lp);
    [DllImport("shell32.dll")] static extern bool Shell_NotifyIconW(uint message, in IconData data);
    [DllImport("user32.dll", CharSet = CharSet.Unicode)] static extern uint RegisterWindowMessageW(string message);
    [DllImport("user32.dll", CharSet = CharSet.Unicode)] static extern nint LoadImageW(nint instance, string path, uint type, int width, int height, uint flags);
    [DllImport("user32.dll")] static extern nint LoadIconW(nint instance, nint id);
    [DllImport("user32.dll")] static extern int GetSystemMetrics(int index);
    [DllImport("user32.dll")] static extern bool DestroyIcon(nint icon);
    [DllImport("user32.dll")] static extern nint CreatePopupMenu();
    [DllImport("user32.dll", CharSet = CharSet.Unicode)] static extern bool AppendMenuW(nint menu, uint flags, nuint id, string? title);
    [DllImport("user32.dll")] static extern bool SetForegroundWindow(nint hwnd);
    [DllImport("user32.dll")] static extern uint TrackPopupMenuEx(nint menu, uint flags, int x, int y, nint hwnd, nint options);
    [DllImport("user32.dll")] static extern bool PostMessageW(nint hwnd, uint msg, nuint wp, nint lp);
    [DllImport("user32.dll")] static extern bool DestroyMenu(nint menu);
}
