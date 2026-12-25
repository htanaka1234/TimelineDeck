using Microsoft.Web.WebView2.Core;
using System.Text.Json;
using System.Text.Json.Nodes;

namespace TimelineDeck.Lite;

sealed partial class Program
{
    Storage storage = null!;
    StoragePaths paths = null!;
    CoreWebView2Environment sessions = null!;
    JsonObject? startup;
    bool firstLogin;
    string scope = "";
    string? warning;
    static bool restarting, picking;
    bool StorageTest => args.Contains("--verify-storage") || args.Contains("--storage-perf") || StartTest;
    string ElectronFile => StorageTest || AccountTest
        ? Path.Combine(folder, "electron", "deck.json")
        : Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.ApplicationData), "TimelineDeck", "deck.json");

    static JsonObject PathValues(StoragePaths value) =>
        new() { ["profile"] = value.profile, ["session"] = value.session };

    // The original L04 user data directory remains usable. Keep custom roots separate from other apps.
    string BrowserFolder(string root) => string.Equals(root, folder, StringComparison.OrdinalIgnoreCase)
        ? folder : Path.Combine(root, "TimelineDeckLite.WebView2");

    string DataPath(string value)
    {
        if (!Path.IsPathFullyQualified(value) || !char.IsAsciiLetter(value[0]) || value[1] != ':' ||
            value.AsSpan(2).Contains(':')) throw new InvalidDataException();
        var path = Path.TrimEndingDirectorySeparator(Path.GetFullPath(value));
        if (path == Path.GetPathRoot(path) || path.StartsWith(AppContext.BaseDirectory, StringComparison.OrdinalIgnoreCase) ||
            string.Equals(path, Path.TrimEndingDirectorySeparator(AppContext.BaseDirectory), StringComparison.OrdinalIgnoreCase))
            throw new InvalidDataException();
        if (StorageTest && !path.StartsWith(folder + Path.DirectorySeparatorChar, StringComparison.OrdinalIgnoreCase) &&
            path != folder) throw new InvalidDataException();
        return path;
    }

    // The switches override the setting. It is not validated yet when the browser starts. Unset means on.
    bool UsesHardware(JsonObject? settings) => args.Contains("--hardware") || !args.Contains("--software") &&
        !(settings?["prefs"] is JsonObject prefs && prefs["hardwareAcceleration"]?.ToString() == "false");

    // WebView2 refuses a controller while a browser with other arguments still uses the
    // same folder. The last one can outlive its Air for a moment, so let it leave first.
    async Task WaitForOldBrowser()
    {
        var record = Path.Combine(folder, "graphics.txt");
        var mode = hardware ? "hardware" : "software";
        try { if (File.ReadAllText(record) == mode) return; }
        catch (Exception ex) when (ex is IOException or UnauthorizedAccessException) { }
        // Chromium deletes this file when its browser process ends.
        var locks = new[] { paths.profile, paths.session }.Distinct(StringComparer.OrdinalIgnoreCase)
            .Select(root => Path.Combine(BrowserFolder(root), "EBWebView", "lockfile")).ToArray();
        var waited = System.Diagnostics.Stopwatch.StartNew();
        while (locks.Any(File.Exists))
        {
            if (waited.Elapsed > TimeSpan.FromSeconds(10)) return;
            await Task.Delay(50);
        }
        try { File.WriteAllText(record, mode); }
        catch (Exception ex) when (ex is IOException or UnauthorizedAccessException) { }
    }

    StoragePaths ReadPaths(JsonNode node) =>
        new(DataPath((string)node["profile"]!), DataPath((string)node["session"]!));

    static bool BadInput(Exception ex) => ex is InvalidDataException or JsonException or InvalidOperationException
        or ArgumentException or InvalidCastException or FormatException or NotSupportedException;

    void Recover()
    {
        warning = Path.GetFileName(storage.Quarantine());
        startup = null;
        paths = new(folder, folder);
        scope = "";
        retired.Clear();
        cleanup.Clear();
    }

    void ReadStorage()
    {
        paths = new(folder, folder);
        storage = new Storage(AccountFile);
        Mark("settings");
        if (fixtures) return;
        if (!File.Exists(AccountFile))
        {
            firstLogin = StorageTest ? StoragePhase is "electron-first" or "isolated" : !AccountTest || args.Contains("--first-login");
            return;
        }
        try
        {
            var data = JsonNode.Parse(Storage.Read(AccountFile)) as JsonObject ?? throw new InvalidDataException();
            startup = data["state"] as JsonObject ?? throw new InvalidDataException();
            if (data["storage"] != null) paths = ReadPaths(data["storage"]!);
            scope = (string?)data["scope"] ?? "";
            if (scope != "" && !Guid.TryParseExact(scope, "D", out _)) throw new InvalidDataException();
            static void ReadIds(JsonNode? node, HashSet<string> ids)
            {
                if (node is not JsonArray values) throw new InvalidDataException();
                foreach (var id in values)
                {
                    if (!Guid.TryParseExact((string?)id, "D", out var guid)) throw new InvalidDataException();
                    ids.Add(guid.ToString());
                }
            }
            ReadIds(data["retired"], retired);
            ReadIds(data["cleanup"], cleanup);
        }
        catch (Exception ex) when (BadInput(ex)) { Recover(); }
    }

    async Task<JsonObject?> ParseSettings(string text)
    {
        var result = await Shell.ExecuteScriptAsync($"readLiteSettings({LiteJson.Encode(text)})");
        return result == "\"invalid\"" ? null : JsonNode.Parse(result) as JsonObject
            ?? throw new InvalidOperationException("Settings parser unavailable");
    }

    async Task RestoreStartup()
    {
        if (firstLogin && CustomDataFolder(args) == null)
        {
            try
            {
                if (File.Exists(ElectronFile) && await ParseSettings(Storage.Read(ElectronFile)) is { } imported)
                {
                    scope = Guid.NewGuid().ToString();
                    SaveAccounts(imported);
                    state = imported;
                    deck = (string)state["active"]!;
                    firstLogin = false;
                }
            }
            catch (Exception ex) when (BadInput(ex) || ex is IOException or UnauthorizedAccessException)
            {
                Console.Error.WriteLine("Could not import Electron settings: " + ex.Message);
            }
            return;
        }
        if (startup == null) return;
        var saved = await ParseSettings(startup.ToJsonString());
        if (saved == null || saved["profiles"]!.AsArray().Any(p =>
            cleanup.Contains((string)p!["id"]!) || retired.Contains((string)p!["id"]!)))
        {
            ReleaseFirstColumn();
            Recover();
            ClearTiles();
            return;
        }
        if (CanCache) validatedKey = LayoutKey(startup);
        startup = null;
        state = saved;
        deck = (string)state["active"]!;
        ValidateFirstColumn();
        foreach (var id in retired.Concat(cleanup)) panels.Retire(id);
        foreach (var id in cleanup.ToArray()) await Discard(id, saved);
    }

    async Task<object?> Choose(string kind)
    {
        try
        {
            var file = kind == "electron" ? ElectronFile :
                StorageTest || AccountTest && kind == "browser" ? TestPick(kind) : await PickFile(kind);
            if (file == null || kind == "folder") return file;
            if (kind == "browser")
            {
                if (closed || restarting) return null;
                var id = browsers!.Select(file);
                var signal = new Signal("", "browsers", browsers.Choices().ToJsonString());
                foreach (var h in hosts.Where(h => h.Shell != null && !h.closed)) h.Emit("signal", signal);
                return id;
            }
            if (kind is "open" or "electron") storage.Reset();
            if (kind == "save")
            {
                var target = Path.GetFullPath(file);
                if (string.Equals(target, AccountFile, StringComparison.OrdinalIgnoreCase) ||
                    string.Equals(target, browsers!.RegistryFile, StringComparison.OrdinalIgnoreCase) ||
                    string.Equals(target, DownloadFile, StringComparison.OrdinalIgnoreCase) ||
                    target.StartsWith(AddonRoot + Path.DirectorySeparatorChar, StringComparison.OrdinalIgnoreCase) ||
                    !file.EndsWith(".json", StringComparison.OrdinalIgnoreCase)) throw new InvalidDataException();
                Storage.Write(file, state.ToJsonString());
                return true;
            }
            var imported = await ParseSettings(Storage.Read(file));
            if (imported == null) return "invalid";
            return new JsonObject
            {
                ["id"] = storage.Select(imported), ["file"] = Path.GetFileName(file),
                ["decks"] = imported["decks"]!.AsArray().Count,
                ["profiles"] = imported["profiles"]!.AsArray().Count,
                ["storage"] = PathValues(paths)
            };
        }
        catch (Exception ex) when (BadInput(ex) || ex is IOException or UnauthorizedAccessException or System.Runtime.InteropServices.COMException)
        {
            if (kind is "open" or "electron")
            {
                storage.Reset();
                return "invalid";
            }
            throw;
        }
    }

    bool reuseBrowser;
    const string Handoff = "TIMELINE_LITE_HANDOFF";

    static System.Diagnostics.ProcessStartInfo RestartInfo(string[] args)
    {
        var start = new System.Diagnostics.ProcessStartInfo(Environment.ProcessPath!);
        foreach (var arg in args) start.ArgumentList.Add(arg);
        return start;
    }

    static void SignalControllerReady()
    {
        if (!Guid.TryParse(Environment.GetEnvironmentVariable(Handoff), out var id)) return;
        Environment.SetEnvironmentVariable(Handoff, null);
        if (EventWaitHandle.TryOpenExisting(Handoff + id, out var ready))
            using (ready) ready.Set();
    }

    async void RestartAfterStorage()
    {
        if (closed) return;
        var verify = StoragePhase == "legacy";
        if (!reuseBrowser || AccountTest || (StorageTest && !verify))
        {
            relaunch = !StorageTest && !AccountTest;
            Root.window.Destroy();
            return;
        }

        // Keep only the shell alive until the new process owns a controller.
        // Guest profiles and all settings are reopened by the new host.
        try
        {
            var id = Guid.NewGuid();
            using var ready = new EventWaitHandle(false, EventResetMode.ManualReset, Handoff + id);
            var start = RestartInfo(args);
            start.Environment[Handoff] = id.ToString();
            if (verify)
            {
                start.Environment["LITE_STORAGE_PHASE"] = "migrated";
                start.RedirectStandardOutput = true;
                Log("handoff", ("browser", Shell.BrowserProcessId));
            }
            foreach (var h in hosts)
            {
                h.ClearTiles();
                h.window.Hide();
            }
            Root.accountLock?.Dispose();
            using var child = System.Diagnostics.Process.Start(start)!;
            // Keep dispatching WebView2 messages. Never retain the old shell indefinitely
            // if the next process fails during startup.
            await Task.Run(() => ready.WaitOne(TimeSpan.FromSeconds(5)));
            if (verify)
            {
                ui.Close();
                ui = null!;
                Console.Write(await child.StandardOutput.ReadToEndAsync().WaitAsync(TimeSpan.FromSeconds(30)));
                await child.WaitForExitAsync();
                Environment.ExitCode = child.ExitCode;
            }
        }
        catch (Exception ex) { Fail(ex); }
        finally { if (!closed) Root.window.Destroy(); }
    }

    bool ApplyStorage(JsonObject request)
    {
        if (hosts.Any(h => h.panels.Pending != null) || request["paths"] is not JsonObject values) return false;
        try
        {
            var next = ReadPaths(values);
            var token = (string?)request["restore"];
            var updated = token == null ? state : storage.Candidate(token);
            if (updated == null) return false;
            foreach (var root in new HashSet<string>(StringComparer.OrdinalIgnoreCase) { next.profile, next.session })
            {
                var dir = BrowserFolder(root);
                Directory.CreateDirectory(dir);
                using var probe = new FileStream(Path.Combine(dir, Guid.NewGuid() + ".tmp"),
                    FileMode.CreateNew, FileAccess.Write, FileShare.None, 1, FileOptions.DeleteOnClose);
            }
            SaveAccounts(updated, next, token != null);
            // A running browser cannot take different arguments.
            reuseBrowser = next == paths && UsesHardware(updated) == hardware;
            storage.Reset();
            return true;
        }
        catch (Exception ex) when (BadInput(ex) || ex is IOException or UnauthorizedAccessException) { return false; }
    }
}
