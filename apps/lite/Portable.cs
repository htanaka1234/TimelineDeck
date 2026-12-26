using System.Reflection;
using System.Diagnostics;
using System.Text.Json.Nodes;
using System.Text.Json;

namespace TimelineDeck.Lite;

sealed partial class Program
{
    static readonly string LiteVersion = typeof(Program).Assembly
        .GetCustomAttribute<AssemblyInformationalVersionAttribute>()!.InformationalVersion.Split('+')[0];
    static string? installedUpdate;
    static bool updating;
    static string updateStatus = "";
    static Update.Source updateSource;
    static Update.Candidate? candidate;
    static Update.Prepared? prepared;
    static ProcessStartInfo? packageCommand;
    static readonly CancellationTokenSource updateLifetime = new();
    static Task<Update.Prepared>? staging;
    static bool Automatic => updateSource is Update.Source.Zip or Update.Source.Setup;
    string SetupFolder => Path.Combine(folder, "Updates");

    void ReadUpdateMode()
    {
        if (ReleaseTest && !args.Contains("--auto-update-test"))
        {
            if (args.Contains("--package-test"))
                packageCommand = Update.WinGet(folder, "LocalTest.TimelineDeckLite");
            else updateSource = args.Contains("--feed-test") ? Update.Source.PreparedFeed : Update.Source.ManualFeed;
            return;
        }
        if (fixtures || StorageTest || AccountTest && !ReleaseTest) return;
        try
        {
            var file = Path.Combine(AppContext.BaseDirectory, "air-product.json");
            if (!File.Exists(file)) return;
            var m = JsonNode.Parse(Storage.Read(file));
            if (m is not JsonObject product || m["product"]?.ToString() != Update.Product ||
                m["arch"]?.ToString() != LiteArch || m["version"]?.ToString() != LiteVersion) return;
            if (!product.ContainsKey("wingetId") && !product.ContainsKey("feed") && m["launcher"]?.ToString() == "Air.exe"
                && CustomDataFolder(args) == null)
            {
                updateSource = File.Exists(Path.Combine(AppContext.BaseDirectory, "unins000.exe"))
                    ? Update.Source.Setup : Update.Source.Zip;
                if (updateSource == Update.Source.Setup) Update.ClearSetup(SetupFolder);
            }
            else if (m["wingetId"] is JsonValue id && id.TryGetValue<string>(out var package) && m["feed"] == null)
            {
                var command = Update.WinGet(Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData), package);
                if (File.Exists(command.FileName)) packageCommand = command;
            }
            else if (m["wingetId"] == null && m["feed"]?.ToString() == Update.Feed(LiteArch))
                updateSource = m["prepare"] is JsonValue flag && flag.TryGetValue<bool>(out var on) && on
                    ? Update.Source.PreparedFeed : Update.Source.ManualFeed;
        }
        catch (Exception ex) when (ex is IOException or UnauthorizedAccessException or
            JsonException or InvalidDataException or ArgumentException) { }
    }

    async Task CheckUpdates()
    {
        while (Automatic && !closed && !restarting)
        {
            await Portable("updates");
            await Task.Delay(TimeSpan.FromHours(6), updateLifetime.Token);
        }
    }

    static string ReportUpdate(string value)
    {
        updateStatus = value;
        var signal = new Signal("", "updates", value);
        foreach (var h in hosts.Where(h => h.Shell != null && !h.closed)) h.Emit("signal", signal);
        return value;
    }

    static void StopUpdates()
    {
        updateLifetime.Cancel();
        prepared?.Dispose();
        if (staging != null)
        {
            try { staging.GetAwaiter().GetResult().Dispose(); }
            catch (Exception) { }
        }
    }

    async Task<string> ApplyPrepared()
    {
        if (prepared == null) return "failed";
        installedUpdate = await prepared.Apply(Process.Start, updateLifetime.Token);
        prepared = null;
        restarting = true;
        return "ready";
    }

    async Task<string> Portable(string action)
    {
        if (updating || restarting) return updateStatus;
        updating = true;
        try
        {
            if (action == "package-update" && packageCommand is { } command)
            {
                await Task.Yield();
                if (closed || restarting) return "failed";
                if (ReleaseTest) AnswerUpdateDialog();
                var question = English
                    ? "Quit TimelineDeck Air and update using WinGet?\nReopen TimelineDeck Air after the update finishes."
                    : "TimelineDeck Air を終了して、Windows の更新ツール（WinGet）で更新しますか？\n更新が終わったら、もう一度アプリを開いてください。";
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
            if (updateSource == Update.Source.Disabled || action == "package-update") return "failed";
            if (action == "restart") return await ApplyPrepared();
            if (prepared != null) return updateStatus;
            if (action == "updates")
            {
                candidate = null;
                ReportUpdate("checking");
                if (ReleaseTest && updateSource == Update.Source.PreparedFeed && !args.Contains("--updated") && !helpActions.ContainsKey("offline"))
                {
                    helpActions["offline"] = "checked";
                    throw new HttpRequestException("Test feed offline");
                }
                if (ReleaseTest)
                    candidate = Automatic
                        ? Update.CheckReleases(Storage.Read(Path.Combine(folder, "releases.json")), LiteVersion, LiteArch, false)
                        : Update.Check(Storage.Read(Path.Combine(folder, "release.json")), LiteVersion, LiteArch);
                else candidate = await Task.Run(() => Update.Fetch(LiteVersion, LiteArch, updateSource, updateLifetime.Token));
                if (candidate == null) return ReportUpdate("current");
                if (updateSource == Update.Source.ManualFeed) return ReportUpdate("zip " + candidate.Version);
            }
            if (candidate is not { } next) return "failed";
            var parent = next.Setup ? SetupFolder : Directory.GetParent(Path.TrimEndingDirectorySeparator(AppContext.BaseDirectory))?.FullName
                ?? throw new IOException("No parent directory");
            if (updateSource == Update.Source.ManualFeed)
            {
                var destination = Path.Combine(parent, next.Folder);
                var text = English
                    ? $"Create a new folder for TimelineDeck Air {next.Version} and restart?\nYour settings and sign-ins are kept, and the current folder stays as is."
                    : $"TimelineDeck Air {next.Version} を別のフォルダーに作って再起動しますか？\n設定やログイン状態は引き継がれ、今のフォルダーもそのまま残ります。";
                // Leave the WebView2 message callback before entering a modal Windows dialog.
                await Task.Yield();
                if (closed || restarting) return "failed";
                if (ReleaseTest) AnswerUpdateDialog();
                if (MessageBox(Handle, text + "\n\n" + destination, "TimelineDeck Air", 0x124) != 6)
                    return "zip " + next.Version;
            }
            if (Root.closed || restarting) return "failed";
            ReportUpdate("downloading");
            candidate = null;
            staging = Task.Run(async () =>
            {
                if (!ReleaseTest) return await Update.Download(next, parent, updateLifetime.Token);
                await using var source = File.OpenRead(Path.Combine(folder, "release.zip"));
                return await Update.Prepare(next, source, parent, updateLifetime.Token);
            });
            var result = await staging;
            if (Root.closed || restarting || closed && updateSource == Update.Source.ManualFeed)
            {
                result.Dispose();
                return ReportUpdate("failed");
            }
            prepared = result;
            if (updateSource == Update.Source.ManualFeed) return await ApplyPrepared();
            return ReportUpdate("ready " + (next.Setup ? "installer " : "zip ") + next.Version);
        }
        catch (Exception ex) when (ex is IOException or InvalidDataException or HttpRequestException or
            JsonException or KeyNotFoundException or InvalidOperationException or
            BadImageFormatException or UnauthorizedAccessException or OperationCanceledException or ArgumentException or System.ComponentModel.Win32Exception)
        {
            prepared?.Dispose();
            prepared = null;
            return ReportUpdate("failed");
        }
        finally { updating = false; staging = null; }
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
        else if (CustomDataFolder(args) is { } custom) start.ArgumentList.Add("--data-dir=" + custom);
        using var child = Process.Start(start)!;
        if (test)
        {
            child.WaitForExit();
            Environment.ExitCode = child.ExitCode;
        }
    }
}
