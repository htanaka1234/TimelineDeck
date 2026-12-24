using System.Runtime.InteropServices;

namespace TimelineDeck.Lite;

sealed partial class Program
{
    static bool SystemDark
    {
        get
        {
            try
            {
                return Microsoft.Win32.Registry.GetValue(
                    @"HKEY_CURRENT_USER\Software\Microsoft\Windows\CurrentVersion\Themes\Personalize",
                    "AppsUseLightTheme", 1) is 0;
            }
            catch (Exception ex) when (ex is IOException or UnauthorizedAccessException or System.Security.SecurityException)
            {
                return false;
            }
        }
    }

    const uint PowerBroadcast = 0x0218;
    const uint SettingChange = 0x8013;
    static readonly Guid SessionDisplayStatus = new("2b84c20e-ad23-4ddf-93db-05ffbd7efca5");

    internal delegate nint WindowProc(nint hwnd, uint message, nuint wParam, nint lParam, nuint id, nuint data);
    [DllImport("comctl32.dll")] internal static extern bool SetWindowSubclass(nint hwnd, WindowProc proc, nuint id, nuint data);
    [DllImport("comctl32.dll")] internal static extern bool RemoveWindowSubclass(nint hwnd, WindowProc proc, nuint id);
    [DllImport("comctl32.dll")] static extern nint DefSubclassProc(nint hwnd, uint message, nuint wParam, nint lParam);
    [DllImport("user32.dll")] static extern nint RegisterPowerSettingNotification(nint hwnd, in Guid setting, uint flags);
    [DllImport("user32.dll")] static extern bool UnregisterPowerSettingNotification(nint registration);

    const uint SessionChange = 0x02B1;
    bool sessionLocked, sleeping;
    [DllImport("wtsapi32.dll")] static extern bool WTSRegisterSessionNotification(nint hwnd, uint flags);
    [DllImport("wtsapi32.dll")] static extern bool WTSUnRegisterSessionNotification(nint hwnd);

    [DllImport("user32.dll")] static extern bool GetClientRect(nint hwnd, out ScreenRect rect);
    [DllImport("gdi32.dll")] static extern bool PatBlt(nint dc, int x, int y, int width, int height, uint operation);
    [StructLayout(LayoutKind.Sequential)]
    readonly record struct BlurBehind(uint Flags, int Enable, nint Region, int Transition);
    [DllImport("dwmapi.dll")] static extern int DwmEnableBlurBehindWindow(nint hwnd, in BlurBehind blur);
    [DllImport("gdi32.dll")] static extern nint CreateRectRgn(int left, int top, int right, int bottom);
    [DllImport("gdi32.dll")] static extern bool DeleteObject(nint obj);

    void EnableShellTransparency()
    {
        // Keep the blur region outside the client so DWM only composites the shell's alpha.
        var region = CreateRectRgn(-1, -1, 0, 0);
        if (region == 0) return;
        const uint enable = 1, blurRegion = 2;
        var blur = new BlurBehind(enable | blurRegion, 1, region, 0);
        int result = DwmEnableBlurBehindWindow(Handle, in blur);
        DeleteObject(region);
        if (result == 0) ui.DefaultBackgroundColor = default;
    }

    void WatchDisplay()
    {
        var hwnd = Handle;
        WindowProc proc = DisplayMessage;
        if (!SetWindowSubclass(hwnd, proc, 1, 0)) throw new InvalidOperationException("Cannot watch display messages");
        // Test windows receive synthetic messages only.
        nint registration = 0;
        bool subscribed = false;
        if (!perf && !fixtures && !StorageTest && !AccountTest)
        {
            subscribed = WTSRegisterSessionNotification(hwnd, 0);
            if (!subscribed) Console.Error.WriteLine("Session notification registration failed");
            registration = RegisterPowerSettingNotification(hwnd, in SessionDisplayStatus, 0);
            if (registration == 0) Console.Error.WriteLine("Display power notification registration failed");
        }
        window.Destroying += (_, _) =>
        {
            if (subscribed) WTSUnRegisterSessionNotification(hwnd);
            if (registration != 0) UnregisterPowerSettingNotification(registration);
            RemoveWindowSubclass(hwnd, proc, 1);
        };
    }

    nint DisplayMessage(nint hwnd, uint message, nuint wParam, nint lParam, nuint id, nuint data)
    {
        // WM_SIZE / SIZE_MINIMIZED also covers Windows shortcuts and the taskbar.
        if (message == 0x0005 && wParam == 1 && panel == null && !closed)
            Microsoft.UI.Dispatching.DispatcherQueue.GetForCurrentThread().TryEnqueue(ParkMinimizedDeck);
        const uint eraseBackground = 0x0014, blackness = 0x00000042;
        if (message == eraseBackground && GetClientRect(hwnd, out var client))
        {
            // Clear all channels, including alpha, behind the transparent shell.
            PatBlt((nint)wParam, 0, 0, client.Right, client.Bottom, blackness);
            return 1;
        }
        if (message == 0x0024 && panel != null && lParam != 0) // WM_GETMINMAXINFO
        {
            DefSubclassProc(hwnd, message, wParam, lParam);
            var scale = TileWindow.GetDpiForWindow(hwnd) / 96.0;
            Marshal.WriteInt32(lParam, 24, (int)((PanelMode == "settings" ? 680 : 480) * scale));
            Marshal.WriteInt32(lParam, 28, (int)(360 * scale));
            return 0;
        }
        // WM_NCCALCSIZE: use the title area for the client. On maximize the
        // resize frame lies outside the work area, so keep its full inset.
        if (message == 0x0083 && lParam != 0 && (GetWindowLongW(hwnd, -16) & 0x00040000) != 0) // WS_THICKFRAME
        {
            int left = Marshal.ReadInt32(lParam), top = Marshal.ReadInt32(lParam, 4);
            DefSubclassProc(hwnd, message, wParam, lParam);
            int border = Marshal.ReadInt32(lParam) - left;
            bool zoomed = (GetWindowLongW(hwnd, -16) & 0x01000000) != 0;
            Marshal.WriteInt32(lParam, 4, top + (zoomed ? Math.Max(0, border) : 1));
            return 0;
        }
        if (!closed && message == 0x7e) FitWindow(); // WM_DISPLAYCHANGE
        if (!closed && Shell != null && message == 0x001A) // WM_SETTINGCHANGE
            Emit("signal", new Signal("", "theme", SystemDark ? "dark" : "light"));
        if (!closed && message == SessionChange && wParam is 7 or 8) // WTS_SESSION_LOCK / UNLOCK
        {
            sessionLocked = wParam == 7;
            SetVisible(windowVisible);
        }
        else if (!closed && message == PowerBroadcast && wParam is 4 or 7 or 18) // suspend / resume / automatic resume
        {
            sleeping = wParam == 4;
            SetVisible(windowVisible);
        }
        else if (!closed && message == PowerBroadcast && wParam == SettingChange && lParam != 0 &&
            Marshal.PtrToStructure<Guid>(lParam) == SessionDisplayStatus && Marshal.ReadInt32(lParam, 16) == 4)
        {
            int status = Marshal.ReadInt32(lParam, 20);
            if (status is 0 or 1 or 2)
            {
                // Dimmed is still on. An on notification cannot override minimization.
                displayOff = status == 0;
                SetVisible(windowVisible);
            }
        }
        return DefSubclassProc(hwnd, message, wParam, lParam);
    }
}
