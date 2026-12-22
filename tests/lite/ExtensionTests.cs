using Xunit;

namespace TimelineDeck.Lite;

public class ExtensionTests : IDisposable
{
    readonly DirectoryInfo folder = Directory.CreateTempSubdirectory("lite-extensions-");
    public void Dispose() => folder.Delete(true);

    [Fact]
    public void DefaultAppliesOnlyToNewAccountsAndRemovalForgetsOnlyThatAccount()
    {
        var extensions = new Extensions(folder.FullName);
        extensions.SetDefault("fixture", false, ["A", "B", Extensions.WebProfile]);
        Assert.True(extensions.Enabled("fixture", "A"));
        Assert.True(extensions.Enabled("fixture", "B"));
        Assert.False(extensions.Enabled("fixture", "C"));
        extensions.SetEnabled("fixture", "B", false);
        extensions.SetEnabled("fixture", "C", true);
        Assert.True(extensions.Enabled("fixture", "A"));
        Assert.False(extensions.Enabled("fixture", "B"));
        Assert.True(extensions.Enabled("fixture", "C"));
        extensions.Detach("A");

        var restored = new Extensions(folder.FullName);
        Assert.False(restored.Enabled("fixture", "A"));
        Assert.False(restored.Enabled("fixture", "B"));
        Assert.True(restored.Enabled("fixture", "C"));
        restored.SetDefault("fixture", true, ["B", "C", Extensions.WebProfile]);
        Assert.False(restored.Enabled("fixture", "B"));
        Assert.True(restored.Enabled("fixture", "C"));
        Assert.True(restored.Enabled("fixture", "D"));
        Assert.False(restored.Enabled("fixture", Extensions.WebProfile));
    }

    [Fact]
    public async Task CancelKeepsFilesAndOverridesUntilSuccessfulUninstall()
    {
        var manifest = Path.Combine(folder.FullName, "manifest.json");
        File.WriteAllText(manifest, "{}");
        Task Uninstall()
        {
            File.Delete(manifest);
            return Task.CompletedTask;
        }
        var extensions = new Extensions(folder.FullName);
        extensions.SetEnabled("fixture", "B", false);
        extensions.SetEnabled("fixture", Extensions.WebProfile, true);
        extensions.SetEnabled("other", "B", false);
        Assert.False(await extensions.Remove("fixture", false, Uninstall));
        Assert.True(File.Exists(manifest));
        Assert.False(extensions.Enabled("fixture", "B"));
        Assert.True(extensions.Enabled("fixture", Extensions.WebProfile));
        await Assert.ThrowsAsync<IOException>(() => extensions.Remove("fixture", true, () => throw new IOException()));
        var restored = new Extensions(folder.FullName);
        Assert.False(restored.Enabled("fixture", "B"));
        Assert.True(restored.Enabled("fixture", Extensions.WebProfile));
        Assert.True(await restored.Remove("fixture", true, Uninstall));
        Assert.False(File.Exists(manifest));
        var reinstalled = new Extensions(folder.FullName);
        Assert.True(reinstalled.Enabled("fixture", "B"));
        Assert.False(reinstalled.Enabled("fixture", Extensions.WebProfile));
        Assert.False(reinstalled.Enabled("other", "B"));
    }
}
