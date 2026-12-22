using System.IO.Compression;
using System.Runtime.InteropServices;
using System.Security.Cryptography;
using System.Text;
using System.Text.Json.Nodes;
using Windows.Graphics.Imaging;
using Windows.Storage.Streams;

namespace TimelineDeck.Lite;

sealed partial class Program
{
    // The host window has no text field, so its thread never needs an input method.
    // WebView2 owns text input in its own process.
    [DllImport("imm32.dll")] static extern bool ImmDisableIME(uint thread);

    sealed record Start(string Key, string Layout, StartRegion[] Regions, int Width, int Height, Task<byte[]> Pixels);

    const int StartWidth = 1280, StartHeight = 680;
    string StartFile => Path.Combine(folder, "start.bin");
    Start? start;
    StartView? startView;
    // Early tiles run before the shell document. Hold what they send to it.
    TaskCompletionSource? live;
    readonly List<Message> held = new();
    string? layoutText, savedStart;
    int captures;

    // A saved view is valid only for the exact settings, UI build, size and scale it was taken from.
    // The settings passed full validation before that capture, so equal bytes need no second check here.
    string StartKey()
    {
        using var hash = IncrementalHash.CreateHash(HashAlgorithmName.SHA256);
        if (File.Exists(AccountFile)) hash.AppendData(File.ReadAllBytes(AccountFile));
        foreach (var name in new[] { "ui.js", "style.css", "index.html" })
        {
            var file = new FileInfo(Path.Combine(Assets, "ui", name));
            hash.AppendData(Encoding.UTF8.GetBytes($"|{file.Length}|{file.LastWriteTimeUtc.Ticks}"));
        }
        hash.AppendData(Encoding.UTF8.GetBytes($"|{StartWidth}x{StartHeight}@{TileWindow.GetDpiForWindow(Handle)}"));
        return Convert.ToHexString(hash.GetHashAndReset());
    }

    void ReadStart()
    {
        if (fixtures || args.Contains("--no-start-view") || !File.Exists(StartFile)) return;
        try
        {
            var bytes = File.ReadAllBytes(StartFile);
            var reader = new BinaryReader(new MemoryStream(bytes));
            var key = reader.ReadString();
            if (key != StartKey()) return;
            var layout = reader.ReadString();
            if (restoring != null && JsonNode.Parse(layout)?["deck"]?.ToString() != restoring[0]) return;
            var regions = Regions(JsonNode.Parse(reader.ReadString())!.AsArray());
            var offset = (int)reader.BaseStream.Position;
            start = new(key, layout, regions, StartWidth, StartHeight, Task.Run(() =>
            {
                var pixels = new byte[StartWidth * StartHeight * 4];
                using var packed = new BrotliStream(new MemoryStream(bytes, offset, bytes.Length - offset), CompressionMode.Decompress);
                packed.ReadExactly(pixels);
                return pixels;
            }));
            // A damaged picture must fall back to the ordinary launch.
            start.Pixels.GetAwaiter().GetResult();
            savedStart = key + layout;
        }
        catch (Exception ex) when (BadInput(ex) || ex is IOException or UnauthorizedAccessException or OverflowException)
        {
            start = null;
        }
    }

    static StartRegion[] Regions(JsonArray rows) => rows.Select(r => new StartRegion((string)r!["id"]!,
        (int)r["x"]!, (int)r["y"]!, (int)r["width"]!, (int)r["height"]!)).ToArray();

    void ShowStart()
    {
        if (start == null) return;
        startView = new StartView(Handle, start.Width, start.Height, start.Pixels, start.Regions, () =>
        {
            Mark("startPaint");
            // Runs once the message loop is free again, which is when a click would be handled.
            Microsoft.UI.Dispatching.DispatcherQueue.GetForCurrentThread().TryEnqueue(() =>
            {
                Mark("startInput");
                startInput = Now;
            });
            if (StartTest && Environment.GetEnvironmentVariable("LITE_START_CLICK") == "search")
                startView!.Click(start!.Regions.Last(r => r.Id.Contains("詳細検索", StringComparison.Ordinal)).Id);
        });
    }

    // Open the tiles at their last positions while the shell is still loading.
    void OpenEarly()
    {
        if (start == null || startup == null || cleanup.Count > 0) return;
        live = new();
        state = startup.DeepClone().AsObject();
        deck = (string)state["active"]!;
        Sync(JsonNode.Parse(start.Layout)!.AsObject());
        Mark("tiles");
    }

