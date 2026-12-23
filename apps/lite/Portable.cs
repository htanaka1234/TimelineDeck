using System.Reflection;
using System.Diagnostics;
using System.Text.Json.Nodes;

namespace TimelineDeck.Lite;

sealed partial class Program
{
    static readonly string LiteVersion = typeof(Program).Assembly
        .GetCustomAttribute<AssemblyInformationalVersionAttribute>()!.InformationalVersion.Split('+')[0];
    static string? installedUpdate;
    static bool updating;
    Update.Candidate? candidate;

    static Update.Prepared? prepared;
    bool useFeed, prepareUpdate;
    ProcessStartInfo? packageCommand;

    void ReadUpdateMode()
    {
        if (ReleaseTest)
        {
            if (args.Contains("--package-test"))
                packageCommand = Update.WinGet(folder, "LocalTest.TimelineDeckLite");
            else useFeed = true;
            prepareUpdate = args.Contains("--feed-test");
            return;
        }
        if (fixtures || StorageTest || AccountTest) return;
        try
        {
            var file = Path.Combine(AppContext.BaseDirectory, "air-product.json");
            if (!File.Exists(file)) return;
            var m = JsonNode.Parse(Storage.Read(file));
            if (m is not JsonObject || m["product"]?.ToString() != Update.Product ||
                m["arch"]?.ToString() != LiteArch || m["version"]?.ToString() != LiteVersion) return;
            if (m["wingetId"] is JsonValue id && id.TryGetValue<string>(out var package) && m["feed"] == null)
            {
                var command = Update.WinGet(Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData), package);
                if (File.Exists(command.FileName)) packageCommand = command;
            }
            useFeed = m["wingetId"] == null && m["feed"]?.ToString() == Update.Feed(LiteArch);
            prepareUpdate = useFeed && m["prepare"] is JsonValue flag && flag.TryGetValue<bool>(out var on) && on;
        }
        catch (Exception ex) when (ex is IOException or UnauthorizedAccessException or
            System.Text.Json.JsonException or InvalidDataException or ArgumentException) { }
    }

    string ApplyPrepared()
    {
        if (prepared == null) return "failed";
        installedUpdate = prepared.Apply();
        prepared = null;
        restarting = true;
        return "ready";
    }

    async Task<string> Portable(string action)
    {
        if (updating || restarting) return "failed";
        updating = true;
        try
        {
            bool english = (string?)state["prefs"]?["language"] == "en";
            if (action == "package-update" && packageCommand is { } command)
            {
                await Task.Yield();
                if (closed || restarting) return "failed";
                if (ReleaseTest) AnswerUpdateDialog();
                var question = english ? "Exit and update via WinGet?" : "アプリを終了し、WinGet で更新しますか？";
                if (MessageBox(Handle, question + "\n\n" + command.ArgumentList[2], "TimelineDeck Air", 0x124) != 6) return "";
                if (ReleaseTest) Log("package-start", ("arguments", string.Join(" ", command.ArgumentList)));
                else
                {
                    using var process = Process.Start(command);
                    if (process == null) return "failed";
                }
                restarting = true;
                return "";
            }
            if (!useFeed || action == "package-update") return "failed";
            if (action == "restart") return ApplyPrepared();
            if (prepared != null) return "ready";
            if (action == "updates")
            {
                candidate = null;
                if (ReleaseTest && prepareUpdate && !args.Contains("--updated") && !helpActions.ContainsKey("offline"))
                {
                    helpActions["offline"] = "checked";
                    throw new HttpRequestException("Test feed offline");
                }
                candidate = ReleaseTest
                    ? Update.Check(Storage.Read(Path.Combine(folder, "release.json")), LiteVersion, LiteArch)
                    : await Update.Fetch(LiteVersion, LiteArch);
                if (candidate == null) return "current";
                if (!prepareUpdate) return "zip " + candidate.Version;
            }
            if (candidate is not { } next) return "failed";
            var parent = Directory.GetParent(Path.TrimEndingDirectorySeparator(AppContext.BaseDirectory))!.FullName;
            var destination = Path.Combine(parent, next.Folder);
            var text = (string?)state["prefs"]?["language"] == "en"
                ? $"Install TimelineDeck Air {next.Version} and restart? The current folder will be kept."
                : $"TimelineDeck Air {next.Version} に更新して再起動しますか？ 現在のフォルダーは残ります。";
            // Leave the WebView2 message callback before entering a modal Windows dialog.
            await Task.Yield();
            if (closed || restarting) return "failed";
            if (!prepareUpdate)
            {
                if (ReleaseTest) AnswerUpdateDialog();
                if (MessageBox(Handle, text + "\n\n" + destination, "TimelineDeck Air", 0x124) != 6)
                    return "zip " + next.Version;
            }
            else Emit("signal", new Signal("", "updates", "downloading"));
            candidate = null;
            Update.Prepared result;
            if (ReleaseTest)
            {
                await using var source = File.OpenRead(Path.Combine(folder, "release.zip"));
                result = await Update.Prepare(next, source, parent);
            }
            else result = await Update.Download(next, parent);
            if (closed || restarting) { result.Dispose(); return "failed"; }
            prepared = result;
            return prepareUpdate ? "ready" : ApplyPrepared();
        }
        catch (Exception ex) when (ex is IOException or InvalidDataException or HttpRequestException or
            BadImageFormatException or UnauthorizedAccessException or OperationCanceledException or ArgumentException or System.ComponentModel.Win32Exception)
        {
            prepared?.Dispose();
            prepared = null;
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
