using System.Diagnostics;
using System.IO.Compression;
using System.Net.Http;
using System.Reflection.PortableExecutable;
using System.Security.Cryptography;
using System.Text;
using System.Text.Json;
using System.Text.RegularExpressions;

namespace TimelineDeck.Lite;

static class Update
{
    public const string Product = "TimelineDeck.Air";
    const string Releases = "https://github.com/htanaka1234/TimelineDeck-Air/releases/";
    const string GitHub = "https://api.github.com/repos/htanaka1234/TimelineDeck/releases?per_page=20";
    const string Assets = "https://github.com/htanaka1234/TimelineDeck/releases/download/";
    const int FeedLimit = 64 * 1024, ReleasesLimit = 4 * 1024 * 1024;
    const int AssetLimit = 256 * 1024 * 1024, ExpandedLimit = 800 * 1024 * 1024;
    public enum Source { Disabled, ManualFeed, PreparedFeed, Zip, Setup }

    static string Architecture(string arch) => arch is "x64" or "arm64" ? arch : throw new InvalidDataException("Unsupported CPU");
    public static string Feed(string arch) => $"{Releases}latest/download/air-{Architecture(arch)}.json";

    public static System.Diagnostics.ProcessStartInfo WinGet(string local, string id)
    {
        if (!Regex.IsMatch(id, @"\A[A-Za-z0-9_][A-Za-z0-9_-]*(\.[A-Za-z0-9_-]+)+\z") || !Path.IsPathFullyQualified(local))
            throw new InvalidDataException("Invalid WinGet configuration");
        return new(Path.Combine(local, "Microsoft", "WindowsApps", "winget.exe"))
        {
            UseShellExecute = false,
            ArgumentList = { "upgrade", "--id", id, "--exact" }
        };
    }

    static JsonElement Metadata(string json)
    {
        try
        {
            using var doc = JsonDocument.Parse(json, new JsonDocumentOptions { AllowDuplicateProperties = false });
            if (doc.RootElement.ValueKind == JsonValueKind.Object && Text(doc.RootElement, "product") == Product)
                return doc.RootElement.Clone();
        }
        catch (JsonException ex) { throw new InvalidDataException("Invalid release metadata", ex); }
        throw new InvalidDataException("Wrong product");
    }

    static string Text(JsonElement data, string name) =>
        data.TryGetProperty(name, out var value) && value.ValueKind == JsonValueKind.String
            ? value.GetString()! : throw new InvalidDataException(name);

    static string FileName(string version, string arch, bool setup) => setup
        ? $"TimelineDeck-Air-Setup-{version}-{arch}.exe" : $"TimelineDeck-Air-{version}-win-{arch}.zip";

    public sealed class Candidate
    {
        public string Version { get; }
        public string Arch { get; }
        public string Url { get; }
        public string Sha256 { get; }
        public long Size { get; }
        public Source Mode { get; }
        public bool Setup => Mode == Source.Setup;
        internal string Folder => $"TimelineDeck-Air-{Version}-win-{Arch}";

        internal Candidate(JsonElement data, string version, string arch, Source source)
        {
            Version = version;
            Arch = Architecture(arch);
            Mode = source;
            var github = source is Source.Zip or Source.Setup;
            Url = (github ? Assets : Releases + "download/") + $"v{version}/{FileName(version, arch, Setup)}";
            Sha256 = Text(data, github ? "digest" : "sha256");
            if (github)
            {
                if (!Sha256.StartsWith("sha256:", StringComparison.Ordinal)) throw new InvalidDataException("Missing GitHub SHA-256 digest");
                Sha256 = Sha256[7..];
            }
            if (Text(data, github ? "browser_download_url" : "url") != Url ||
                Sha256.Length != 64 || !Sha256.All(Uri.IsHexDigit) ||
                !data.TryGetProperty("size", out var size) || size.ValueKind != JsonValueKind.Number ||
                !size.TryGetInt64(out long bytes) || bytes is <= 0 or > AssetLimit)
                throw new InvalidDataException("Invalid Air release asset");
            Size = bytes;
        }
    }

    public static Candidate? Check(string json, string currentVersion, string arch)
    {
        var data = Metadata(json);
        if (Text(data, "arch") != arch) throw new InvalidDataException("Wrong feed architecture");
        var candidate = new Candidate(data, Text(data, "version"), arch, Source.ManualFeed);
        if (ReleaseVersion(candidate.Version) is not { Channel: Channel.Stable } next || ReleaseVersion(currentVersion) is not { } current)
            throw new InvalidDataException("Invalid feed version");
        return next.CompareTo(current) > 0 ? candidate : null;
    }

