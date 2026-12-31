using System.IO.Compression;
using System.Security.Cryptography;
using System.Text.Json.Nodes;
using Xunit;

namespace TimelineDeck.Lite;

public class UpdateTests : IDisposable
{
    const string Releases = "https://github.com/htanaka1234/TimelineDeck-Air/releases/";
    const string Asset = Releases + "download/v1.10.0/TimelineDeck-Air-1.10.0-win-x64.zip";
    readonly DirectoryInfo parent = Directory.CreateTempSubdirectory("lite-update-");
    public void Dispose() => parent.Delete(true);

    static JsonObject Manifest(byte[] zip) => new()
    {
        ["product"] = "TimelineDeck.Air", ["version"] = "1.10.0", ["arch"] = "x64",
        ["url"] = Asset, ["size"] = zip.Length, ["sha256"] = Convert.ToHexString(SHA256.HashData(zip))
    };

    static Update.Candidate Candidate(byte[] zip) => Update.Check(Manifest(zip).ToJsonString(), "1.9.9", "x64")!;

    static JsonObject Release(string version, byte[] bytes, bool setup = false, string arch = "x64")
    {
        var name = setup ? $"TimelineDeck-Air-Setup-{version}-{arch}.exe" : $"TimelineDeck-Air-{version}-win-{arch}.zip";
        var asset = new JsonObject
        {
            ["name"] = name, ["size"] = bytes.Length,
            ["browser_download_url"] = $"https://github.com/htanaka1234/TimelineDeck/releases/download/v{version}/{name}",
            ["digest"] = "sha256:" + Convert.ToHexStringLower(SHA256.HashData(bytes))
        };
        return new JsonObject
        {
            ["tag_name"] = "v" + version, ["draft"] = false, ["prerelease"] = version.Contains('-'),
            ["assets"] = new JsonArray(asset)
        };
    }

    [Fact]
    public void AutomaticUpdatesFollowTheInstalledChannelAndCompareAllVersionNumbers()
    {
        var draft = Release("3.0.0", [1]);
        draft["draft"] = true;
        var releases = new JsonArray(
            draft, Release("2.0.0-unknown.1", [1]), Release("2.0.0-alpha.1.2.3.4", [1]),
            Release("1.10.0-alpha.10.2.11", [1]), Release("1.10.0-alpha.10.2.9", [1]),
            Release("1.10.0-alpha.10.1", [1]), Release("1.10.0-alpha.9.3", [1]), Release("1.9.0", [1]));
        Update.Candidate? Check(string version) => Update.CheckReleases(releases.ToJsonString(), version, "x64", false);
        Assert.Equal("1.10.0-alpha.10.2.11", Check("1.10.0-alpha.9.2.2")!.Version);
        Assert.Null(Check("1.10.0-alpha.10.2.11"));
        Assert.Equal("1.9.0", Check("1.8.9")!.Version);
        Assert.Null(Check("1.9.0"));
        releases.Add(Release("1.10.0-beta.1", [1]));
        releases.Add(Release("1.10.0-beta.10", [1]));
        Assert.Equal("1.10.0-beta.10", Check("1.10.0-alpha.10.2.11")!.Version);
        Assert.Equal("1.10.0-beta.10", Check("1.10.0-beta.2")!.Version);
        Assert.Null(Check("1.9.0"));
        releases.Add(Release("1.10.0", [1]));
        Assert.Equal("1.10.0", Check("1.10.0-beta.10")!.Version);
        Assert.Equal("1.10.0", Check("1.10.0-alpha.10.2.11")!.Version);
        Assert.Null(Check("1.10.0"));
        releases[^1]!["prerelease"] = true;
        releases.Add(Release("2.0.0-alpha.1", [1]));
        Assert.Null(Check("1.11.0-beta.1"));
        Assert.Null(Check("1.9.0"));
    }

    [Fact]
    public void AutomaticUpdatesRequireAnExactTagAndMatchingAirAsset()
    {
        var release = Release("1.10.0", [1]);
        var json = new JsonArray(release, Release("1.10.0", [1], true), Release("1.10.0", [1], arch: "arm64"));
        Assert.EndsWith("TimelineDeck-Air-Setup-1.10.0-x64.exe", Update.CheckReleases(json.ToJsonString(), "1.9.9", "x64", true)!.Url);
        Assert.EndsWith("TimelineDeck-Air-1.10.0-win-arm64.zip", Update.CheckReleases(json.ToJsonString(), "1.9.9", "arm64", false)!.Url);
        release["tag_name"] = "1.10.0";
        Assert.Throws<InvalidDataException>(() => Update.CheckReleases(json.ToJsonString(), "1.9.9", "x64", false));
        release["tag_name"] = "v1.10.0";
        release["assets"]![0]!["name"] = "TimelineDeck-win32-x64.zip";
        Assert.Throws<InvalidDataException>(() => Update.CheckReleases(json.ToJsonString(), "1.9.9", "x64", false));
        json.Add(Release("1.9.10", [1]));
        Assert.Equal("1.9.10", Update.CheckReleases(json.ToJsonString(), "1.9.9", "x64", false)!.Version);
    }

