using System.Text.Json.Nodes;
using System.Text.RegularExpressions;

namespace TimelineDeck.Lite;

sealed partial class Program
{
    bool approveAddonTest;
    bool ConfirmAddon(string message) => AccountTest ? approveAddonTest :
        !StorageTest && !closed && MessageBox(Handle, message, "TimelineDeck Air", 0x124) == 6 && !closed;

    Task<int> ChooseAsset(string[] names)
    {
        for (int i = 0; i < names.Length && !closed; i++)
        {
            var last = i == names.Length - 1;
            var prompt = last
                ? (English
                    ? "Install this file? (Last file — choosing No cancels.)"
                    : "この配布ファイルを使いますか？（最後の候補です。「いいえ」で中止します。）")
                : (English
                    ? "Install this file? Choose No for the next file."
                    : "この配布ファイルを使いますか？「いいえ」で次の候補を表示します。");
            var result = MessageBox(Handle, $"{prompt}\n{i + 1}/{names.Length}   {names[i]}", "TimelineDeck Air", 0x123);
            if (result == 6) return Task.FromResult(i);
            if (result != 7) break;
        }
        return Task.FromResult(-1);
    }

    static void CopyAddon(string source, string destination)
    {
        long bytes = 0;
        int count = 0;
        void Copy(string from, string to, int depth)
        {
            if (depth > 32 || File.GetAttributes(from).HasFlag(FileAttributes.ReparsePoint)) throw new InvalidDataException();
            Directory.CreateDirectory(to);
            foreach (var item in new DirectoryInfo(from).EnumerateFileSystemInfos())
            {
                if (item.Name is ".git" or "_metadata") continue;
                if (++count > 10000 || item.Attributes.HasFlag(FileAttributes.ReparsePoint)) throw new InvalidDataException();
                var path = Path.Combine(to, item.Name);
                if (item is DirectoryInfo) Copy(item.FullName, path, depth + 1);
                else
                {
                    bytes += ((FileInfo)item).Length;
                    if (bytes > 192 * 1024 * 1024) throw new InvalidDataException("Extension too large");
                    File.Copy(item.FullName, path);
                }
            }
        }
        if (destination.StartsWith(Path.TrimEndingDirectorySeparator(source) + Path.DirectorySeparatorChar,
                StringComparison.OrdinalIgnoreCase) || !File.Exists(Path.Combine(source, "manifest.json")))
            throw new InvalidDataException("Select a folder containing manifest.json");
        Copy(source, destination, 0);
    }

    void DeleteAddonCopy(string path)
    {
        if (Path.GetDirectoryName(Path.GetFullPath(path)) != AddonRoot ||
            !Guid.TryParseExact(Path.GetFileName(path), "N", out _)) throw new InvalidDataException();
        try { if (Directory.Exists(path)) Directory.Delete(path, true); }
        catch (Exception e) when (e is IOException or UnauthorizedAccessException) { Console.Error.WriteLine(e.Message); }
    }

    static string AddonName(JsonObject manifest, string directory)
    {
        var name = (string)manifest["name"]!;
        if (name.StartsWith("__MSG_") && name.EndsWith("__") && manifest["default_locale"] is JsonValue locale &&
            Regex.IsMatch((string)locale!, @"\A[a-zA-Z0-9_-]+\z"))
        {
            var file = Path.Combine(directory, "_locales", (string)locale!, "messages.json");
            if (File.Exists(file)) name = (string?)JsonNode.Parse(Storage.Read(file))?[name[6..^2]]?["message"] ?? name;
        }
        if (string.IsNullOrWhiteSpace(name) || name.Length > 200 || name.Any(char.IsControl)) throw new InvalidDataException();
        return name;
    }