    enum Channel { Alpha, Beta, Stable }

    static (Version Core, Channel Channel, Version? Serial)? ReleaseVersion(string version)
    {
        var parts = version.Split('-', 2);
        if (!Version.TryParse(parts[0], out var core) || core.Build < 0 || core.Revision >= 0 || core.ToString() != parts[0])
            return null;
        if (parts.Length == 1) return (core, Channel.Stable, null);
        var pre = parts[1].Split('.', 2);
        if (pre.Length != 2 || pre[0] is not ("alpha" or "beta")) return null;
        var channel = pre[0] == "beta" ? Channel.Beta : Channel.Alpha;
        var suffix = "0." + pre[1];
        return Version.TryParse(suffix, out var serial) && serial.ToString() == suffix ? (core, channel, serial) : null;
    }

    public static Candidate? CheckReleases(string json, string currentVersion, string arch, bool setup)
    {
        var current = ReleaseVersion(currentVersion) ?? throw new InvalidDataException("Invalid installed version");
        using var doc = JsonDocument.Parse(json, new JsonDocumentOptions { AllowDuplicateProperties = false });
        var best = current;
        bool newer = false;
        string? version = null;
        JsonElement asset = default;
        foreach (var release in doc.RootElement.EnumerateArray())
        {
            if (release.GetProperty("draft").GetBoolean()) continue;
            var tag = Text(release, "tag_name");
            if (!tag.StartsWith('v') || ReleaseVersion(tag[1..]) is not { } parsed ||
                parsed.Channel < current.Channel || current.Channel == Channel.Stable && release.GetProperty("prerelease").GetBoolean() ||
                parsed.CompareTo(best) <= 0) continue;
            newer = true;
            var name = FileName(tag[1..], arch, setup);
            foreach (var item in release.GetProperty("assets").EnumerateArray())
            {
                if (Text(item, "name") != name) continue;
                best = parsed;
                version = tag[1..];
                asset = item;
                break;
            }
        }
        if (!newer) return null;
        if (version == null) throw new InvalidDataException("Missing Air release asset");
        return new Candidate(asset, version, arch, setup ? Source.Setup : Source.Zip);
    }

    static readonly HttpClient Client = new(new HttpClientHandler { AllowAutoRedirect = false, UseCookies = false });

    internal static bool AllowedRedirect(Uri target, string url)
    {
        if (!target.IsAbsoluteUri || target.Scheme != "https" || !target.IsDefaultPort || target.UserInfo != "") return false;
        if (target.Host == "release-assets.githubusercontent.com") return url != GitHub;
        if (!url.StartsWith(Releases + "latest/download/", StringComparison.Ordinal)) return false;
        var prefix = Releases + "download/v";
        var suffix = url[url.LastIndexOf('/')..];
        var next = target.AbsoluteUri;
        return next.StartsWith(prefix, StringComparison.Ordinal) && next.EndsWith(suffix, StringComparison.Ordinal)
            && next.Length > prefix.Length + suffix.Length &&
            Version.TryParse(next[prefix.Length..^suffix.Length], out _);
    }

    static async Task<HttpResponseMessage> Request(string url, long limit, CancellationToken token)
    {
        var next = new Uri(url);
        for (int i = 0; i < 3; i++)
        {
            using var request = new HttpRequestMessage(HttpMethod.Get, next);
            request.Headers.UserAgent.ParseAdd("TimelineDeck-Air");
            var response = await Client.SendAsync(request, HttpCompletionOption.ResponseHeadersRead, token);
            if (response.StatusCode == System.Net.HttpStatusCode.OK && !(response.Content.Headers.ContentLength > limit))
                return response;
            using (response)
            {
                if ((int)response.StatusCode is not (301 or 302 or 303 or 307 or 308) ||
                    response.Headers.Location is not { } location || !AllowedRedirect(location, url)) break;
                next = location;
            }
        }
        throw new InvalidDataException("Unexpected release response");
    }

    public static async Task<Candidate?> Fetch(string currentVersion, string arch, Source source, CancellationToken token)
    {
        using var timeout = CancellationTokenSource.CreateLinkedTokenSource(token);
        timeout.CancelAfter(TimeSpan.FromSeconds(60));
        var github = source is Source.Zip or Source.Setup;
        var limit = github ? ReleasesLimit : FeedLimit;
        using var response = await Request(github ? GitHub : Feed(arch), limit, timeout.Token);
        var stream = await response.Content.ReadAsStreamAsync(timeout.Token);
        var bytes = new byte[limit + 1];
        int n = await stream.ReadAtLeastAsync(bytes, bytes.Length, false, timeout.Token);
        if (n > limit) throw new InvalidDataException("Feed too large");
        var json = Encoding.UTF8.GetString(bytes, 0, n);
        return github ? CheckReleases(json, currentVersion, arch, source == Source.Setup) : Check(json, currentVersion, arch);
    }

