using Microsoft.Windows.Storage.Pickers;

namespace TimelineDeck.Lite;

sealed partial class Program
{
    static void SetSaveFormat(FileSavePicker picker, Microsoft.UI.WindowId owner, string format)
    {
        // Use a native IVector. A managed List<string> cannot be marshalled here in Native AOT.
        var extensions = new FileOpenPicker(owner).FileTypeFilter;
        extensions.Add("." + format);
        picker.FileTypeChoices.Add(format.ToUpperInvariant(), extensions);
        picker.DefaultFileExtension = "." + format;
    }

    async Task<string?> PickFile(string kind)
    {
        switch (kind)
        {
            case "open":
            case "browser":
                var open = new FileOpenPicker(window.Id);
                open.FileTypeFilter.Add(kind == "browser" ? ".exe" : ".json");
                return (await open.PickSingleFileAsync())?.Path;
            case "save":
                var save = new FileSavePicker(window.Id) { SuggestedFileName = "TimelineDeck-Air" };
                SetSaveFormat(save, window.Id, "json");
                return (await save.PickSaveFileAsync())?.Path;
            case "folder":
                return (await new FolderPicker(window.Id).PickSingleFolderAsync())?.Path;
            default:
                throw new ArgumentOutOfRangeException(nameof(kind));
        }
    }
}
