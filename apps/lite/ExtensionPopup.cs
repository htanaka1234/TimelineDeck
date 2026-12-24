using Microsoft.UI.Dispatching;
using Microsoft.UI.Windowing;
using Microsoft.Web.WebView2.Core;
using System.Drawing;
using System.Text.Json.Nodes;
using Windows.Foundation;

namespace TimelineDeck.Lite;

sealed partial class Program
{
    sealed record ExtensionPopup(AppWindow Window, TileWindow View, Tile? Target);
    ExtensionPopup? extensionPopup;
    Tile? extensionPopupTarget => extensionPopup?.Target;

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

    async Task ShowExtension(string profile, string extensionId, string page, Tile? target, JsonObject? anchor)
    {
        if (closed || restarting || parked) return;
        bool TargetReady() => target == null || target.Web && target.Exposed && target.Ready &&
            tiles.ContainsValue(target) && target.View.Controller?.IsVisible == true &&
            (target.Profile == "" ? Extensions.WebProfile : target.Profile) == profile;
        if (!TargetReady()) return;
        var origin = "chrome-extension://" + extensionId + "/";
        var url = new Uri(new Uri(origin), page).AbsoluteUri;
        if (!url.StartsWith(origin, StringComparison.Ordinal)) throw new InvalidDataException("Invalid extension page");

        CloseExtensionPopup();
        var frame = OverlappedPresenter.Create();
        var child = AppWindow.Create(frame, window.Id);
        var handle = Microsoft.UI.Win32Interop.GetWindowFromWindowId(child.Id);
        var view = new TileWindow(handle);
        var popup = extensionPopup = new ExtensionPopup(child, view, target);
        child.Destroying += (_, _) =>
        {
            if (extensionPopup == popup) extensionPopup = null;
            view.Close();
        };
        try
        {
            child.Title = English ? "Extension · TimelineDeck Air" : "拡張機能 · TimelineDeck Air";
            child.MoveAndResize(Physical(ExtensionBounds(anchor)));
            await view.InitializeAsync(sessions, profile == Extensions.WebProfile ? "web:" + scope : scope + profile);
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
                    StartDownload(target, e, false);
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
            child.Show(target == null);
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