    [Theory]
    [InlineData("digest", null)]
    [InlineData("digest", "sha256:1234")]
    [InlineData("digest", "md5:1234")]
    [InlineData("size", 0)]
    [InlineData("size", 268435457)]
    [InlineData("browser_download_url", "https://github.com/other/TimelineDeck/releases/download/v1.10.0/TimelineDeck-Air-1.10.0-win-x64.zip")]
    public void RejectsUntrustedGitHubAssets(string key, object? value)
    {
        var release = Release("1.10.0", [1]);
        release["assets"]![0]![key] = JsonValue.Create(value);
        Assert.Throws<InvalidDataException>(() => Update.CheckReleases(new JsonArray(release).ToJsonString(), "1.0.0", "x64", false));
    }

    [Fact]
    public void StableVersionsAreComparedNumericallyAndFeedRedirectsStayOnReleaseHosts()
    {
        var json = Manifest([1]).ToJsonString();
        Assert.Equal("1.10.0", Update.Check(json, "1.9.9", "x64")!.Version);
        Assert.NotNull(Update.Check(json, "1.10.0-alpha.1", "x64"));
        Assert.Null(Update.Check(json, "1.10.0", "x64"));
        Assert.Null(Update.Check(json, "1.11.0", "x64"));
        Assert.Throws<InvalidDataException>(() => Update.Check(json, "1.9.9", "arm64"));
        var feed = Update.Feed("x64");
        Assert.Equal(Releases + "latest/download/air-x64.json", feed);
        Assert.True(Update.AllowedRedirect(new(Releases + "download/v1.10.0/air-x64.json"), feed));
        Assert.True(Update.AllowedRedirect(new("https://release-assets.githubusercontent.com/file"), Asset));
        Assert.False(Update.AllowedRedirect(new("https://github.com/other/download/v1.10.0/air-x64.json"), feed));
        Assert.False(Update.AllowedRedirect(new("https://release-assets.githubusercontent.com.invalid/file"), Asset));
    }

    [Theory]
    [InlineData("product", "TimelineDeck")]
    [InlineData("version", "1.10.0-rc")]
    [InlineData("arch", "arm64")]
    [InlineData("url", "https://github.com/other/TimelineDeck-Air/releases/download/v1.10.0/TimelineDeck-Air-1.10.0-win-x64.zip")]
    [InlineData("sha256", "abcd")]
    public void RejectWrongRelease(string field, string value)
    {
        var manifest = Manifest([1]);
        manifest[field] = value;
        Assert.Throws<InvalidDataException>(() => Update.Check(manifest.ToJsonString(), "1.9.9", "x64"));
    }

    static byte[] Zip(string? extra = null, string product = "TimelineDeck.Air", ushort machine = 0x8664,
        string? omit = null, string arch = "x64")
    {
        using var bytes = new MemoryStream();
        using (var zip = new ZipArchive(bytes, ZipArchiveMode.Create, true))
        {
            using (var writer = new StreamWriter(zip.CreateEntry("air-product.json").Open()))
                writer.Write($$"""{"product":"{{product}}","version":"1.10.0","arch":"{{arch}}"}""");
            // Minimal PE32+ headers for a non-runnable CPU fixture.
            var header = new byte[512];
            header[0] = 0x4d;
            header[1] = 0x5a;
            header[60] = 64;
            header[64] = 0x50;
            header[65] = 0x45;
            BitConverter.TryWriteBytes(header.AsSpan(68), machine);
            header[84] = 240;
            header[86] = 2;
            header[88] = 0x0b;
            header[89] = 2;
            using (var file = zip.CreateEntry("Air.exe").Open()) file.Write(header);
            foreach (var name in Update.Scripts())
                if (name != omit) using (var script = zip.CreateEntry(name).Open()) script.WriteByte(1);
            if (extra != null) zip.CreateEntry(extra);
        }
        return bytes.ToArray();
    }

    Task<string> Install(byte[] zip) => Update.Install(Candidate(zip), new MemoryStream(zip), parent.FullName);

