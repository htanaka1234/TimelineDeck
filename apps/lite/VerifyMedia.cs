using System.Text.Json.Nodes;
using Windows.Graphics.Imaging;
using Windows.Graphics;

namespace TimelineDeck.Lite;

sealed partial class Program
{
    const string PublicImage = "https://pbs.twimg.com/profile_images/1683899100922511378/5lY42eHs_400x400.jpg";
    const string PublicVideo = "https://video.twimg.com/ext_tw_video/656335677525651456/pu/vid/320x180/1g-YkqReXgaudXnx.mp4";

    bool CheckCdn => AccountTest && args.Contains("--media") && args.Contains("--check-cdn");

    HttpResponseMessage MediaFixture(Uri uri)
    {
        if (uri.AbsolutePath == "/redirect") return new(System.Net.HttpStatusCode.Redirect);
        if (uri.AbsolutePath == "/oversize")
        {
            var large = new HttpResponseMessage { Content = new ByteArrayContent([0]) };
            large.Content.Headers.ContentLength = MediaTransfer.MaxBytes + 1L;
            return large;
        }
        return new HttpResponseMessage
        {
            Content = new ByteArrayContent(uri.AbsolutePath == "/image"
                ? File.ReadAllBytes(Path.Combine(folder, "saved.png")) : [0, 1, 2, 3])
        };
    }

