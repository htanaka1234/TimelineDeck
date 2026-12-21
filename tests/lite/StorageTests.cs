using System.Text;
using System.Text.Json.Nodes;
using Xunit;

namespace TimelineDeck.Lite;

public sealed class StorageTests : IDisposable
{
    readonly DirectoryInfo root = Directory.CreateTempSubdirectory("Lite-Storage-");
    string Settings => Path.Combine(root.FullName, "設定.json");
    public void Dispose() => root.Delete(true);

    [Fact]
    public void OnlyLatestPreviewRemainsAvailableUntilReset()
    {
        var storage = new Storage(Settings);
        var first = storage.Select(new JsonObject());
        var state = new JsonObject { ["name"] = "選択時" };
        var latest = storage.Select(state);
        state["name"] = "変更後";
        Assert.Null(storage.Candidate(first));
        Assert.Equal("選択時", (string?)storage.Candidate(latest)!["name"]);
        storage.Reset();
        Assert.Null(storage.Candidate(latest));
        var cancelled = storage.Select(state);
        storage.Reset();
        Assert.Null(storage.Candidate(cancelled));
    }

    [Fact]
    public void ReplacementBacksUpOriginalBytesIncludingBom()
    {
        const string original = """{"name":"デッキ"}""";
        File.WriteAllText(Settings, original, Encoding.UTF8);
        var bytes = File.ReadAllBytes(Settings);
        Assert.Equal(original, Storage.Read(Settings));
        var backup = Storage.Write(Settings, "{}", backup: true);
        Assert.NotNull(backup);
        Assert.Equal(bytes, File.ReadAllBytes(backup));
        Assert.Equal("{}", Storage.Read(Settings));
    }

    [Fact]
    public void CorruptUtf8IsPreservedForRecovery()
    {
        byte[] bytes = [0xff, 0xfe, 0x7b];
        File.WriteAllBytes(Settings, bytes);
        Assert.Throws<DecoderFallbackException>(() => Storage.Read(Settings));
        var backup = new Storage(Settings).Quarantine();
        Assert.False(File.Exists(Settings));
        Assert.Equal(bytes, File.ReadAllBytes(backup));
    }

    [Fact]
    public void SizeLimitCountsBytesAndIncludesTheBoundary()
    {
        const int limit = 16 * 1024 * 1024;
        var text = "{}".PadRight(limit);
        Assert.Null(Storage.Write(Settings, text));
        Assert.Equal(limit, Storage.Read(Settings).Length);
        Assert.Throws<IOException>(() => Storage.Write(Settings, text[..^1] + "あ"));
        Assert.Equal(limit, new FileInfo(Settings).Length);
        File.AppendAllText(Settings, " ");
        Assert.Throws<InvalidDataException>(() => Storage.Read(Settings));
    }

    [Fact]
    public void FailedReplacementPreservesTargetAndRemovesTemporaryFile()
    {
        if (!OperatingSystem.IsWindows()) return;
        Storage.Write(Settings, "{}");
        using (File.OpenRead(Settings))
            Assert.ThrowsAny<IOException>(() => Storage.Write(Settings, "[]", backup: true));
        Assert.Equal("{}", Storage.Read(Settings));
        Assert.Single(root.GetFiles());
    }
}