    [Theory]
    [InlineData(0xaa64, true)]
    [InlineData(0x8664, false)]
    public async Task Arm64ReleaseRequiresMatchingExecutable(int machine, bool correct)
    {
        var zip = Zip(machine: (ushort)machine, arch: "arm64");
        var manifest = Manifest(zip);
        manifest["arch"] = "arm64";
        manifest["url"] = Asset.Replace("x64", "arm64");
        var candidate = Update.Check(manifest.ToJsonString(), "1.9.9", "arm64")!;
        Task<string> Apply() => Update.Install(candidate, new MemoryStream(zip), parent.FullName);
        if (correct)
            Assert.Equal(Path.Combine(parent.FullName, "TimelineDeck-Air-1.10.0-win-arm64", "Air.exe"), await Apply());
        else
        {
            await Assert.ThrowsAsync<InvalidDataException>(Apply);
            Assert.Empty(parent.GetFileSystemInfos());
        }
    }

    [Fact]
    public void WinGetUsesAnExactIdAndNoShell()
    {
        var start = Update.WinGet(parent.FullName, "LocalTest.TimelineDeckLite");
        Assert.Equal(Path.Combine(parent.FullName, "Microsoft", "WindowsApps", "winget.exe"), start.FileName);
        Assert.False(start.UseShellExecute);
        Assert.Equal(new[] { "upgrade", "--id", "LocalTest.TimelineDeckLite", "--exact" }, start.ArgumentList);
        foreach (var id in new[] { "", "--all", "Foo.Bar --all", "Foo.Bar\n", "A.B&whoami", "A..B" })
            Assert.Throws<InvalidDataException>(() => Update.WinGet(parent.FullName, id));
    }

    [Fact]
    public async Task PreparedUpdateIsNotInstalledUntilRestartAndDiscardRemovesIt()
    {
        var bytes = Zip();
        var candidate = Candidate(bytes);
        using (await Update.Prepare(candidate, new MemoryStream(bytes), parent.FullName))
            Assert.False(Directory.Exists(Path.Combine(parent.FullName, candidate.Folder)));
        Assert.Empty(parent.GetFileSystemInfos());
    }

    [Fact]
    public async Task SetupWaitsForApplyAndUsesTheCurrentFolderAndProcess()
    {
        byte[] bytes = [1, 2, 3];
        var json = new JsonArray(Release("1.10.0", bytes, true)).ToJsonString();
        var candidate = Update.CheckReleases(json, "1.9.9", "x64", true)!;
        using var prepared = await Update.Prepare(candidate, new MemoryStream(bytes), parent.FullName);
        var file = Assert.Single(parent.GetFiles()).FullName;
        Assert.Equal(bytes, File.ReadAllBytes(file));
        System.Diagnostics.ProcessStartInfo? start = null;
        Assert.Null(await prepared.Apply(info => { start = info; return new(); }));
        Assert.NotNull(start);
        Assert.Equal(file, start.FileName);
        Assert.False(start.UseShellExecute);
        Assert.Equal(new[]
        {
            "/SILENT", "/NORESTART", "/NOCLOSEAPPLICATIONS", $"/UPDATEPID={Environment.ProcessId}",
            "/DIR=" + Path.TrimEndingDirectorySeparator(AppContext.BaseDirectory)
        }, start.ArgumentList);
        await Assert.ThrowsAsync<InvalidOperationException>(() => prepared.Apply());
        Update.ClearSetup(parent.FullName);
        Assert.Empty(parent.GetFileSystemInfos());
    }

    [Fact]
    public async Task SetupRejectsTamperingBothDuringDownloadAndBeforeLaunch()
    {
        byte[] bytes = [1, 2, 3];
        var json = new JsonArray(Release("1.10.0", bytes, true)).ToJsonString();
        var candidate = Update.CheckReleases(json, "1.9.9", "x64", true)!;
        await Assert.ThrowsAsync<InvalidDataException>(() => Update.Prepare(candidate, new MemoryStream([4, 5, 6]), parent.FullName));
        Assert.Empty(parent.GetFileSystemInfos());
        using (var prepared = await Update.Prepare(candidate, new MemoryStream(bytes), parent.FullName))
        {
            File.WriteAllBytes(Assert.Single(parent.GetFiles()).FullName, [4, 5, 6]);
            await Assert.ThrowsAsync<InvalidDataException>(() => prepared.Apply(_ => throw new Exception("Started a changed installer")));
        }
        Assert.Empty(parent.GetFileSystemInfos());
    }

    public static IEnumerable<object[]> Scripts => Update.Scripts().Select(file => new object[] { file });

