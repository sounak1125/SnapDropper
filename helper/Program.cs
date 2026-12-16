using System.Buffers.Binary;
using System.Diagnostics;
using System.Text.Json;

record Request(string Type, string? Id, string? Format, int Resolution, ClipRange? Trim,
    string? Url, int Item, double Duration, string? AmazonTitle, string? SavedFolder, string? Version, bool ReportProgress);

class Host(nint owner)
{
    static readonly JsonSerializerOptions Json = new(JsonSerializerDefaults.Web);
    readonly Stream output = Console.OpenStandardOutput();
    readonly object gate = new();
    readonly DownloadFolder folders = new(AppContext.BaseDirectory, DownloadFolder.WindowsDownloads);
    Media? media;
    CancellationTokenSource? current;
    Task? job;
    object state = new { type = "idle" };

    void Send(object value)
    {
        lock (gate) {
            state = value;
            var bytes = JsonSerializer.SerializeToUtf8Bytes(value, Json);
            try {
                output.Write(BitConverter.GetBytes(bytes.Length));
                output.Write(bytes);
                output.Flush();
            } catch (IOException) { current?.Cancel(); }
        }
    }

    void Dispatch(Request request)
    {
        lock (gate) {
            if (request.Type == "status") { Send(state); return; }
            if (request.Type == "cancel") { current?.Cancel(); return; }
            if (current != null) { Send(state); return; }
            if (request.Type == "openFolder") {
                try {
                    var downloads = request.SavedFolder ?? folders.Current().Path;
                    if (!Path.IsPathFullyQualified(downloads) || !Directory.Exists(downloads))
                        throw new DirectoryNotFoundException();
                    Process.Start(new ProcessStartInfo(Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.Windows), "explorer.exe"))
                        { UseShellExecute = false, ArgumentList = { Path.GetFullPath(downloads) } })?.Dispose();
                } catch (Exception) { Send(new { type = "error", message = "Couldn't open the saved folder." }); return; }
                Send(new { type = "opened" }); return;
            }
            current = new();
            var token = current.Token;
            job = Task.Run(async () => {
                object result;
                try {
                    if (request.Type is "checkUpdate" or "installUpdate") {
                        // 1.1.0 closes the port on the first response.
                        result = await Updates.Handle(request.Type, request.Version, token, request.ReportProgress ? Send : null);
                    } else if (request.Type is "getFolder" or "chooseFolder" or "resetFolder") {
                        var folder = request.Type switch {
                            "chooseFolder" => await FolderPicker.Pick(folders, owner),
                            "resetFolder" => folders.Reset(),
                            _ => folders.Current()
                        };
                        result = new { type = "folder", folder };
                    } else if (request.Type == "inspect") {
                        var downloader = new Downloader(AppContext.BaseDirectory, DownloadFolder.WindowsDownloads);
                        media = null;
                        Send(new { type = "inspecting" });
                        media = await downloader.Inspect(request.Id ?? "", token, request.Url, request.Item, request.Duration, request.AmazonTitle);
                        result = new { type = "ready", video = media.Preview };
                    } else if (request.Type == "download" && media != null && request.Id == media.Id) {
                        // Read at transfer time, even for previously inspected videos.
                        var folder = folders.ForDownload();
                        var downloader = new Downloader(AppContext.BaseDirectory, folder.Path);
                        var name = await downloader.Save(media, request.Format ?? "", request.Resolution, Send, token, request.Trim);
                        result = new { type = "done", name, folder };
                    } else throw new UserError("Reopen SnapDropper to refresh the video.");
                } catch (OperationCanceledException) { result = new { type = "cancelled" }; }
                catch (UserError ex) { result = new { type = "error", message = ex.Message }; }
                catch (Exception ex) {
                    var message = ex switch {
                        _ when request.Type is "checkUpdate" or "installUpdate" =>
                            "Could not complete the update. Check your connection or use GitHub Releases.",
                        _ when request.Type is "getFolder" or "chooseFolder" or "resetFolder" =>
                            "Couldn't save this location. Choose a writable folder or use Downloads.",
                        UnauthorizedAccessException or IOException => "Couldn't write to the download folder. Check disk space and folder permissions.",
                        System.ComponentModel.Win32Exception => "Couldn't start a helper component. Run Setup.cmd again.",
                        _ => "Couldn't process this video. Refresh and try again."
                    };
                    result = new { type = "error", message };
                }
                lock (gate) {
                    current!.Dispose();
                    current = null;
                    Send(result);
                }
            });
        }
    }

    public async Task Listen()
    {
        using var input = Console.OpenStandardInput();
        var prefix = new byte[4];
        try {
            while (true) {
                await input.ReadExactlyAsync(prefix);
                int length = BinaryPrimitives.ReadInt32LittleEndian(prefix);
                if (length <= 0 || length > 65536) break;
                byte[] body = new byte[length];
                await input.ReadExactlyAsync(body);
                try {
                    if (JsonSerializer.Deserialize<Request>(body, Json) is { } request) Dispatch(request);
                } catch (JsonException) { Send(new { type = "error", message = "Invalid request." }); }
            }
        } catch (IOException) { }
        finally {
            lock (gate) current?.Cancel();
            if (job != null) await job;
        }
    }

    public static async Task Main(string[] args)
    {
        if (args.FirstOrDefault() != "chrome-extension://hcabdiipdgbmoghdcagmgdkbfpjmndkp/") return;
        const string prefix = "--parent-window=";
        var parent = args.FirstOrDefault(a => a.StartsWith(prefix, StringComparison.Ordinal));
        nint.TryParse(parent?[prefix.Length..], out var owner);
        await new Host(owner).Listen();
    }
}
