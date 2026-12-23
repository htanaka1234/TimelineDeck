using System.Diagnostics;
using System.Text.Json.Nodes;
using Microsoft.Windows.Storage.Pickers;

namespace TimelineDeck.Lite;

sealed partial class Program
{
    int mediaAttempts;
    string? mediaTarget, mediaRevealed;

    void Expand(string key, Tile t, bool open)
    {
        if (open && (!t.Exposed || (bool?)state["prefs"]?["mediaViewer"] != true)) return;
        t.Viewer = open;
        if (open) FinishRefresh(t);
        Emit("signal", new Signal(key, "expand", open ? "1" : "0", t.Profile));
    }

    bool CanSave(Tile t) => !closed && !restarting && t.Owner == this && t.Ready &&
        t.Original == null && t.Exposed &&
        (tiles.ContainsValue(t) || searches.ContainsKey(t)) && Registered(t.Profile) &&
        (string?)t.Config["mode"] is "column" or "search" &&
        (bool?)state["prefs"]?["download"] == true && IsGuestUrl(t.Browser.Source);

    // Only called from CoreWebView2.WebMessageReceived (top document), after
    // matching both the WebView and its current X URL. Ignore guest file names.
    bool HandleMedia(Tile t, JsonObject message)
    {
        if (message["kind"]?.ToString() == "event" && message["name"]?.ToString() == "media.abort")
        {
            if (message["payload"] is JsonObject payload && t.Transfer != null)
                _ = t.Transfer.Receive("media.abort", payload);
            return true;
        }
        if (message["kind"]?.ToString() != "request" || message["method"]?.ToString() is not string method ||
            method is not ("media.url" or "media.begin" or "media.chunk" or "media.commit")) return false;
        if (message["id"] is not JsonValue id || !id.TryGetValue<string>(out var request) || request.Length > 64) return true;
        if (message["params"] is not JsonObject p || !t.Document.Accept(request, method, p, "") ||
            !CanSave(t) || t.View.Controller?.IsVisible != true)
        {
            t.Send(new Response(request, "error"));
            return true;
        }
        t.Transfer ??= new MediaTransfer((uri, format, token) => DownloadMedia(t, uri, format, token),
            (path, format, token) => SaveMedia(t, path, format, token), tempFolder: folder);
        _ = ReplyMedia(t, t.Transfer, request, method, p);
        return true;
    }

    async Task ReplyMedia(Tile t, MediaTransfer transfer, string request, string method, JsonObject p)
    {
        var navigation = t.Navigation;
        var result = await transfer.Receive(method, p);
        if (t.Owner.closed || t.Navigation != navigation || !t.Ready ||
            !(t.Owner.tiles.ContainsValue(t) || t.Owner.searches.ContainsKey(t))) return;
        t.Browser.PostWebMessageAsString(new JsonObject
        {
            ["v"] = 1, ["kind"] = "response", ["id"] = request, ["result"] = result
        }.ToJsonString());
    }

    // Do not forward browser cookies or follow a redirect off the validated CDN.
    static readonly HttpClient mediaClient = new(new HttpClientHandler { AllowAutoRedirect = false, UseCookies = false });

    async Task<string> DownloadMedia(Tile t, Uri uri, string format, CancellationToken token)
    {
        if (fixtures || StorageTest || !CanSave(t)) return "error";
        using var timeout = CancellationTokenSource.CreateLinkedTokenSource(token);
        timeout.CancelAfter(TimeSpan.FromMinutes(2));
        bool liveTest = CheckCdn && uri.AbsoluteUri is PublicImage or PublicVideo;
        using var response = AccountTest && !liveTest ? MediaFixture(uri) :
            await mediaClient.GetAsync(uri, HttpCompletionOption.ResponseHeadersRead, timeout.Token);
        if (!response.IsSuccessStatusCode || response.Content.Headers.ContentLength is 0 or > MediaTransfer.MaxBytes)
            return "error";
        var path = Path.Combine(folder, $"deck-media-{Guid.NewGuid()}.tmp");
        try
        {
            await using (var input = await response.Content.ReadAsStreamAsync(timeout.Token))
            await using (var output = new FileStream(path, FileMode.CreateNew, FileAccess.Write, FileShare.None, 65536, true))
            {
                var buffer = new byte[65536];
                while (true)
                {
                    int count = await input.ReadAsync(buffer, timeout.Token);
                    if (count == 0) break;
                    if (output.Position + count > MediaTransfer.MaxBytes) return "error";
                    if (format == "image") format = MediaTransfer.ImageExtension(buffer[0]);
                    await output.WriteAsync(buffer.AsMemory(0, count), timeout.Token);
                }
                if (output.Position == 0) return "error";
            }
            return await SaveMedia(t, path, format, token);
        }
        finally { File.Delete(path); }
    }

    async Task<string> SaveMedia(Tile t, string path, string format, CancellationToken token)
    {
        if (picking || t.View.Controller?.IsVisible != true || !CanSave(t) || token.IsCancellationRequested || fixtures || StorageTest) return "error";
        picking = true;
        try
        {
            string? destination;
            bool nativePicker = AccountTest && args.Contains("--media") && args.Contains("--system-picker") && mediaAttempts < 2;
            if (AccountTest && !nativePicker)
            {
                if (!args.Contains("--media") && !args.Contains("--media-perf")) return "error";
                destination = mediaTarget = Path.Combine(folder, "saved." + format);
                if (++mediaAttempts == 1 && args.Contains("--media")) return "cancel";
            }
            else
            {
                var library = format == "mp4" ? Environment.SpecialFolder.MyVideos : Environment.SpecialFolder.MyPictures;
                var location = nativePicker ? folder : Path.Combine(Environment.GetFolderPath(library), "TimelineDeck");
                Directory.CreateDirectory(location);
                if (nativePicker)
                {
                    mediaTarget = Path.Combine(folder, "saved.png");
                    mediaAttempts++;
                }
                var owner = searches.GetValueOrDefault(t) ?? window;
                var picker = new FileSavePicker(owner.Id)
                {
                    SuggestedFolder = location,
                    SuggestedFileName = nativePicker ? "saved" : "X-" + DateTimeOffset.UtcNow.ToUnixTimeMilliseconds()
                };
                SetSaveFormat(picker, owner.Id, format);
                destination = (await picker.PickSaveFileAsync())?.Path;
                if (destination == null) return "cancel";
                // Windows may create an empty placeholder when the user confirms the picker.
                if (nativePicker && (destination != mediaTarget ||
                    (File.Exists(destination) && new FileInfo(destination).Length != 0))) return "error";
            }
            if (token.IsCancellationRequested || !CanSave(t) ||
                !Path.GetExtension(destination).Equals("." + format, StringComparison.OrdinalIgnoreCase)) return "error";
            await Task.Run(() =>
            {
                // A cancelled copy or a full volume must not truncate an existing file.
                var pending = Path.Combine(Path.GetDirectoryName(destination)!, $".deck-{Guid.NewGuid()}.tmp");
                try
                {
                    File.Copy(path, pending);
                    token.ThrowIfCancellationRequested();
                    File.Move(pending, destination, overwrite: true);
                }
                finally { File.Delete(pending); }
            }, token);
            if (AccountTest) mediaRevealed = destination;
            if (!AccountTest || nativePicker)
                Process.Start(new ProcessStartInfo("explorer.exe", $"/select,\"{destination}\"") { UseShellExecute = true });
            return "ok";
        }
        finally { picking = false; }
    }
}
