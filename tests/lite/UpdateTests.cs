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
            foreach (var name in new[] { "dist/guest.js", "dist/guest-light.js", "dist/timeline.js", "dist/words.js", "dist/extension-tab.js", "dist/extension-page.js", "dist/ui/ui.js" })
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

    [Theory]
    [InlineData("dist/guest-light.js")]
    [InlineData("dist/timeline.js")]
    [InlineData("dist/words.js")]
    [InlineData("dist/extension-tab.js")]
    [InlineData("dist/extension-page.js")]
    public async Task IncompleteGuestScriptsAreRejected(string file)
    {
        await Assert.ThrowsAsync<InvalidDataException>(() => Install(Zip(omit: file)));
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
}
