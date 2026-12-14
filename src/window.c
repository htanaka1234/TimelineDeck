#define WIN32_LEAN_AND_MEAN
#include <windows.h>
#include <commctrl.h>
#include <dwmapi.h>
#include <imm.h>

// Let Electron move the window on its own UI stack. Only override the
// requested size for this move, leaving any later DPI change to Windows.
static LRESULT CALLBACK captionMove(HWND hwnd, UINT message, WPARAM w, LPARAM l,
                                    UINT_PTR id, DWORD_PTR size) {
    if (message == WM_WINDOWPOSCHANGING) {
        RemoveWindowSubclass(hwnd, captionMove, id);
        WINDOWPOS *pos = (WINDOWPOS *)l;
        if (!size) {
            pos->flags |= SWP_NOSIZE;
        } else {
            pos->cx = (int)(size >> 32);
            pos->cy = (int)(size & 0xffffffff);
            pos->flags &= ~SWP_NOSIZE;
        }
    }
    return DefSubclassProc(hwnd, message, w, l);
}

__declspec(dllexport) void BeginCaptionMove(HWND hwnd, UINT width, UINT height) {
    SetWindowSubclass(hwnd, captionMove, 1, ((DWORD_PTR)width << 32) | height);
}

__declspec(dllexport) void EndCaptionMove(HWND hwnd) {
    // No message is sent if the destination already matches.
    RemoveWindowSubclass(hwnd, captionMove, 1);
}

// Electron activates its hidden notification host before showing a menu.
// Never change the shared input context or disable text input on deck windows.
static BOOL CALLBACK findTray(HWND hwnd, LPARAM unused) {
    (void)unused;
    WCHAR name[80];
    if (GetClassNameW(hwnd, name, ARRAYSIZE(name)) &&
        !lstrcmpW(name, L"Electron_NotifyIconHostWindow")) {
        ImmAssociateContext(hwnd, NULL);
        return FALSE;
    }
    return TRUE;
}

__declspec(dllexport) void DetachTrayIME(void) {
    EnumThreadWindows(GetCurrentThreadId(), findTray, 0);
}

// WM_MOUSEACTIVATE runs before Windows changes the z-order. Electron's
// hookWindowMessage can observe it, but cannot return MA_ACTIVATEANDEAT.
__declspec(dllexport) BOOL BehindWindow(HWND target) {
    if (!IsWindowVisible(target) || IsIconic(target)) return FALSE;
    const HWND foreground = GetForegroundWindow();
    if (foreground == target) return FALSE;
    const BOOL pinned = (GetWindowLongW(target, GWL_EXSTYLE) & WS_EX_TOPMOST) != 0;
    HWND above = target;
    // Ignore shell surfaces, transient overlays and other virtual desktops.
    for (int i = 0; i < 4096; ++i) {
        above = GetWindow(above, GW_HWNDPREV);
        if (!above || above == target) break;
        if (!IsWindowVisible(above) || IsIconic(above)) continue;
        LONG style = GetWindowLongW(above, GWL_EXSTYLE);
        const BOOL abovePinned = (style & WS_EX_TOPMOST) != 0;
        if (abovePinned != pinned) continue;
        if (style & (WS_EX_NOACTIVATE | WS_EX_TRANSPARENT)) continue;
        // Task Manager can stay above an activated topmost deck. Preserve
        // ordering between our own windows, but only guard against another
        // pinned application while it actually has foreground focus.
        if (pinned && above != foreground) {
            DWORD process = 0;
            GetWindowThreadProcessId(above, &process);
            if (process != GetCurrentProcessId()) continue;
        }
        RECT rect;
        if (!GetWindowRect(above, &rect) || IsRectEmpty(&rect)) continue;
        DWORD cloaked = 0;
        if (SUCCEEDED(DwmGetWindowAttribute(above, DWMWA_CLOAKED, &cloaked, sizeof(cloaked))) && cloaked) continue;
        WCHAR name[80];
        if (GetClassNameW(above, name, ARRAYSIZE(name)) &&
            (!lstrcmpW(name, L"Shell_TrayWnd") || !lstrcmpW(name, L"Shell_SecondaryTrayWnd") ||
             ((style & WS_EX_TOOLWINDOW) && !lstrcmpW(name, L"XamlExplorerHostIslandWindow")) ||
             !lstrcmpW(name, L"Progman") || !lstrcmpW(name, L"WorkerW") || !lstrcmpW(name, L"#32768"))) continue;
        return TRUE;
    }
    return FALSE;
}

static BOOL CALLBACK watchChild(HWND child, LPARAM unused);

static UINT query;
static const WCHAR consume[] = L"TimelineDeck.ConsumeActivation";

// Ask the deck synchronously so only the currently exposed page is protected.
// No view pointers or copies of the layout are retained by the native window.
__declspec(dllexport) void ConsumeActivation(HWND root) {
    SetPropW(root, consume, (HANDLE)1);
}

static BOOL pageClick(HWND root) {
    POINT pt;
    if (!GetCursorPos(&pt) || !ScreenToClient(root, &pt)) return FALSE;
    const UINT dpi = GetDpiForWindow(root);
    if (!dpi) return FALSE;
    SendMessageW(root, query, MulDiv(pt.x, 96, dpi), MulDiv(pt.y, 96, dpi));
    return RemovePropW(root, consume) != NULL;
}

static LRESULT CALLBACK activation(HWND hwnd, UINT message, WPARAM w, LPARAM l,
                                   UINT_PTR id, DWORD_PTR data) {
    (void)data;
    if (message == WM_MOUSEACTIVATE) {
        UINT button = HIWORD(l);
        HWND root = GetAncestor(hwnd, GA_ROOT);
        if ((button == WM_LBUTTONDOWN || button == WM_LBUTTONDBLCLK) &&
            LOWORD(l) == HTCLIENT && BehindWindow(root) && pageClick(root))
            return MA_ACTIVATEANDEAT;
    }
    if (message == WM_PARENTNOTIFY && LOWORD(w) == WM_CREATE) watchChild((HWND)l, 0);
    if (message == WM_NCDESTROY) RemoveWindowSubclass(hwnd, activation, id);
    return DefSubclassProc(hwnd, message, w, l);
}

// Chromium can answer WM_MOUSEACTIVATE itself. Its child HWNDs can also
// change parents when a saved timeline returns to a newly created deck.
static BOOL CALLBACK watchChild(HWND child, LPARAM unused) {
    (void)unused;
    if (GetWindowThreadProcessId(child, NULL) == GetCurrentThreadId())
        SetWindowSubclass(child, activation, 1, 0);
    return TRUE;
}

__declspec(dllexport) UINT WatchActivation(HWND hwnd) {
    if (!query) query = RegisterWindowMessageW(L"TimelineDeck.QueryPageClick");
    if (!query || !SetWindowSubclass(hwnd, activation, 1, 0)) return 0;
    EnumChildWindows(hwnd, watchChild, 0);
    return query;
}