    public static async Task<Prepared> Download(Candidate candidate, string parentFolder, CancellationToken token = default)
    {
        // The limit covers the response headers. Copy watches the data that follows.
        using var timeout = CancellationTokenSource.CreateLinkedTokenSource(token);
        timeout.CancelAfter(StallLimit);
        using var response = await Request(candidate.Url, candidate.Size, timeout.Token);
        return await Prepare(candidate, await response.Content.ReadAsStreamAsync(token), parentFolder, token);
    }

    // Slow connections may take as long as they need. Give up only when no data arrives.
    static readonly TimeSpan StallLimit = TimeSpan.FromMinutes(1);

    internal static async Task Copy(Stream input, Stream output, long size, byte[] buffer, CancellationToken token, TimeSpan? stallLimit = null)
    {
        using var stall = CancellationTokenSource.CreateLinkedTokenSource(token);
        while (true)
        {
            stall.CancelAfter(stallLimit ?? StallLimit);
            int n = await input.ReadAsync(buffer.AsMemory(0, (int)Math.Min(size + 1, buffer.Length)), stall.Token);
            stall.CancelAfter(Timeout.InfiniteTimeSpan);
            if (n > size || n == 0 && size != 0) throw new InvalidDataException("Unexpected file length");
            if (n == 0) return;
            await output.WriteAsync(buffer.AsMemory(0, n), token);
            size -= n;
        }
    }

    public static async Task<string> Install(Candidate candidate, Stream source, string parentFolder, CancellationToken token = default)
    {
        using var prepared = await Prepare(candidate, source, parentFolder, token);
        return (await prepared.Apply(token: token))!;
    }

    public sealed class Prepared(Candidate candidate, string stage, string destination, FileStream? zip = null) : IDisposable
    {
        bool applied;
        public async Task<string?> Apply(Func<ProcessStartInfo, Process?>? start = null, CancellationToken token = default)
        {
            if (applied) throw new InvalidOperationException("Update already applied");
            if (candidate.Setup)
            {
                using var file = File.OpenRead(stage);
                if (!Convert.ToHexString(SHA256.HashData(file)).Equals(candidate.Sha256, StringComparison.OrdinalIgnoreCase))
                    throw new InvalidDataException("Installer checksum mismatch");
                var info = new ProcessStartInfo(stage)
                {
                    UseShellExecute = false,
                    ArgumentList = { "/SILENT", "/NORESTART", "/NOCLOSEAPPLICATIONS", $"/UPDATEPID={Environment.ProcessId}", "/DIR=" + destination }
                };
                using var process = start?.Invoke(info) ?? throw new IOException("Cannot start Air installer");
                applied = true;
                return null;
            }
            using (zip)
                await Extract(candidate, zip!, stage, destination, token);
            applied = true;
            return Path.Combine(destination, "Air.exe");
        }

        public void Dispose()
        {
            zip?.Dispose();
            if (!applied && candidate.Setup) ClearSetup(Path.GetDirectoryName(stage)!);
        }
    }

    static string SetupFile(string parent) => Path.Combine(parent, "TimelineDeck-Air-Setup.exe");

    public static void ClearSetup(string parent)
    {
        try { File.Delete(SetupFile(parent)); }
        catch (Exception ex) when (ex is IOException or UnauthorizedAccessException) { }
    }

    static async Task VerifyDownload(Candidate candidate, Stream source, FileStream file, byte[] buffer, CancellationToken token)
    {
        await Copy(source, file, candidate.Size, buffer, token);
        file.Position = 0;
        var digest = await SHA256.HashDataAsync(file, token);
        if (!Convert.ToHexString(digest).Equals(candidate.Sha256, StringComparison.OrdinalIgnoreCase))
            throw new InvalidDataException("Air checksum mismatch");
    }

