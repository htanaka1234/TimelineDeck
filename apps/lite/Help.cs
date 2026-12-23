using System.ComponentModel;
using System.Diagnostics;
using System.Runtime.InteropServices;
using Windows.ApplicationModel.DataTransfer;

namespace TimelineDeck.Lite;

sealed partial class Program
{
    static string LiteArch => RuntimeInformation.ProcessArchitecture.ToString().ToLowerInvariant();
    readonly Dictionary<string, string> helpActions = new();

    // The shell chooses an action only. Never accept a path or clipboard payload from it.
    string? Help(string? action)
    {
        if (fixtures || StorageTest) return "failed";
        try
        {
            if (action == "feedback")
            {
                var text = $"TimelineDeck Lite {LiteVersion} • WebView2 {env.BrowserVersionString} • Windows {LiteArch}";
                if (AccountTest) helpActions[action] = text;
                else
                {
                    var data = new DataPackage();
                    data.SetText(text);
                    Clipboard.SetContent(data);
                    Clipboard.Flush();
                }
                return "copied";
            }

            string target;
            if (action == "folder") target = folder;
            else if (action == "notices")
            {
                var source = Path.Combine(AppContext.BaseDirectory, "LICENSE.txt");
                if (!File.Exists(source)) return "unavailable";
                target = Path.Combine(BrowserFolder(paths.profile), "LICENSE.txt");
                Storage.Write(target, Storage.Read(source));
            }
            else return "failed";
            if (AccountTest) helpActions[action] = target;
            else Process.Start(new ProcessStartInfo(target) { UseShellExecute = true });
            return null;
        }
        catch (Exception ex) when (ex is IOException or InvalidDataException or UnauthorizedAccessException or Win32Exception or
            COMException or InvalidOperationException or ArgumentException)
        {
            return "failed";
        }
    }
}
