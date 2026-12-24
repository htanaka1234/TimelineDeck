using Microsoft.UI.Dispatching;
using Microsoft.UI.Windowing;
using Microsoft.Web.WebView2.Core;
using System.Drawing;
using System.Text.Json.Nodes;
using Windows.Foundation;

namespace TimelineDeck.Lite;

sealed partial class Program
{
    sealed record ExtensionPopup(AppWindow Window, TileWindow View, Tile? Target)
    {
        public Action? Disconnect;
    }
    ExtensionPopup? extensionPopup;
    Tile? extensionPopupTarget => extensionPopup?.Target;

    sealed record ExtensionSource(string Id, JsonObject Manifest, string? StoreId = null);
    static Task<string>? tabHelper;
    static Task<string> TabHelper() => tabHelper ??= File.ReadAllTextAsync(Path.Combine(Assets, "extension-tab.js"));

    void CloseExtensionPopup() => extensionPopup?.Window.Destroy();

    Rectangle ExtensionBounds(JsonObject? anchor)
    {
        int Px(double value) => (int)Math.Round(value * Scale);
        if (anchor == null)
        {
            int w = Px(860), h = Px(680);
            return Positions.Fit(new Rectangle(Bounds.X + (Bounds.Width - w) / 2,
                Bounds.Y + (Bounds.Height - h) / 2, w, h), WorkAreas());
        }
        var point = new System.Drawing.Point(Px(Value(anchor, "x") + Value(anchor, "width")),
            Px(Value(anchor, "y") + Value(anchor, "height") + 4));
        ClientToScreen(Handle, ref point);
        return Positions.Fit(new Rectangle(point.X - Px(400), point.Y, Px(400), Px(540)), WorkAreas());
    }

    async Task ShowExtension(string profile, ExtensionSource extension, string page, Tile? target, JsonObject? anchor)
    {
        if (closed || restarting || parked) return;
        bool TargetReady() => target == null || target.Web && target.Exposed && target.Ready &&
            tiles.ContainsValue(target) && target.View.Controller?.IsVisible == true &&
            (target.Profile == "" ? Extensions.WebProfile : target.Profile) == profile;
        if (!TargetReady()) return;
        var origin = "chrome-extension://" + extension.Id + "/";
        string PageUrl(string value)
        {
            var result = new Uri(new Uri(origin), value).AbsoluteUri;
            return result.StartsWith(origin, StringComparison.Ordinal) ? result :
                throw new InvalidDataException("Invalid extension page");
        }
        var url = PageUrl(page);

        CloseExtensionPopup();
        var frame = OverlappedPresenter.Create();
        var child = AppWindow.Create(frame, window.Id);
        var handle = Microsoft.UI.Win32Interop.GetWindowFromWindowId(child.Id);
        var view = new TileWindow(handle);
        var popup = extensionPopup = new ExtensionPopup(child, view, target);
        child.Destroying += (_, _) =>
        {
            if (extensionPopup == popup) extensionPopup = null;
            popup.Disconnect?.Invoke();
            view.Close();
        };
        try
        {
            child.Title = English ? "Extension · TimelineDeck Air" : "拡張機能 · TimelineDeck Air";
            child.MoveAndResize(Physical(ExtensionBounds(anchor)));
            long? input = null;
            await view.InitializeAsync(sessions, profile == Extensions.WebProfile ? "web:" + scope : scope + profile,
                (h, message, w, l, _, _) =>
                {
                    if (message == 0x202 || message == 0x100 && w is 13 or 32 && (l & (1 << 30)) == 0)
                        input = Environment.TickCount64;
                    return DefSubclassProc(h, message, w, l);
                });
            if (extensionPopup != popup) return;
            if (closed || restarting || parked || !TargetReady()) { CloseExtensionPopup(); return; }

            var controller = view.Controller!;
            var browser = controller.CoreWebView2;
            controller.AllowExternalDrop = false;
            browser.Settings.IsWebMessageEnabled = false;
            browser.Settings.AreHostObjectsAllowed = false;
            browser.NavigationStarting += (_, e) => e.Cancel = !e.Uri.StartsWith(origin, StringComparison.Ordinal);
            browser.NewWindowRequested += (_, e) => e.Handled = true;
            browser.LaunchingExternalUriScheme += (_, e) => e.Cancel = true;
            browser.PermissionRequested += (_, e) => e.State = CoreWebView2PermissionState.Deny;
            browser.DownloadStarting += (_, e) =>
            {
                e.Handled = true;
                if (extensionPopup == popup && target != null && browser.Source.StartsWith(origin, StringComparison.Ordinal))
                {
                    var initiated = input is long time && Environment.TickCount64 - time <= 5000;
                    input = null;
                    StartDownload(target, e, initiated);
                }
                else e.Cancel = true;
            };
            browser.WindowCloseRequested += (_, _) => DispatcherQueue.GetForCurrentThread().TryEnqueue(() =>
            {
                if (extensionPopup == popup) CloseExtensionPopup();
            });
            void Resize()
            {
                var size = child.ClientSize;
                var scale = TileWindow.GetDpiForWindow(handle) / 96.0;
                var box = new Rect(0, 0, size.Width / scale, size.Height / scale);
                view.Place(box, box, scale);
            }
            child.Changed += (_, e) =>
            {
                if (extensionPopup != popup) return;
                if (e.DidSizeChange) Resize();
                if (e.DidPositionChange) controller.NotifyParentWindowPositionChanged();
            };
            Resize();
            view.Show(true);
            // Focusing the tile leaves tab selection and activeTab grants to WebView2.
            target?.View.Controller!.MoveFocus(CoreWebView2MoveFocusReason.Programmatic);
            if (target != null)
            {
                var navigation = target.Navigation;
                var tab = await SelectTab(browser, origin, target);
                bool Active() => extensionPopup == popup && !closed && !restarting && !parked && TargetReady() &&
                    target.Navigation == navigation;
                if (!Active()) { if (extensionPopup == popup) CloseExtensionPopup(); return; }
                if (anchor != null)
                {
                    var selected = (string)tab["popup"]!;
                    // WebView2 exposes the side panel API without a panel. Extensions that move their
                    // toolbar action there clear the popup, so keep opening the default one.
                    if (selected == "" && extension.Manifest["side_panel"] == null) { CloseExtensionPopup(); return; }
                    if (selected != "") url = PageUrl(selected);
                }
                popup.Disconnect = await ConnectExtension(browser, extension, url, tab, target, Active);
                if (!Active()) { if (extensionPopup == popup) CloseExtensionPopup(); return; }
            }
            child.Show(anchor == null);
            browser.Navigate(url);
        }
        catch
        {
            if (extensionPopup != popup) return;
            CloseExtensionPopup();
            throw;
        }
    }
}
