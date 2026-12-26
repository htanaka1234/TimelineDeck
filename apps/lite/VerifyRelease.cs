using System.Runtime.InteropServices;

namespace TimelineDeck.Lite;

sealed partial class Program
{
    bool ReleaseTest => AccountTest && args.Contains("--verify-release");
    int prompts;

    [DllImport("user32.dll")] static extern nint GetLastActivePopup(nint owner);
    [DllImport("user32.dll")] static extern nint GetDlgItem(nint dialog, int id);
    [DllImport("user32.dll")] static extern uint GetWindowThreadProcessId(nint window, out uint processId);
    [DllImport("user32.dll")] static extern bool PostMessageW(nint hwnd, uint msg, nint wp, nint lp);

    void AnswerUpdateDialog()
    {
        var owner = Handle;
        var button = ++prompts == 1 ? 7 : 6; // IDNO, IDYES
        _ = Task.Run(async () =>
        {
            for (int i = 0; i < 250; i++)
            {
                await Task.Delay(20);
                var popup = GetLastActivePopup(owner);
                if (popup == 0 || popup == owner || GetWindow(popup, 4) != owner) continue;
                GetWindowThreadProcessId(popup, out var pid);
                if (pid == Environment.ProcessId && GetDlgItem(popup, 6) != 0 && GetDlgItem(popup, 7) != 0)
                {
                    PostMessageW(popup, 0x111, button, GetDlgItem(popup, button));
                    return;
                }
            }
        });
    }

    async Task VerifyRelease()
    {
        if (Automatic)
        {
            await Until("automatic download", () => Task.FromResult(updateStatus == "ready zip 0.1.1"));
            if (restarting || installedUpdate != null) throw new Exception("Automatic update applied early");
            await Shell.ExecuteScriptAsync("document.querySelector('.drawer-edge')?.dispatchEvent(new PointerEvent('pointerover', {bubbles:true,pointerType:'mouse'}))");
            await Until("update notification on deck", async () => await Shell.ExecuteScriptAsync(
                "!!document.querySelector('aside .app-update')?.offsetWidth") == "true");
            await Shell.ExecuteScriptAsync("document.querySelector('aside .app-update').click()");
        }
        else await Shell.ExecuteScriptAsync("deck.panel({mode:'settings',page:6})");
        var settings = await WaitPanel("settings");
        await settings.VerifyReleaseSettings();
    }

    async Task VerifyReleaseSettings()
    {
        async Task Click(string action)
        {
            var selector = $"document.querySelector('.settings-body [data-tool={action}]')";
            await Until(action, async () => await Shell.ExecuteScriptAsync(
                $"!!{selector}?.offsetWidth && !{selector}.disabled") == "true");
            await Shell.ExecuteScriptAsync($"{selector}.click()");
            if (action is not ("updates" or "package-update")) await Until(action, () => Task.FromResult(helpActions.ContainsKey(action)));
        }

        if (args.Contains("--package-test"))
        {
            await Click("package-update");
            await Until("package cancel", () => Task.FromResult(prompts == 1 && !updating));
            if (restarting) throw new Exception("Cancelled WinGet upgrade");
            Log("package-cancelled");
            await Click("package-update");
            await Until("package confirmed", () => Task.FromResult(prompts == 2 && restarting));
            return;
        }
        if (Automatic)
        {
            await Until("automatic update available in new panel", async () => await Shell.ExecuteScriptAsync(
                "/更新して再起動|Update and restart/.test(document.querySelector('[data-tool=updates]')?.textContent)") == "true");
            Log("auto-ready", ("version", LiteVersion));
            await Click("updates");
            await Until("automatic update applied", () => Task.FromResult(restarting));
            return;
        }
        await Click("feedback");
        if (helpActions["feedback"] != $"TimelineDeck Air {LiteVersion} • WebView2 {env.BrowserVersionString} • Windows {LiteArch}")
            throw new Exception("Unexpected system info");
        if (args.Contains("--updated"))
        {
            await Click("updates");
            await Until("current version", async () => await Shell.ExecuteScriptAsync(
                "/最新|Up to date/.test(document.querySelector('[data-tool=updates]').textContent)") == "true");
            Log("updated", ("version", LiteVersion), ("path", AppContext.BaseDirectory));
            return;
        }
        await Click("notices");
        var license = Path.Combine(BrowserFolder(paths.profile), "LICENSE.txt");
        if (helpActions["notices"] != license || Storage.Read(license) != Storage.Read(Path.Combine(AppContext.BaseDirectory, "LICENSE.txt")))
            throw new Exception("Incorrect license");
        await Shell.ExecuteScriptAsync("deck.panel({mode:'settings',page:5})");
        await Click("folder");
        if (helpActions["folder"] != folder) throw new Exception("Incorrect settings directory");
        Log("help", ("info", helpActions["feedback"]));
        await Shell.ExecuteScriptAsync("deck.panel({mode:'settings',page:6})");
        if (updateSource == Update.Source.PreparedFeed)
        {
            await Click("updates");
            await Until("failed feed", async () => await Shell.ExecuteScriptAsync(
                "/再試行|Retry/.test(document.querySelector('[data-tool=updates]').textContent)") == "true");
            if (prepared != null || restarting) throw new Exception("Failed download was offered");
            Log("feed-failed");
            await Click("updates");
            await Until("feed ready", async () => prepared != null && await Shell.ExecuteScriptAsync(
                "/更新して再起動|Update and restart/.test(document.querySelector('[data-tool=updates]').textContent)") == "true");
            if (restarting || installedUpdate != null) throw new Exception("Feed applied early");
            Log("feed-ready");
            await Click("updates");
            await Until("feed applied", () => Task.FromResult(restarting));
            return;
        }
        await Click("updates");
        await Until("ZIP available", () => Task.FromResult(candidate != null));
        var next = candidate!;
        var destination = Path.Combine(Directory.GetParent(Path.TrimEndingDirectorySeparator(AppContext.BaseDirectory))!.FullName, next.Folder);
        await Click("updates");
        await Until("cancelled", () => Task.FromResult(prompts == 1 && !updating));
        if (Directory.Exists(destination) || installedUpdate != null) throw new Exception("Cancelled update installed");
        Log("update-cancelled", ("version", LiteVersion));
        await Click("updates");
        await Until("restart", () => Task.FromResult(restarting && prompts == 2));
    }
}