    static JsonObject ReadAddon(string directory, string? source, JsonObject? previous)
    {
        var manifest = JsonNode.Parse(Storage.Read(Path.Combine(directory, "manifest.json")))!.AsObject();
        var version = (string)manifest["version"]!;
        if ((int)manifest["manifest_version"]! != 3 || !Regex.IsMatch(version, @"\A\d{1,5}(\.\d{1,5}){0,3}\z"))
            throw new InvalidDataException("A valid Manifest V3 extension is required.");
        var action = manifest["action"];
        var permissions = new JsonObject();
        foreach (var field in new[] { "permissions", "host_permissions", "optional_permissions", "optional_host_permissions", "externally_connectable" })
            if (manifest[field] != null) permissions[field] = manifest[field]!.DeepClone();
        if (manifest["content_scripts"] is JsonArray scripts)
        {
            var access = new JsonArray();
            foreach (var script in scripts)
            {
                var rules = new JsonObject();
                foreach (var field in new[] { "matches", "exclude_matches", "include_globs", "exclude_globs",
                    "all_frames", "match_about_blank", "match_origin_as_fallback", "world" })
                    if (script?[field] != null) rules[field] = script[field]!.DeepClone();
                access.Add((JsonNode)rules);
            }
            permissions["content_scripts"] = access;
        }
        var entry = new JsonObject
        {
            ["name"] = AddonName(manifest, directory), ["version"] = version,
            ["permissions"] = string.Join("\n", permissions.Select(pair => pair.Key + "  " + pair.Value)),
            ["popup"] = (string?)action?["default_popup"],
            ["blocker"] = manifest["permissions"] is JsonArray grants && grants.Any(p =>
                (string?)p is "declarativeNetRequest" or "declarativeNetRequestWithHostAccess" or "webRequestBlocking"),
            ["options"] = (string?)manifest["options_ui"]?["page"] ?? (string?)manifest["options_page"],
            ["source"] = source, ["identity"] = (string?)manifest["key"],
            ["profiles"] = previous?["profiles"]?.DeepClone() ?? new JsonObject(),
            ["defaultOn"] = (bool?)previous?["defaultOn"] ?? false,
            ["autoUpdate"] = (bool?)previous?["autoUpdate"] ?? false,
            ["ids"] = new JsonObject(), ["checked"] = DateTimeOffset.UtcNow.ToUnixTimeSeconds()
        };
        if (source != null)
        {
            var uri = new Uri(source);
            if (uri.Host == "github.com") entry["repo"] = uri.AbsolutePath.Trim('/');
            else { entry["storeId"] = uri.Segments[^1]; entry["store"] = source; }
        }
        entry["feedback"] = (bool?)previous?["feedback"] == true &&
            JsonNode.DeepEquals(previous["permissions"], entry["permissions"]);
        var icons = action?["default_icon"] ?? manifest["icons"];
        var icon = icons is JsonObject sizes ? sizes["32"] ?? sizes["16"] ?? sizes.FirstOrDefault().Value : icons;
        if (icon is JsonValue image)
        {
            var path = Path.GetFullPath(Path.Combine(directory, ((string)image!).TrimStart('/')));
            if (path.StartsWith(directory + Path.DirectorySeparatorChar, StringComparison.OrdinalIgnoreCase) &&
                path.EndsWith(".png", StringComparison.OrdinalIgnoreCase) && File.Exists(path) && new FileInfo(path).Length <= 32768)
                entry["icon"] = "data:image/png;base64," + Convert.ToBase64String(File.ReadAllBytes(path));
        }
        return entry;
    }

    static string AddonSource(string input)
    {
        var uri = new Uri(input);
        if (uri.Scheme != "https" || !uri.IsDefaultPort || uri.UserInfo != "") throw new InvalidDataException();
        var path = uri.AbsolutePath.TrimEnd('/');
        if (uri.Host == "github.com" && Regex.IsMatch(path, @"\A/[\w-]+/[\w.-]+\z"))
            return "https://github.com" + path;
        if ((uri.Host == "chromewebstore.google.com" && path.StartsWith("/detail/") ||
             uri.Host == "chrome.google.com" && path.StartsWith("/webstore/detail/")) &&
            Regex.IsMatch(path, @"/[a-p]{32}\z"))
            return "https://chromewebstore.google.com/detail/" + path.Split('/')[^1];
        throw new InvalidDataException("Chrome Web Store / GitHub URL");
    }