    async Task VerifyMedia(Func<string, Task> change, string account)
    {
        if (!AccountTest || !args.Contains("--media")) throw new InvalidOperationException("Requires local media fixture");
        if (args.Contains("--system-picker") && await PickFile("save") != null)
            throw new Exception("Expected the settings save dialog to be cancelled");
        var home = state["decks"]![0]!["columns"]!.AsArray().Single(c => (string?)c!["profile"] == account)!;
        var key = (string)home["id"]!;
        var target = tiles[key];
        var page = target.Browser;
        Task Expect(string expression) => Until(expression, async () => await page.ExecuteScriptAsync(expression) == "true");
        async Task Click(string selector)
        {
            await Expect($"!!document.querySelector('{selector}')?.offsetWidth");
            var point = JsonNode.Parse(await page.ExecuteScriptAsync($$"""
                (r=>[Math.floor(r.left+r.width/2),Math.floor(r.top+r.height/2)])(
                    document.querySelector('{{selector}}').getBoundingClientRect())
                """))!;
            foreach (var type in new[] { "mousePressed", "mouseReleased" })
                await page.CallDevToolsProtocolMethodAsync("Input.dispatchMouseEvent", new JsonObject
                {
                    ["type"] = type, ["button"] = "left", ["clickCount"] = 1,
                    ["x"] = (int)point[0]!, ["y"] = (int)point[1]!
                }.ToJsonString());
        }

        // Expansion covers the other columns in this window. Keep a second visible
        // copy in another window to distinguish visibility from an account-wide pause.
        await change("{type:'preferences',patch:{mediaViewer:true,download:true,widePostText:false,pinToolbar:true}}");
        var id = Guid.NewGuid().ToString();
        await change($"{{type:'create-deck',id:'{id}',title:'Media reference',primary:'{account}'}}");
        var other = await OpenDeck(id);
        other.window.MoveAndResize(new RectInt32(820, 0, 540, 580));
        window.MoveAndResize(new RectInt32(0, 0, 800, 580));
        window.Show();
        var clone = home.DeepClone();
        var copy = Guid.NewGuid().ToString();
        clone["id"] = copy;
        clone["refreshSeconds"] = 300;
        await other.Shell.ExecuteScriptAsync($"deck.change('{id}',{{type:'add-column',column:{clone.ToJsonString()}}})");
        await Until("second media timeline", async () => other.tiles.TryGetValue(copy, out var t) &&
            other.Active(t) && AutoEnabled(t) && await t.Browser.ExecuteScriptAsync(
                "document.body?.dataset.account==='alice' && geometry().startsWith('240,120,268,134,268,268,')") == "true");
        var reference = other.tiles[copy];
        var normal = await reference.Browser.ExecuteScriptAsync("geometry()");
        await Expect($"geometry()==={normal}");
        await change($"{{type:'edit-column',id:'{key}',patch:{{refreshSeconds:300,images:{{shrink:true,blur:false}}}}}}");
        await Expect("geometry()==='120,60,134,67,268,268,true,true,134,true,true'");
        if (await reference.Browser.ExecuteScriptAsync("geometry()") != normal)
            throw new Exception("Compact media changed the other column");
        await Until("refresh enabled before expansion", () => Task.FromResult(Active(target) && AutoEnabled(target)));
        Log("compact-media");

        await page.ExecuteScriptAsync("startVideo()");
        await Expect("document.querySelector('video').readyState>=2 && !document.querySelector('video').paused && scrollY>0");
        await page.ExecuteScriptAsync("""
            window.originalTop=document.querySelector('article').getBoundingClientRect().top
            window.originalWidth=innerWidth
            window.originalScroll=scrollY
            """);
        await Click("#clip .deck-enlarge");
        await Expect("""
            (v=>!!v && !v.paused && v.videoWidth===640 && v.videoHeight===320 && innerWidth>originalWidth &&
              v.getBoundingClientRect().width===innerWidth && v.getBoundingClientRect().height===innerHeight &&
              document.elementFromPoint(innerWidth/2,innerHeight/2)===v)(document.querySelector('video[controls]:popover-open'))
            """);
        await Until("expanded column", () => Task.FromResult((bool?)target.Config["expanded"] == true));
        if (Active(target) || !other.Active(reference) || (bool?)reference.Config["expanded"] == true)
            throw new Exception("Expansion did not isolate the refresh pause");

        const string save = "#deck-media button[title=\"今の 1 コマを保存\"]";
        await Click(save);
        await Until("cancel frame picker", () => Task.FromResult(mediaAttempts == 1 && mediaTarget != null && !picking));
        await Expect($"!document.querySelector('{save}').disabled");
        if (File.Exists(mediaTarget) || mediaRevealed != null || Directory.EnumerateFiles(folder, "deck-media-*").Any())
            throw new Exception("Cancelled frame was written, revealed or left in a temporary file");
        await Click(save);
        await Until("reveal saved frame", () => Task.FromResult(mediaRevealed != null));
        if (mediaAttempts != 2 || mediaRevealed != mediaTarget || Path.GetExtension(mediaRevealed) != ".png")
            throw new Exception("Unexpected frame destination");
        await CheckFrame(mediaRevealed!);

        await Until("saved frame transfer cleanup", () => Task.FromResult(!Directory.EnumerateFiles(folder, "deck-media-*").Any()));
        if (await page.ExecuteScriptAsync("""
            (() => {
              const spacer=document.querySelector('#before')
              const before=document.querySelector('article').getBoundingClientRect().top
              spacer.style.height='700px'
              return document.querySelector('article').getBoundingClientRect().top-before===140
            })()
            """) != "true") throw new Exception("Source post did not move during expansion");
        await Click("#deck-media button[aria-label=\"閉じる\"]");
        await Expect("""
            !document.querySelector('#deck-media') && innerWidth===originalWidth &&
            Math.abs(scrollY-originalScroll-140)<1 &&
            Math.abs(document.querySelector('article').getBoundingClientRect().top-originalTop)<1
            """);
        await Until("refresh resumed", () => Task.FromResult(Active(target) && AutoEnabled(target)));
        Log("media", ("attempts", mediaAttempts), ("width", 640), ("height", 320), ("shift", 140));

        async Task Url(string format, string url, string expected)
        {
            await page.ExecuteScriptAsync($"window.saved=null;liteMediaProbe({{format:'{format}',url:'{url}'}}).then(r=>window.saved=r)");
            await Expect("window.saved!==null");
            if (await page.ExecuteScriptAsync("window.saved") != LiteJson.Encode(expected))
                throw new Exception("Unexpected media result for " + url);
        }

        await Url("image", "https://pbs.twimg.com/redirect", "error");
        await Url("image", "https://pbs.twimg.com/oversize", "error");
        if (CheckCdn)
        {
            async Task Compare(string format, string url, string extension, string hash)
            {
                await Url(format, url, "ok");
                using var file = File.OpenRead(mediaRevealed!);
                var actual = Convert.ToHexString(System.Security.Cryptography.SHA256.HashData(file));
                Log("cdn", ("format", format), ("bytes", file.Length), ("sha256", actual));
                if (Path.GetExtension(mediaRevealed) != extension || actual != hash)
                    throw new Exception("Saved media differs from the reference download: " + url);
            }
            await Compare("image", PublicImage, ".jpg", "BAE6C44A7B586FB9901533B04A77191C8203B215CB9A0F5173C8DDD342FAF045");
            await Compare("mp4", PublicVideo, ".mp4", "F979C0E9DF65374F1C139A73D176D8B46CE24CB471722D38021E72AE958C981B");
        }
        else
        {
            await Url("image", "https://pbs.twimg.com/image", "ok");
            await CheckFrame(mediaRevealed!);
            await Url("mp4", "https://video.twimg.com/movie", "ok");
            if (Path.GetExtension(mediaRevealed) != ".mp4" || !File.ReadAllBytes(mediaRevealed!).SequenceEqual(new byte[] { 0, 1, 2, 3 }))
                throw new Exception("Invalid URL download");
        }
        await change("{type:'preferences',patch:{download:false}}");
        await Url("image", "https://pbs.twimg.com/image", "error");
        if (mediaAttempts != 4) throw new Exception("Unexpected media save");
        await change("{type:'preferences',patch:{download:true}}");
        await page.ExecuteScriptAsync("void liteMediaProbe({format:'mp4',bytes:new ArrayBuffer(33554432)})");
        await Until("pending transfer", () => Task.FromResult(Directory.EnumerateFiles(folder, "deck-media-*").Any()));
        var navigation = target.Navigation;
        page.Reload();
        await Until("navigation clears transfer", () => Task.FromResult(target.Navigation != navigation && target.Ready &&
            !Directory.EnumerateFiles(folder, "deck-media-*").Any()));
        if (mediaAttempts != 4) throw new Exception("Transfer committed after navigation");
        Log("media-urls", ("disabled", true), ("navigation", true));
    }

    static async Task CheckFrame(string path)
    {
        using var file = File.OpenRead(path);
        using var stream = file.AsRandomAccessStream();
        var png = await BitmapDecoder.CreateAsync(BitmapDecoder.PngDecoderId, stream);
        if (png.PixelWidth != 640 || png.PixelHeight != 320) throw new Exception("Frame lost source resolution");
        var data = await png.GetPixelDataAsync(BitmapPixelFormat.Rgba8, BitmapAlphaMode.Straight,
            new BitmapTransform(), ExifOrientationMode.IgnoreExifOrientation, ColorManagementMode.DoNotColorManage);
        var rgba = data.DetachPixelData();
        int center = 4 * (160 * 640 + 320);
        if (rgba[center] >= 100 || rgba[center + 1] <= 150 || rgba[center + 2] >= 130 || rgba[center + 3] != 255)
            throw new Exception("PNG does not contain the local green video frame");
    }
}
