#define WIN32_LEAN_AND_MEAN
#include <windows.h>
#include <commctrl.h>
#include <dwmapi.h>

// WM_MOUSEACTIVATE runs before Windows changes the z-order. Electron's
// hookWindowMessage can observe it, but cannot return MA_ACTIVATEANDEAT.
static BOOL behindWindow(HWND target) {
    const BOOL pinned = (GetWindowLongW(target, GWL_EXSTYLE) & WS_EX_TOPMOST) != 0;
    HWND above = target;
    // Ignore shell surfaces, transient overlays and other virtual desktops.
    for (int i = 0; i < 4096; ++i) {
        above = GetWindow(above, GW_HWNDPREV);
        if (!above || above == target) break;
        if (!IsWindowVisible(above) || IsIconic(above)) continue;
        LONG style = GetWindowLongW(above, GWL_EXSTYLE);
        if (!pinned && (style & WS_EX_TOPMOST)) continue;
        if (style & (WS_EX_NOACTIVATE | WS_EX_TRANSPARENT)) continue;
        RECT rect;
        if (!GetWindowRect(above, &rect) || IsRectEmpty(&rect)) continue;
        DWORD cloaked = 0;
        if (SUCCEEDED(DwmGetWindowAttribute(above, DWMWA_CLOAKED, &cloaked, sizeof(cloaked))) && cloaked) continue;
        WCHAR name[80];
        if (GetClassNameW(above, name, ARRAYSIZE(name)) &&
            (!lstrcmpW(name, L"Shell_TrayWnd") || !lstrcmpW(name, L"Shell_SecondaryTrayWnd") ||
             !lstrcmpW(name, L"Progman") || !lstrcmpW(name, L"WorkerW") || !lstrcmpW(name, L"#32768"))) continue;
        return TRUE;
    }
    return FALSE;
}

static BOOL CALLBACK watchChild(HWND child, LPARAM unused);

static LRESULT CALLBACK activation(HWND hwnd, UINT message, WPARAM w, LPARAM l,
                                   UINT_PTR id, DWORD_PTR data) {
    (void)data;
    if (message == WM_MOUSEACTIVATE) {
        UINT button = HIWORD(l);
        if ((button == WM_LBUTTONDOWN || button == WM_LBUTTONDBLCLK ||
             button == WM_NCLBUTTONDOWN || button == WM_NCLBUTTONDBLCLK) &&
            behindWindow(GetAncestor(hwnd, GA_ROOT)))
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

__declspec(dllexport) BOOL WatchActivation(HWND hwnd) {
    if (!SetWindowSubclass(hwnd, activation, 1, 0)) return FALSE;
    EnumChildWindows(hwnd, watchChild, 0);
    return TRUE;
}
