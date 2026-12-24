using System.ComponentModel;
using System.Diagnostics;
using System.Security.Cryptography;
using System.Text;
using System.Text.Json;
using System.Text.Json.Nodes;

namespace TimelineDeck.Lite;

sealed class Links
{
    sealed record Browser(string Id, string Name, string Path, string? Profile = null);

    static IEnumerable<Browser> Installed()
    {
        var local = Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData);
        string[] roots = [Environment.GetFolderPath(Environment.SpecialFolder.ProgramFilesX86),
            Environment.GetFolderPath(Environment.SpecialFolder.ProgramFiles), local];
        (string Id, string Name, string File)[] known = [
            ("edge", "Microsoft Edge", @"Microsoft\Edge\Application\msedge.exe"),
            ("chrome", "Google Chrome", @"Google\Chrome\Application\chrome.exe"),
            ("firefox", "Mozilla Firefox", @"Mozilla Firefox\firefox.exe"),
            ("brave", "Brave", @"BraveSoftware\Brave-Browser\Application\brave.exe")
        ];
        foreach (var (id, name, file) in known)
        {
            var path = roots.Where(Path.IsPathFullyQualified).Select(root => Path.Combine(root, file)).FirstOrDefault(File.Exists);
            if (path == null) continue;
            yield return new(id, name, path);
            if (id != "edge") continue;
            yield return new("Default", "Edge · Default", path, "Default");
            var data = Path.Combine(local, @"Microsoft\Edge\User Data");
            if (!Path.IsPathFullyQualified(data) || !Directory.Exists(data)) continue;
            string[] dirs;
            try { dirs = Directory.GetDirectories(data, "Profile *"); }
            catch (Exception e) when (e is IOException or UnauthorizedAccessException) { continue; }
            foreach (var dir in dirs)
            {
                var profile = Path.GetFileName(dir);
                if (profile.Length > 8 && profile[8..].All(char.IsAsciiDigit))
                    yield return new(profile, "Edge · " + profile, path, profile);
            }
        }
    }

    readonly Dictionary<string, Browser> browsers = Installed().ToDictionary(b => b.Id);
    public string RegistryFile { get; }

    public Links(string folder)
    {
        // Keep executable paths beside accounts.json, outside imported and exported settings.
        RegistryFile = Path.Combine(folder, "browsers.json");
        try
        {
            if (!File.Exists(RegistryFile) || JsonNode.Parse(Storage.Read(RegistryFile)) is not JsonArray saved) return;
            foreach (var item in saved)
                if (item is JsonValue value && value.TryGetValue<string>(out var path) && Custom(path) is { } browser)
                    browsers.TryAdd(browser.Id, browser);
        }
        catch (Exception e) when (e is IOException or UnauthorizedAccessException or InvalidDataException or JsonException or ArgumentException) { }
    }

    static Browser? Custom(string path)
    {
        if (path.Length < 8 || !char.IsAsciiLetter(path[0]) || path[1] != ':' || path[2] != '\\' ||
            path.AsSpan(3).ContainsAny(':', '"', '\0') || !path.EndsWith(".exe", StringComparison.OrdinalIgnoreCase) ||
            !File.Exists(path)) return null;
        path = Path.GetFullPath(path);
        // Same ID as Electron for a manually selected Windows executable.
        var id = "browser-" + Convert.ToHexStringLower(SHA256.HashData(Encoding.UTF8.GetBytes(path.ToLowerInvariant())));
        return new(id, Path.GetFileName(path), path);
    }

    public string Select(string path)
    {
        var browser = Custom(path) ?? throw new InvalidDataException();
        foreach (var existing in browsers.Values)
            if (existing.Profile == null && string.Equals(existing.Path, browser.Path, StringComparison.OrdinalIgnoreCase))
                return existing.Id;
        var files = new JsonArray();
        foreach (var entry in browsers.Values)
            if (entry.Id.StartsWith("browser-", StringComparison.Ordinal)) files.Add((JsonNode)entry.Path);
        files.Add((JsonNode)browser.Path);
        Storage.Write(RegistryFile, files.ToJsonString());
        browsers.Add(browser.Id, browser);
        return browser.Id;
    }

    public JsonArray Choices()
    {
        var choices = new JsonArray();
        foreach (var b in browsers.Values)
        {
            var name = browsers.Values.Any(other => other.Id != b.Id && other.Name == b.Name) ? b.Path : b.Name;
            choices.Add((JsonNode)new JsonObject { ["id"] = b.Id, ["name"] = name, ["path"] = b.Path });
        }
        return choices;
    }

    internal static string BrowserFor(JsonObject state, string? profile) =>
        (string?)state["profiles"]!.AsArray().FirstOrDefault(p => (string?)p?["id"] == profile)?["edge"]
            ?? (string?)state["prefs"]?["edge"] ?? "";

    internal ProcessStartInfo? StartInfo(JsonObject state, string url, string? profile)
    {
        if (!Uri.TryCreate(url, UriKind.Absolute, out var uri) || uri.Scheme is not ("http" or "https")
            || uri.UserInfo.Length != 0 || url.Any(char.IsControl)) return null;
        if (!browsers.TryGetValue(BrowserFor(state, profile), out var browser) || !File.Exists(browser.Path))
            return new(uri.AbsoluteUri) { UseShellExecute = true };
        var info = new ProcessStartInfo(browser.Path);
        if (browser.Profile != null) info.ArgumentList.Add("--profile-directory=" + browser.Profile);
        info.ArgumentList.Add(uri.AbsoluteUri);
        return info;
    }

    public bool Open(JsonObject state, string url, string? profile)
    {
        if (StartInfo(state, url, profile) is not { } info) return false;
        try
        {
            using var process = Process.Start(info);
            return true;
        }
        catch (Exception e) when (e is Win32Exception or InvalidOperationException or IOException) { return false; }
    }
}