    readonly TaskCompletionSource firstReady = new();
    bool firstTaken;

    // Views compete for one browser process while it starts. Finish one visible tile first,
    // then the others on screen, and leave tiles outside the window until the shell is up.
    Task StartTurn(Tile tile)
    {
        if (!tile.Exposed) return live!.Task;
        if (firstTaken) return Task.WhenAny(firstReady.Task, live!.Task);
        firstTaken = true;
        return Task.CompletedTask;
    }

    void GoLive()
    {
        if (live == null) return;
        live.TrySetResult();
        foreach (var message in held) Send(message);
        held.Clear();
    }

    async Task HandOver()
    {
        if (startView == null) return;
        var painted = new TaskCompletionSource();
        shellPainted = () => painted.TrySetResult();
        await Shell.ExecuteScriptAsync("liteStart.painted()");
        // A stalled frame must not leave the copy above the working controls.
        await Task.WhenAny(painted.Task, Task.Delay(3000));
        for (int i = 0; i < 100 && startView.Pressing; i++) await Task.Delay(15);
        if (closed) return;
        var clicks = startView.Clicks;
        var wheel = startView.Wheel;
        startView.Close();
        startView = null;
        start = null;
        Mark("handover");
        if (clicks.Count > 0) ui.MoveFocus(Microsoft.Web.WebView2.Core.CoreWebView2MoveFocusReason.Programmatic);
        if (clicks.Count == 0 && wheel == 0) return;
        var input = new JsonObject
        {
            ["wheel"] = wheel,
            ["clicks"] = new JsonArray(clicks.Select(c => (JsonNode)new JsonObject
            {
                ["id"] = c.Id, ["x"] = c.X + c.Width / 2, ["y"] = c.Y + c.Height / 2
            }).ToArray())
        };
        await Shell.ExecuteScriptAsync("liteStart.replay(" + input.ToJsonString() + ")");
    }

    Action? shellPainted;

    async void SaveStart()
    {
        int version = ++captures;
        bool Current() => version == captures && !closed && !restarting && startView == null && layoutText != null &&
            !panels.Active && !hidden && window.ClientSize is { Width: StartWidth, Height: StartHeight };
        try
        {
            await Task.Delay(1000);
            if (this != Root || fixtures || startup != null || args.Contains("--no-start-view") || !Current()) return;
            var key = StartKey();
            var layout = layoutText!;
            if (savedStart == key + layout) return;
            var json = JsonNode.Parse(await Shell.ExecuteScriptAsync("liteStart.regions()"));
            if (!Current() || json is not JsonArray regions) return;
            using var image = new InMemoryRandomAccessStream();
            await Shell.CapturePreviewAsync(Microsoft.Web.WebView2.Core.CoreWebView2CapturePreviewImageFormat.Png, image);
            if (!Current()) return;
            image.Seek(0);
            var decoder = await BitmapDecoder.CreateAsync(image);
            if (decoder.PixelWidth != StartWidth || decoder.PixelHeight != StartHeight) return;
            var pixels = (await decoder.GetPixelDataAsync(BitmapPixelFormat.Bgra8, BitmapAlphaMode.Ignore, new BitmapTransform(),
                ExifOrientationMode.IgnoreExifOrientation, ColorManagementMode.DoNotColorManage)).DetachPixelData();
            // Settings can change while the picture is taken. Never pair it with a newer file.
            if (!Current() || key != StartKey()) return;
            var target = StartFile;
            var text = regions.ToJsonString();
            await Task.Run(() =>
            {
                var temp = target + "." + Guid.NewGuid() + ".tmp";
                try
                {
                    using (var writer = new BinaryWriter(File.Create(temp)))
                    {
                        writer.Write(key);
                        writer.Write(layout);
                        writer.Write(text);
                        writer.Flush();
                        using var packed = new BrotliStream(writer.BaseStream, CompressionLevel.Fastest);
                        packed.Write(pixels);
                    }
                    File.Move(temp, target, overwrite: true);
                }
                finally { File.Delete(temp); }
            });
            savedStart = key + layout;
            Mark("startSaved");
        }
        // The next launch simply takes the ordinary path.
        catch (Exception ex) when (ex is IOException or UnauthorizedAccessException or COMException or InvalidOperationException or ObjectDisposedException) { }
    }
}