    [Theory]
    [MemberData(nameof(Scripts))]
    public async Task MissingOrEmptyScriptsAreRejected(string file)
    {
        await Assert.ThrowsAsync<InvalidDataException>(() => Install(Zip(omit: file)));
        await Assert.ThrowsAsync<InvalidDataException>(() => Install(Zip(omit: file, extra: file)));
        Assert.Empty(parent.GetFileSystemInfos());
    }

    [Theory]
    [InlineData("../escape")]
    [InlineData("/absolute")]
    [InlineData(@"..\escape")]
    [InlineData("Air.exe:stream")]
    [InlineData("assets/CON.txt")]
    [InlineData("assets/.. /escape")]
    public async Task UnsafeArchivesLeaveNoFiles(string path)
    {
        await Assert.ThrowsAsync<InvalidDataException>(() => Install(Zip(path)));
        Assert.Empty(parent.GetFileSystemInfos());
    }

    [Fact]
    public async Task RejectsMismatchedPayloadBeforePublishing()
    {
        await Assert.ThrowsAsync<InvalidDataException>(() => Install(Zip(product: "TimelineDeck")));
        await Assert.ThrowsAsync<InvalidDataException>(() => Install(Zip(machine: 0xaa64)));
        await Assert.ThrowsAsync<InvalidDataException>(() => Install([1, 2, 3]));
        Assert.Empty(parent.GetFileSystemInfos());
    }

    [Fact]
    public async Task StopsAtFirstExcessByteAndChecksDigestBeforeExtracting()
    {
        var manifest = Manifest([1]);
        manifest["size"] = 256 * 1024 * 1024 + 1;
        Assert.Throws<InvalidDataException>(() => Update.Check(manifest.ToJsonString(), "1.9.9", "x64"));
        var zip = Zip();
        var candidate = Candidate(zip);
        using var oversized = new MemoryStream([.. zip, 1, 2, 3]);
        await Assert.ThrowsAsync<InvalidDataException>(() => Update.Install(candidate, oversized, parent.FullName));
        Assert.Equal(zip.Length + 1, oversized.Position);
        zip[0] ^= 1;
        await Assert.ThrowsAsync<InvalidDataException>(() => Update.Install(candidate, new MemoryStream(zip), parent.FullName));
        Assert.Empty(parent.GetFileSystemInfos());
    }

    [Fact]
    public async Task CancellationLeavesNoVersionOrTemporaryZip()
    {
        var zip = Zip();
        using var source = new MemoryStream(zip);
        await Assert.ThrowsAnyAsync<OperationCanceledException>(() =>
            Update.Install(Candidate(zip), source, parent.FullName, new CancellationToken(true)));
        Assert.Empty(parent.GetFileSystemInfos());
    }

    [Fact]
    public async Task AutomaticZipKeepsExistingVersionFolders()
    {
        var zip = Zip();
        var json = new JsonArray(Release("1.10.0", zip)).ToJsonString();
        var candidate = Update.CheckReleases(json, "1.9.9", "x64", false)!;
        var old = await Update.Install(candidate, new MemoryStream(zip), parent.FullName);
        File.WriteAllText(old, "existing");
        var next = await Update.Install(candidate, new MemoryStream(zip), parent.FullName);
        Assert.NotEqual(old, next);
        Assert.True(File.Exists(next));
        Assert.Equal("existing", File.ReadAllText(old));
    }

    [Fact]
    public async Task PublishesOnlyToANewVersionDirectory()
    {
        var zip = Zip("dist/ui.js");
        var path = await Install(zip);
        Assert.Equal(Path.Combine(parent.FullName, "TimelineDeck-Air-1.10.0-win-x64", "Air.exe"), path);
        Assert.True(File.Exists(path));
        File.WriteAllText(path, "existing");
        await Assert.ThrowsAsync<IOException>(() => Install(zip));
        Assert.Equal("existing", File.ReadAllText(path));
        Assert.Single(parent.GetFileSystemInfos());
    }

    // Returns one byte at a time, then waits until the read is cancelled.
    sealed class SlowStream(int count) : MemoryStream(new byte[count])
    {
        public override async ValueTask<int> ReadAsync(Memory<byte> buffer, CancellationToken token = default)
        {
            await Task.Delay(Position < Length ? 100 : Timeout.Infinite, token);
            return await base.ReadAsync(buffer[..1], token);
        }
    }

    [Fact]
    public async Task SlowDownloadsContinueUntilNoDataArrives()
    {
        // Eight bytes take longer in total than the stall limit.
        var limit = TimeSpan.FromMilliseconds(500);
        using var output = new MemoryStream();
        await Assert.ThrowsAnyAsync<OperationCanceledException>(() =>
            Update.Copy(new SlowStream(8), output, 9, new byte[16], CancellationToken.None, limit));
        Assert.Equal(8, output.Length);
    }
}
