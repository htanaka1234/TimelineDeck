using Microsoft.Web.WebView2.Core;
using Microsoft.Windows.Storage.Pickers;
using System.Runtime.InteropServices;
using System.Text.Json.Nodes;
using System.Text.RegularExpressions;

namespace TimelineDeck.Lite;

sealed partial class Program
{
    // Keep writable destinations out of the portable deck state.
    string DownloadFile => Path.Combine(BrowserFolder(paths.profile), "downloads.json");
    string SystemDownloads => AccountTest || StorageTest ? Path.Combine(folder, "Downloads") :
        Shell.Profile.DefaultDownloadFolderPath;

    (string? Folder, bool Ask) ReadDownloads()
    {
        try
        {
            var data = JsonNode.Parse(Storage.Read(DownloadFile))!.AsObject();
            var path = (string?)data["folder"];
            if (!data.ContainsKey("folder") || (path != null && (!Path.IsPathFullyQualified(path) ||
                (AccountTest || StorageTest) && path != Path.Combine(folder, "custom"))))
                throw new InvalidDataException();
            return (path, (bool)data["ask"]!);
        }
        catch (FileNotFoundException) { return (null, false); }
        catch (Exception) { return (null, true); }
    }

    async Task<JsonObject> Downloads(string? action)
    {
        var (location, ask) = ReadDownloads();
        JsonObject Settings() => new()
        {
            ["folder"] = location ?? SystemDownloads, ["system"] = location == null, ["ask"] = ask
        };
        if (action == "get") return Settings();
        if (picking) throw new InvalidOperationException();
        switch (action)
        {
            case "choose":
                picking = true;
                try
                {
                    var selected = AccountTest || StorageTest ? Path.Combine(folder, "custom") : await PickFile("folder");
                    if (closed || restarting || selected == null) return Settings();
                    location = selected;
                }
                finally { picking = false; }
                break;
            case "reset": location = null; break;
            case "ask": case "direct": ask = action == "ask"; break;
            default: throw new ArgumentOutOfRangeException(nameof(action));
        }
        Storage.Write(DownloadFile, new JsonObject { ["folder"] = location, ["ask"] = ask }.ToJsonString());
        return Settings();
    }

    [GeneratedRegex(@"^[. ]|[. ]$|[<>:""/\\|?*\p{Cc}\p{Cf}]|^(con|prn|aux|nul|com[1-9¹²³]|lpt[1-9¹²³]) *(\.|$)",
        RegexOptions.IgnoreCase | RegexOptions.CultureInvariant)]
    private static partial Regex UnsafeDownloadName();

    async Task<string?> ConfirmDownload(string origin, string directory, string name, string? reason = null)
    {
        if (AccountTest) return TestDownload(origin, directory, name);
        var prefix = string.IsNullOrEmpty(reason) ? "" : reason + "\n";
        var question = English
            ? $"{prefix}Save “{name}” from {origin}? (Choose Yes to pick a save location.)"
            : $"{prefix}{origin} から「{name}」を保存しますか？（「はい」で保存先を選びます）";
        if (MessageBox(Handle, question, "TimelineDeck Air", 0x124) != 6 || closed || restarting) return null;
        var picker = new FileSavePicker(window.Id)
        {
            SuggestedFileName = name, CommitButtonText = English ? "Save" : "保存する"
        };
        if (Directory.Exists(directory)) picker.SuggestedFolder = directory;
        var extension = Path.GetExtension(name);
        if (extension.Length > 1) SetSaveFormat(picker, window.Id, extension[1..]);
        return (await picker.PickSaveFileAsync())?.Path;
    }

    async void StartDownload(Tile tile, CoreWebView2DownloadStartingEventArgs e, bool initiated)
    {
        var deferral = e.GetDeferral();
        var navigation = tile.Navigation;
        bool Active() => !closed && !restarting && !parked && tile.Owner == this && tile.Exposed &&
            tile.Navigation == navigation && tiles.ContainsValue(tile) && tile.View.Controller?.IsVisible == true;
        try
        {
            e.Cancel = true;
            var name = Path.GetFileName(e.ResultFilePath);
            if (picking || !Active() || string.IsNullOrEmpty(name) || UnsafeDownloadName().IsMatch(name)) return;
            var (location, ask) = ReadDownloads();
            var directory = location ?? SystemDownloads;
            var operation = e.DownloadOperation;
            var safe = Path.GetExtension(name).ToLowerInvariant() is ".txt" or ".png" or ".jpg" or ".jpeg" or
                ".gif" or ".webp" or ".avif" or ".pdf" or ".mp3" or ".mp4" or ".webm" or ".wav" or ".zip";
            if (!initiated || !safe || ask || !CanDownloadTo(directory))
            {
                picking = true;
                try
                {
                    // Leave the WebView2 callback before showing a modal native dialog.
                    await Task.Yield();
                    if (!Active()) return;
                    var origin = new Uri(operation.Uri).GetLeftPart(UriPartial.Authority);
                    var reason = ask
                        ? null
                        : !CanDownloadTo(directory)
                            ? (English ? "Could not write to your download folder." : "設定した保存先フォルダーに書き込めませんでした。")
                            : !safe
                                ? (English ? "Confirming this file type for safety." : "この種類のファイルは安全のため確認しています。")
                                : !initiated
                                    ? (English ? "This page started a download automatically." : "ページが自動でダウンロードを始めました。")
                                    : null;
                    var path = await ConfirmDownload(origin, directory, name, reason);
                    if (path == null || !Active()) return;
                    if (File.Exists(path))
                    {
                        // Only a native Save As confirmation may authorize replacing a file.
                        e.ResultFilePath = path;
                        e.Cancel = false;
                        return;
                    }
                    directory = Path.GetDirectoryName(path)!;
                    name = Path.GetFileName(path);
                }
                finally { picking = false; }
            }

            // WebView2 overwrites ResultFilePath. Publish the completed file with an atomic, no-replace move.
            var pending = Path.Combine(directory, $".deck-{Guid.NewGuid()}{Path.GetExtension(name)}");
            e.ResultFilePath = pending;
            operation.StateChanged += Finished;
            void Finished(CoreWebView2DownloadOperation download, object args)
            {
                if (download.State == CoreWebView2DownloadState.InProgress) return;
                download.StateChanged -= Finished;
                if (download.State != CoreWebView2DownloadState.Completed) return;
                try { PublishDownload(pending, directory, name); }
                catch (Exception ex) { Console.Error.WriteLine(ex.Message); }
            }
            e.Cancel = false;
        }
        catch (Exception ex) { Console.Error.WriteLine(ex.Message); }
        finally
        {
            try { deferral.Complete(); }
            catch (COMException) { } // The WebView may have closed during the dialog.
        }
    }

    static bool CanDownloadTo(string directory)
    {
        try
        {
            using var probe = new FileStream(Path.Combine(directory, $".deck-{Guid.NewGuid()}.tmp"),
                FileMode.CreateNew, FileAccess.Write, FileShare.None, 1, FileOptions.DeleteOnClose);
            return true;
        }
        catch (Exception ex) when (ex is IOException or UnauthorizedAccessException) { return false; }
    }

    static void PublishDownload(string pending, string directory, string name)
    {
        var stem = Path.GetFileNameWithoutExtension(name);
        var extension = Path.GetExtension(name);
        for (int i = 0; ; i++)
        {
            var target = Path.Combine(directory, i == 0 ? name : $"{stem} ({i}){extension}");
            try { File.Move(pending, target); return; }
            catch (IOException) when (i < 999 && Path.Exists(target)) { }
        }
    }
}