    async Task InstallAddon(string? url, string? key = null, bool check = false, bool automatic = false)
    {
        if (StorageTest || AccountTest && url != null || picking) throw new InvalidOperationException();
        var source = url == null ? null : AddonSource(url);
        if (source != null) key ??= Addons.Keys.FirstOrDefault(k => (string?)Addons.Entry(k)["source"] == source);
        var previous = key == null ? null : Addons.Entry(key);
        var copy = Guid.NewGuid().ToString("N");
        var path = Path.Combine(AddonRoot, copy);
        bool keep = false;
        try
        {
            Directory.CreateDirectory(path);
            string directory;
            if (source == null)
            {
                picking = true;
                string? selected;
                try { selected = AccountTest ? TestPick("folder") : await PickFile("folder"); }
                finally { picking = false; }
                if (selected == null || closed) return;
                await Task.Run(() => CopyAddon(selected, path));
                directory = path;
            }
            else
            {
                // A slow release server must not hold up navigation in another deck.
                addonChanges.Release();
                try { directory = await ExtensionPackage.Fetch(source, path, env.BrowserVersionString, automatic ? null : ChooseAsset); }
                finally { await addonChanges.WaitAsync(); }
                if (key != null)
                {
                    if (!Addons.Keys.Contains(key) || Addons.Entry(key)["copy"]!.ToString() != previous!["copy"]!.ToString()) return;
                    previous = Addons.Entry(key);
                    if (automatic && (bool?)previous["autoUpdate"] != true) return;
                }
                else if (Addons.Keys.Any(k => (string?)Addons.Entry(k)["source"] == source)) return;
            }
            if (closed || restarting) return;
            if (directory != path)
            {
                var temp = Path.Combine(AddonRoot, Guid.NewGuid().ToString("N"));
                Directory.Move(directory, temp);
                DeleteAddonCopy(path);
                Directory.Move(temp, path);
            }
            var next = ReadAddon(path, source, previous);
            next["copy"] = copy;
            if (next["identity"] != null && Addons.Keys.Any(k => k != key && JsonNode.DeepEquals(Addons.Entry(k)["identity"], next["identity"])))
                throw new InvalidDataException("Extension already installed");
            if (previous != null)
            {
                if (!JsonNode.DeepEquals(previous["identity"], next["identity"])) throw new InvalidDataException("Extension identity changed");
                static Version Number(JsonNode? version) => Version.Parse(string.Join(".", ((string)version!).Split('.').Concat(new[] { "0","0","0" }).Take(4)));
                var newer = Number(next["version"]) > Number(previous["version"]);
                addonUpdates[key!] = newer ? (string)next["version"]! : "";
                addonErrors.Remove(key!);
                if (!newer || check) return;
            }
            var heading = previous == null
                ? (English ? "Add this extension?" : "この拡張機能を追加しますか？")
                : (English ? "Update this extension?" : "この拡張機能を更新しますか？");
            var origin = source ?? (English ? "Local folder" : "パソコン内のフォルダー");
            var warning = English
                ? "Extensions can read page content and sign-in state where enabled. Only install extensions you trust."
                : "拡張機能は、オンにした画面の内容やログイン状態を読み取れます。信頼できるものだけを追加してください。";
            var afterAdd = previous == null
                ? (English ? "\nAfter adding, turn it on in Settings for the accounts or Web tiles you want." : "\n追加後、設定画面から使うアカウントや Webタイルをオンにできます。")
                : "";
            var prompt = $"{heading}\n{next["name"]}  {next["version"]}\n{origin}\n\n{warning}{afterAdd}\n\n{next["permissions"]}";
            if ((!automatic || !JsonNode.DeepEquals(previous?["permissions"], next["permissions"])) && !ConfirmAddon(prompt)) return;
            if (closed || restarting) return;
            key ??= Guid.NewGuid().ToString("N");
            await ReplaceAddon(key, next);
            keep = true;
            addonUpdates.Remove(key);
            addonErrors.Remove(key);
        }
        catch (OperationCanceledException ex) when (ex is not TaskCanceledException && !automatic) { }
        finally { if (!keep) DeleteAddonCopy(path); }
    }

    async Task CheckAddons()
    {
        while (!closed && !restarting)
        {
            foreach (var key in Addons.Keys.ToArray())
            {
                await addonChanges.WaitAsync();
                try
                {
                    if (closed || restarting || !Addons.Keys.Contains(key)) continue;
                    var item = Addons.Entry(key);
                    var now = DateTimeOffset.UtcNow.ToUnixTimeSeconds();
                    if ((bool?)item["autoUpdate"] != true || item["source"] == null || now - (long)item["checked"]! < 86400) continue;
                    var stamp = item.DeepClone().AsObject();
                    stamp["checked"] = now;
                    Addons.Put(key, stamp);
                    await InstallAddon((string)item["source"]!, key, automatic: true);
                }
                catch (Exception ex) { addonErrors[key] = ex.Message; }
                finally { addonChanges.Release(); }
                if (!closed) PublishAddons();
            }
            await Task.Delay(TimeSpan.FromHours(1));
        }
    }
}
