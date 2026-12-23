using System.Diagnostics;
using System.Text.Json.Nodes;

namespace TimelineDeck.Lite;

sealed partial class Program
{
    static readonly string LiteVersion = typeof(Program).Assembly.GetName().Version!.ToString(3);
    static string? installedUpdate;
    static bool updating;
    Update.Candidate? candidate;

    bool CanUpdate => ReleaseTest || (!fixtures && !StorageTest && !AccountTest && HasFeed());

    static bool HasFeed()
    {
        try
        {
            var file = Path.Combine(AppContext.BaseDirectory, "lite-product.json");
            if (!File.Exists(file)) return false;
            var m = JsonNode.Parse(Storage.Read(file));
            return m is JsonObject && m["product"]?.ToString() == Update.Product &&
                m["arch"]?.ToString() == LiteArch && m["version"]?.ToString() == LiteVersion &&
                m["feed"]?.ToString() == Update.Feed(LiteArch);
        }
        catch (Exception ex) when (ex is IOException or UnauthorizedAccessException or
            System.Text.Json.JsonException or InvalidDataException or ArgumentException) { return false; }
    }

    async Task<string> Portable(string action)
    {
        if (updating || restarting || !CanUpdate) return "failed";
        updating = true;
        try
        {
            if (action == "updates")
            {
                candidate = null;
                candidate = ReleaseTest
                    ? Update.Check(Storage.Read(Path.Combine(folder, "release.json")), LiteVersion, LiteArch)
                    : await Update.Fetch(LiteVersion, LiteArch);
                return candidate == null ? "current" : "zip " + candidate.Version;
            }
            if (candidate is not { } next) return "failed";
            var parent = Directory.GetParent(Path.TrimEndingDirectorySeparator(AppContext.BaseDirectory))!.FullName;
            var destination = Path.Combine(parent, next.Folder);
            var text = (string?)state["prefs"]?["language"] == "en"
                ? $"Install TimelineDeck Lite {next.Version} and restart? The current folder will be kept."
                : $"TimelineDeck Lite {next.Version} に更新して再起動しますか？ 現在のフォルダーは残ります。";
            // Leave the WebView2 message callback before entering a modal Windows dialog.
            await Task.Yield();
            if (closed || restarting) return "failed";
            if (ReleaseTest) AnswerUpdateDialog();
            if (MessageBox(Handle, text + "\n\n" + destination, "TimelineDeck Lite", 0x124) != 6)
                return "zip " + next.Version;
            candidate = null;
            string exe;
            if (ReleaseTest)
            {
                await using var source = File.OpenRead(Path.Combine(folder, "release.zip"));
                exe = await Update.Install(next, source, parent);
            }
            else exe = await Update.Download(next, parent);
            if (closed || restarting) return "failed";
            restarting = true;
            installedUpdate = exe;
            return "ready";
        }
        catch (Exception ex) when (ex is IOException or InvalidDataException or HttpRequestException or
            BadImageFormatException or UnauthorizedAccessException or OperationCanceledException or ArgumentException)
        {
            return "failed";
        }
        finally { updating = false; }
    }

    static void StartUpdated(string[] args)
    {
        var start = new ProcessStartInfo(installedUpdate!) { WorkingDirectory = Path.GetDirectoryName(installedUpdate!)! };
        var test = args.Contains("--verify-accounts") && args.Contains("--verify-release");
        if (test)
        {
            start.ArgumentList.Add("--verify-accounts");
            start.ArgumentList.Add("--verify-release");
            start.ArgumentList.Add("--updated");
        }
        using var child = Process.Start(start)!;
        if (test)
        {
            child.WaitForExit();
            Environment.ExitCode = child.ExitCode;
        }
    }
}
