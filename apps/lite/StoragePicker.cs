using Microsoft.Windows.Storage.Pickers;

namespace TimelineDeck.Lite;

sealed partial class Program
{
    async Task<string?> PickFile(string kind)
    {
        switch (kind)
        {
            case "open":
                var open = new FileOpenPicker(window.Id);
                open.FileTypeFilter.Add(".json");
                return (await open.PickSingleFileAsync())?.Path;
            case "save":
                var save = new FileSavePicker(window.Id) { SuggestedFileName = "TimelineDeck-Lite" };
                save.FileTypeChoices.Add("JSON", new List<string> { ".json" });
                save.DefaultFileExtension = ".json";
                return (await save.PickSaveFileAsync())?.Path;
            case "folder":
                return (await new FolderPicker(window.Id).PickSingleFolderAsync())?.Path;
            default:
                throw new ArgumentOutOfRangeException(nameof(kind));
        }
    }
}
