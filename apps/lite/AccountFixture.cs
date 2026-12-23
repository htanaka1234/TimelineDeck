using Microsoft.Web.WebView2.Core;
using System.Runtime.InteropServices;
using System.Text;

namespace TimelineDeck.Lite;

sealed partial class Program
{
    static int fixtureLogins;
    bool filterFixture;
    readonly List<string> fixturePosts = new();

    void ServeAccountFixture(CoreWebView2 browser, bool auxiliary = false)
    {
        string? handle = null;
        var home = File.ReadAllText(Path.Combine(Assets, "account.html"));
        browser.AddWebResourceRequestedFilter("*", CoreWebView2WebResourceContext.All);
        browser.WebResourceRequested += (_, request) =>
        {
            var uri = new Uri(request.Request.Uri);
            if (request.Request.Method == "POST") fixturePosts.Add(uri.AbsoluteUri);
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
                if (auxiliary)
                {
                    html += File.ReadAllText(Path.Combine(Assets, "lookup.html"));
                }
                else if (uri.AbsolutePath == "/i/flow/login")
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
                else if (uri.AbsolutePath == "/compose/post")
                {
                    html += """
                        <button data-testid="tweetButton" onclick="fetch('https://post.invalid/'+account,{method:'POST',mode:'no-cors'})">Post</button>
                        """;
                }
                else
                {
                    html = args.Contains("--media") && uri.AbsolutePath == "/home"
                        ? File.ReadAllText(Path.Combine(Assets, "media.html"))
                        : filterFixture ? File.ReadAllText(Path.Combine(Assets, "filter.html")) : home;
                }
            }
            var body = new MemoryStream(Encoding.UTF8.GetBytes(html)).AsRandomAccessStream();
            request.Response = sessions.CreateWebResourceResponse(body, page ? 200 : 404, page ? "OK" : "Not Found",
                "Content-Type: text/html; charset=utf-8\r\nCache-Control: no-store");
        };
    }
}
