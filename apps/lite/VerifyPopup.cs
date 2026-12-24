using System.Text.Json.Nodes;

namespace TimelineDeck.Lite;

sealed partial class Program
{
    async Task VerifyPopup(Tile target, ExtensionSource extension)
    {
        var profile = target.Profile == "" ? Extensions.WebProfile : target.Profile;
        var anchor = new JsonObject { ["x"] = 400.0, ["y"] = 40.0, ["width"] = 24.0, ["height"] = 24.0 };
        try
        {
            foreach (var page in new[] { "popup.html", "options.html" })
            {
                var action = page == "popup.html";
                await ShowExtension(profile, extension, page, action ? target : null, action ? anchor : null);
                var popup = extensionPopup ?? throw new Exception("Extension window did not open");
                var browser = popup.View.Controller!.CoreWebView2;
                var expected = "chrome-extension://" + extension.Id + "/" + page;
                await Until(page, () => Task.FromResult(browser.Source == expected &&
                    (action ? browser.DocumentTitle.StartsWith("probe:", StringComparison.Ordinal) : browser.DocumentTitle == "Extension options")));
                if (!popup.Window.IsVisible || !popup.View.Controller.IsVisible ||
                    browser.Profile.ProfileName != target.Browser.Profile.ProfileName ||
                    browser.Settings.IsWebMessageEnabled != action || browser.Settings.AreHostObjectsAllowed)
                    throw new Exception("Unexpected extension window or profile");

                var navigation = new TaskCompletionSource<bool>(TaskCreationOptions.RunContinuationsAsynchronously);
                ulong? attempt = null;
                browser.NavigationStarting += (_, e) => { if (e.Uri == "about:blank") attempt = e.NavigationId; };
                browser.NavigationCompleted += (_, e) =>
                {
                    if (e.NavigationId == attempt) navigation.TrySetResult(e.IsSuccess);
                };
                browser.Navigate("about:blank");
                if (await navigation.Task.WaitAsync(TimeSpan.FromSeconds(5)) || browser.Source != expected)
                    throw new Exception("Extension navigated outside its origin");
            }
            Log("extension-windows", ("verified", true));
        }
        finally { CloseExtensionPopup(); }
    }
}
