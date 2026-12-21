using Microsoft.Web.WebView2.Core;
using System.Security.Cryptography;
using System.Text;

namespace TimelineDeck.Lite;

static class Profiles
{
    public static CoreWebView2ControllerOptions Options(CoreWebView2Environment env, string id)
    {
        ArgumentException.ThrowIfNullOrWhiteSpace(id);
        var options = env.CreateCoreWebView2ControllerOptions();
        // WebView2 names are case-insensitive and limited to 64 ASCII characters.
        options.ProfileName = Convert.ToHexString(SHA256.HashData(Encoding.UTF8.GetBytes(id)));
        return options;
    }

    public static async Task DeleteAsync(CoreWebView2Environment env, string id, nint parent)
    {
        // An account may have no open tiles. Only a WebView exposes its profile.
        var view = new TileWindow(parent);
        try
        {
            await view.InitializeAsync(env, id);
            var profile = view.Controller!.CoreWebView2.Profile;
            await profile.ClearBrowsingDataAsync();
            if ((await view.Controller.CoreWebView2.CookieManager.GetCookiesAsync("https://x.com/")).Count != 0)
                throw new InvalidOperationException("X cookies remain after profile cleanup");
            profile.Delete();
        }
        finally { view.Close(); }
    }
}