    public static async Task<Prepared> Prepare(Candidate candidate, Stream source, string parentFolder, CancellationToken token = default)
    {
        var parent = Path.GetFullPath(parentFolder);
        Directory.CreateDirectory(parent);
        var buffer = new byte[81920];
        if (candidate.Setup)
        {
            var path = SetupFile(parent);
            ClearSetup(parent);
            try
            {
                using var output = new FileStream(path, FileMode.CreateNew, FileAccess.ReadWrite, FileShare.None, 4096, true);
                await VerifyDownload(candidate, source, output, buffer, token);
                return new Prepared(candidate, path, Path.TrimEndingDirectorySeparator(AppContext.BaseDirectory));
            }
            catch
            {
                ClearSetup(parent);
                throw;
            }
        }
        var destination = Path.Combine(parent, candidate.Folder);
        if (Path.Exists(destination))
        {
            if (candidate.Mode != Source.Zip) throw new IOException("Version already exists");
            destination += "-" + Guid.NewGuid().ToString("N")[..8];
        }
        var stage = Path.Combine(parent, ".lite-" + Guid.NewGuid());
        var zip = new FileStream(stage + ".zip", FileMode.CreateNew, FileAccess.ReadWrite, FileShare.None,
            4096, FileOptions.Asynchronous | FileOptions.DeleteOnClose);
        try
        {
            await VerifyDownload(candidate, source, zip, buffer, token);
            return new Prepared(candidate, stage, destination, zip);
        }
        catch
        {
            zip.Dispose();
            throw;
        }
    }

    static async Task Extract(Candidate candidate, FileStream zip, string stage, string destination, CancellationToken token)
    {
        var buffer = new byte[81920];
        zip.Position = 0;
        using var archive = new ZipArchive(zip, ZipArchiveMode.Read, true);
        if (archive.Entries.Count > 5000) throw new InvalidDataException("Too many entries");
        Directory.CreateDirectory(stage);
        try
        {
            long remaining = ExpandedLimit;
            foreach (var entry in archive.Entries)
            {
                token.ThrowIfCancellationRequested();
                var name = entry.FullName;
                bool directory = name.EndsWith('/');
                var parts = (directory ? name[..^1] : name).Split('/');
                if (parts.Any(UnsafePart) || ((entry.ExternalAttributes >> 16) & 0xf000) == 0xa000 ||
                    (entry.ExternalAttributes & (int)FileAttributes.ReparsePoint) != 0 ||
                    entry.Length > remaining || directory && entry.Length != 0)
                    throw new InvalidDataException("Unsafe ZIP entry");
                if (directory) continue;
                remaining -= entry.Length;
                var path = Path.Combine(stage, name);
                Directory.CreateDirectory(Path.GetDirectoryName(path)!);
                using var input = entry.Open();
                using var output = new FileStream(path, FileMode.CreateNew, FileAccess.Write, FileShare.None, 4096, true);
                await Copy(input, output, entry.Length, buffer, token);
            }
            Validate(stage, candidate);
            token.ThrowIfCancellationRequested();
            Directory.Move(stage, destination);
        }
        catch
        {
            Directory.Delete(stage, true);
            throw;
        }
    }

    internal static bool UnsafePart(string part) => part.Length == 0 || part.EndsWith('.') || part.EndsWith(' ') ||
        part.Any(c => c < ' ' || "\\:*\"?<>|".Contains(c)) ||
        Regex.IsMatch(part, @"^(CON|PRN|AUX|NUL|COM[0-9¹²³]|LPT[0-9¹²³]) *(\.|$)", RegexOptions.IgnoreCase | RegexOptions.CultureInvariant);

    // Use the installed app's build inputs, never a list supplied by the downloaded ZIP.
    internal static IEnumerable<string> Scripts()
    {
        using var stream = typeof(Update).Assembly.GetManifestResourceStream("Air.Scripts")!;
        using var scripts = JsonDocument.Parse(stream);
        foreach (var script in scripts.RootElement.EnumerateObject()) yield return $"dist/{script.Name}.js";
    }

    static void Validate(string stage, Candidate candidate)
    {
        var path = Path.Combine(stage, "air-product.json");
        if (!File.Exists(path) || new FileInfo(path).Length > FeedLimit) throw new InvalidDataException("Missing product metadata");
        var data = Metadata(File.ReadAllText(path));
        if (Text(data, "version") != candidate.Version || Text(data, "arch") != candidate.Arch)
            throw new InvalidDataException("Wrong ZIP metadata");
        foreach (var file in Scripts())
            if (!File.Exists(Path.Combine(stage, file)) || new FileInfo(Path.Combine(stage, file)).Length == 0)
                throw new InvalidDataException("Missing Air script: " + file);
        using var exe = File.OpenRead(Path.Combine(stage, "Air.exe"));
        using var pe = new PEReader(exe);
        if (pe.PEHeaders.PEHeader == null || pe.PEHeaders.IsDll ||
            pe.PEHeaders.CoffHeader.Machine != (candidate.Arch == "arm64" ? Machine.Arm64 : Machine.Amd64))
            throw new InvalidDataException("Wrong Air executable");
    }
}
