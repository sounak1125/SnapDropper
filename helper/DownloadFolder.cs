using System.Runtime.InteropServices;
using Microsoft.Win32;

record Destination(string Path, string Label, bool Custom);

class DownloadFolder(string settingsDir, string defaultPath)
{
    readonly string preference = Path.Combine(settingsDir, "download-folder.txt");
    public static string WindowsDownloads => Registry.GetValue(
        @"HKEY_CURRENT_USER\Software\Microsoft\Windows\CurrentVersion\Explorer\User Shell Folders",
        "{374DE290-123F-4565-9164-39C4925E467B}", null) as string
        ?? Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.UserProfile), "Downloads");

    public Destination Current()
    {
        string path;
        try { path = File.ReadAllText(preference); }
        catch (FileNotFoundException) { return new(defaultPath, "Downloads", false); }
        if (!Path.IsPathFullyQualified(path) || path.Any(char.IsControl))
            throw new UserError("Choose a new download folder or use Downloads.");
        var label = Path.GetFileName(Path.TrimEndingDirectorySeparator(path));
        return new(path, label.Length == 0 ? path : label, true);
    }

    public Destination ForDownload()
    {
        var folder = Current();
        if (!folder.Custom) Directory.CreateDirectory(folder.Path);
        if (!Directory.Exists(folder.Path))
            throw new UserError("Download folder unavailable. Reconnect the drive or choose another folder.");
        return folder;
    }

    public Destination Reset()
    {
        File.Delete(preference);
        return Current();
    }

    public Destination Choose(Func<string, string?> picker)
    {
        string initial;
        try { initial = Current().Path; }
        catch (UserError) { initial = defaultPath; }
        var selected = picker(initial);
        if (selected == null) return Current();
        if (!Path.IsPathFullyQualified(selected) || !Directory.Exists(selected))
            throw new UserError("Choose an available folder on a connected drive.");
        var path = Path.TrimEndingDirectorySeparator(Path.GetFullPath(selected));
        if (string.Equals(path, defaultPath, StringComparison.OrdinalIgnoreCase)) return Reset();
        // Test write access without overwriting an existing file or leaving a probe.
        using (new FileStream(Path.Combine(path, ".snapdropper-" + Guid.NewGuid().ToString("N")),
            FileMode.CreateNew, FileAccess.Write, FileShare.None, 1, FileOptions.DeleteOnClose)) { }
        var temp = preference + "." + Guid.NewGuid().ToString("N");
        try {
            File.WriteAllText(temp, path);
            File.Move(temp, preference, overwrite:true);
        } finally { File.Delete(temp); }
        return Current();
    }
}

// Use the native Windows folder dialog without adding a desktop UI runtime.
static class FolderPicker
{
    [ComImport, Guid("DC1C5A9C-E88A-4DDE-A5A1-60F82A20AEF7")]
    class FileOpenDialog { }

    [ComImport, Guid("43826D1E-E718-42EE-BC55-A1E261C37BFE"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
    interface IShellItem
    {
        void BindToHandler();
        void GetParent();
        void GetDisplayName(uint format, [MarshalAs(UnmanagedType.LPWStr)] out string path);
    }

    // Unused methods reserve their slots in the IFileDialog vtable.
    [ComImport, Guid("42F85136-DB7E-439C-85F1-E4075D135FC8"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
    interface IFileDialog
    {
        [PreserveSig] int Show(nint owner);
        void SetFileTypes();
        void SetFileTypeIndex();
        void GetFileTypeIndex();
        void Advise();
        void Unadvise();
        void SetOptions(uint options);
        void GetOptions(out uint options);
        void SetDefaultFolder();
        void SetFolder(IShellItem folder);
        void GetFolder();
        void GetCurrentSelection();
        void SetFileName();
        void GetFileName();
        void SetTitle([MarshalAs(UnmanagedType.LPWStr)] string title);
        void SetOkButtonLabel([MarshalAs(UnmanagedType.LPWStr)] string label);
        void SetFileNameLabel();
        void GetResult(out IShellItem item);
    }

    [DllImport("shell32.dll", CharSet = CharSet.Unicode, ExactSpelling = true)]
    static extern int SHCreateItemFromParsingName(string name, nint context, in Guid iid, out IShellItem item);

    public static string? Show(string initial, nint owner)
    {
        var dialog = (IFileDialog)new FileOpenDialog();
        try {
            const uint pickFolders = 0x20, forceFileSystem = 0x40, pathMustExist = 0x800, dontAddToRecent = 0x2000000;
            dialog.GetOptions(out var options);
            dialog.SetOptions(options | pickFolders | forceFileSystem | pathMustExist | dontAddToRecent);
            dialog.SetTitle("SnapDropper — Choose default download folder");
            dialog.SetOkButtonLabel("Use this folder");
            if (Directory.Exists(initial) && SHCreateItemFromParsingName(initial, 0, typeof(IShellItem).GUID, out var start) >= 0) {
                try { dialog.SetFolder(start); }
                finally { Marshal.ReleaseComObject(start); }
            }
            int result = dialog.Show(owner);
            if (result == unchecked((int)0x800704C7)) return null; // User cancelled.
            Marshal.ThrowExceptionForHR(result);
            dialog.GetResult(out var folder);
            try {
                folder.GetDisplayName(0x80058000, out var path); // SIGDN_FILESYSPATH
                return path;
            } finally { Marshal.ReleaseComObject(folder); }
        } finally { Marshal.ReleaseComObject(dialog); }
    }

    public static Task<Destination> Pick(DownloadFolder settings, nint owner)
    {
        var task = new TaskCompletionSource<Destination>(TaskCreationOptions.RunContinuationsAsynchronously);
        var ui = new Thread(() => {
            try { task.SetResult(settings.Choose(initial => Show(initial, owner))); }
            catch (Exception error) { task.SetException(error); }
        });
        ui.SetApartmentState(ApartmentState.STA);
        ui.Start();
        return task.Task;
    }
}
