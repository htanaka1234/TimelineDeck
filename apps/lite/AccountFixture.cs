using Microsoft.Web.WebView2.Core;
using System.Runtime.InteropServices;
using System.Text;

namespace TimelineDeck.Lite;

sealed partial class Program
{
    int fixtureLogins;

    void ServeAccountFixture(CoreWebView2 browser)
    {
        string? handle = null;
        var home = File.ReadAllText(Path.Combine(Assets, "account.html"));
        browser.AddWebResourceRequestedFilter("*", CoreWebView2WebResourceContext.All);
        browser.WebResourceRequested += (_, request) =>
        {
            var uri = new Uri(request.Request.Uri);
            var page = request.ResourceContext == CoreWebView2WebResourceContext.Document &&
                uri.Scheme == "https" && uri.Host == "x.com" && uri.IsDefaultPort;
            var html = "";
            if (page)
            {
                html = """
                    <!doctype html><meta charset="utf-8"><body>
                    <script>
                      const account = document.cookie.match(/(?:^|;\s*)testAccount=([^;]+)/)?.[1] || 'anonymous'
                      document.body.dataset.account = account
                    </script>
                    """;
                if (uri.AbsolutePath == "/i/flow/login")
                {
                    handle ??= fixtureLogins++ == 0 ? "alice" : "bob";
                    html += $$"""
                        <h1>試験用ログイン @{{handle}}</h1>
                        <button>認証アプリ</button><button>ショートメール（SMS）</button>
                        <button disabled>バックアップコード</button>
                        <script>
                          if (account !== 'anonymous') {
                            document.body.textContent = '既存のセッションを検出しました @' + account
                          } else {
                            document.querySelector('button').onclick = () => {
                              document.cookie = 'testAccount={{handle}}; Path=/; Max-Age=3600; Secure; SameSite=Lax'
                              location.href = '/home'
                            }
                          }
                        </script>
                        """;
                }
                else
                {
                    html = home;
                }
            }
            var body = new MemoryStream(Encoding.UTF8.GetBytes(html)).AsRandomAccessStream();
            request.Response = sessions.CreateWebResourceResponse(body, page ? 200 : 404, page ? "OK" : "Not Found",
                "Content-Type: text/html; charset=utf-8\r\nCache-Control: no-store");
        };
    }
}
