#define WIN32_LEAN_AND_MEAN
#include <windows.h>
#include <commctrl.h>
#include <dwmapi.h>
#include <imm.h>
#pragma comment(lib, "dwmapi.lib")

// Let Electron move the window on its own UI stack. Only override the
// requested size for this move, leaving any later DPI change to Windows.
static LRESULT CALLBACK captionMove(HWND hwnd, UINT message, WPARAM w, LPARAM l,
                                    UINT_PTR id, DWORD_PTR size) {
    if (message == WM_WINDOWPOSCHANGING) {
        RemoveWindowSubclass(hwnd, captionMove, id);
        WINDOWPOS *pos = (WINDOWPOS *)l;
        pos->cx = (int)(size >> 32);
        pos->cy = (int)(size & 0xffffffff);
        pos->flags &= ~SWP_NOSIZE;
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

// Electron consumes some non-client actions for transparent windows. Let
// Windows own the move/resize loop so shell Snap can participate.
static LRESULT CALLBACK standardWindow(HWND hwnd, UINT message, WPARAM w, LPARAM l,
                                       UINT_PTR id, DWORD_PTR data) {
    (void)data;
    switch (message) {
    case WM_NCLBUTTONDOWN:
    case WM_NCLBUTTONDBLCLK:
        if (w == HTCAPTION || (w >= HTLEFT && w <= HTBOTTOMRIGHT))
            return DefWindowProcW(hwnd, message, w, l);
        break;
    case WM_SYSCOMMAND:
        switch (w & 0xfff0) {
        case SC_SIZE:
        case SC_MOVE:
        case SC_MAXIMIZE:
        case SC_RESTORE:
            return DefWindowProcW(hwnd, message, w, l);
        }
        break;
    case WM_INITMENU:
        return DefWindowProcW(hwnd, message, w, l);
    case WM_NCDESTROY:
        RemoveWindowSubclass(hwnd, standardWindow, id);
        break;
    }
    return DefSubclassProc(hwnd, message, w, l);
}

__declspec(dllexport) void DragCaption(HWND hwnd) {
    POINT pt;
    int button = GetSystemMetrics(SM_SWAPBUTTON) ? VK_RBUTTON : VK_LBUTTON;
    if (!(GetAsyncKeyState(button) & 0x8000) || !GetCursorPos(&pt)) return;
    ReleaseCapture();
    PostMessageW(hwnd, WM_NCLBUTTONDOWN, HTCAPTION, MAKELPARAM(pt.x, pt.y));
}

__declspec(dllexport) BOOL WatchStandardWindow(HWND hwnd) {
    if (!SetWindowSubclass(hwnd, standardWindow, 1, 0)) return FALSE;
    LONG_PTR style = GetWindowLongPtrW(hwnd, GWL_STYLE);
    SetWindowLongPtrW(hwnd, GWL_STYLE, style | WS_OVERLAPPEDWINDOW);
    enum DWMNCRENDERINGPOLICY policy = DWMNCRP_DISABLED;
    DwmSetWindowAttribute(hwnd, DWMWA_NCRENDERING_POLICY, &policy, sizeof(policy));
    SetWindowPos(hwnd, NULL, 0, 0, 0, 0,
                 SWP_FRAMECHANGED | SWP_NOMOVE | SWP_NOSIZE | SWP_NOZORDER | SWP_NOACTIVATE);
    return TRUE;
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

// A pinned deck can be first in its layer while another application owns
// keyboard input. Chromium's local active window can also outlive foreground
// focus. Use the same OS decision for WM_MOUSEACTIVATE and the selection UI.
__declspec(dllexport) BOOL BehindWindow(HWND target) {
    return IsWindowVisible(target) && !IsIconic(target) &&
           (GetForegroundWindow() != target || GetActiveWindow() != target);
}

static BOOL CALLBACK watchChild(HWND child, LPARAM unused);

static UINT query;
static const WCHAR consume[] = L"TimelineDeck.ConsumeActivation";

// Ask the deck synchronously so only the currently exposed page is protected.
// No view pointers or copies of the layout are retained by the native window.
__declspec(dllexport) void ConsumeActivation(HWND root) {
    SetPropW(root, consume, (HANDLE)1);
}

static BOOL pageActivation(HWND root, BOOL wheel) {
    POINT pt;
    if (!GetCursorPos(&pt) || !ScreenToClient(root, &pt)) return FALSE;
    const UINT dpi = GetDpiForWindow(root);
    if (!dpi) return FALSE;
    SendMessageW(root, query, wheel, MAKELPARAM(MulDiv(pt.x, 96, dpi), MulDiv(pt.y, 96, dpi)));
    return RemovePropW(root, consume) != NULL;
}

static void activateOnWheel(HWND root) {
    HWND foreground = GetForegroundWindow();
    if (!BehindWindow(root) || !IsWindowEnabled(root) || !pageActivation(root, TRUE)) return;
    if (SetForegroundWindow(root) || !foreground || GetForegroundWindow() != foreground) return;

    // Windows may deliver the wheel to a background process without activating it.
    // Only retry while the other app is responsive and not in a modal input loop.
    DWORD process;
    DWORD other = GetWindowThreadProcessId(foreground, &process);
    if (!other || process == GetCurrentProcessId()) return;
    GUITHREADINFO info = { sizeof(info) };
    if (!GetGUIThreadInfo(other, &info) || info.hwndActive != foreground ||
        info.hwndCapture || info.hwndMenuOwner || info.hwndMoveSize ||
        (info.flags & (GUI_INMENUMODE | GUI_POPUPMENUMODE | GUI_SYSTEMMENUMODE | GUI_INMOVESIZE))) return;
    if (!SendMessageTimeoutW(foreground, WM_NULL, 0, 0,
                             SMTO_ABORTIFHUNG | SMTO_BLOCK | SMTO_ERRORONEXIT, 20, NULL)) return;

    POINT pt;
    DWORD self = GetCurrentThreadId();
    if (GetForegroundWindow() != foreground || GetWindowThreadProcessId(root, NULL) != self ||
        !IsWindowEnabled(root) || !BehindWindow(root) ||
        !GetCursorPos(&pt) || GetAncestor(WindowFromPoint(pt), GA_ROOT) != root) return;
    if (AttachThreadInput(self, other, TRUE)) {
        if (GetForegroundWindow() == foreground) SetForegroundWindow(root);
        AttachThreadInput(self, other, FALSE);
    }
}

// Extend the invisible resize band without changing the client layout.
static int resizeEdge(HWND root, LPARAM point) {
    RECT r;
    if (IsZoomed(root) || !GetWindowRect(root, &r)) return 0;
    POINT pt = { (short)LOWORD(point), (short)HIWORD(point) };
    if (!PtInRect(&r, pt)) return 0;
    int edge = MulDiv(7, GetDpiForWindow(root), 96);
    BOOL left = pt.x < r.left + edge, right = pt.x >= r.right - edge;
    int hit = 0;
    if (pt.y < r.top + edge) hit = left ? HTTOPLEFT : right ? HTTOPRIGHT : HTTOP;
    else if (pt.y >= r.bottom - edge) hit = left ? HTBOTTOMLEFT : right ? HTBOTTOMRIGHT : HTBOTTOM;
    else if (left || right) hit = left ? HTLEFT : HTRIGHT;
    return hit;
}

static LRESULT CALLBACK activation(HWND hwnd, UINT message, WPARAM w, LPARAM l,
                                   UINT_PTR id, DWORD_PTR data) {
    (void)data;
    if (message == WM_NCHITTEST) {
        HWND root = GetAncestor(hwnd, GA_ROOT);
        int hit = resizeEdge(root, l);
        if (hit) return hwnd == root ? hit : HTTRANSPARENT;
    }
    if (message == WM_MOUSEACTIVATE) {
        UINT button = HIWORD(l);
        HWND root = GetAncestor(hwnd, GA_ROOT);
        if ((button == WM_LBUTTONDOWN || button == WM_LBUTTONDBLCLK) &&
            LOWORD(l) == HTCLIENT && BehindWindow(root) && pageActivation(root, FALSE))
            return MA_ACTIVATEANDEAT;
    }
    // Request activation during genuine vertical wheel input. The later
    // renderer notification can arrive after the OS has moved on to another
    // input event. Never consume the scroll or change the topmost style.
    if (message == WM_MOUSEWHEEL && HIWORD(w) && !(LOWORD(w) & (MK_CONTROL | MK_SHIFT)))
        activateOnWheel(GetAncestor(hwnd, GA_ROOT));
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
