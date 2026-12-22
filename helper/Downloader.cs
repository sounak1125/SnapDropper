using System.Diagnostics;
using System.Text;
using System.Text.RegularExpressions;

// yt-dlp transfers the selected video first and then its audio, with separate byte counters.
class TransferProgress(double[] sizes)
{
    double? last;

    public double? Update(int index, double bytes, double total, bool finished)
    {
        if (total > 0) sizes[index] = total;
        if (finished && bytes > 0) sizes[index] = bytes;
        if (finished && index == sizes.Length - 1) return last = 100;
        if (sizes[index] <= 0 && !finished) return last;
        double fraction = finished ? 1 : Math.Clamp(bytes / sizes[index], 0, 1);
        // If a track has no estimate, give each track equal weight until sizes are known.
        var overall = sizes.All(s => s > 0)
            ? (sizes.Take(index).Sum() + fraction * sizes[index]) / sizes.Sum()
            : (index + fraction) / sizes.Length;
        // Estimates can grow during segmented downloads. Never reverse or finish prematurely.
        return last = Math.Max(last ?? 0, Math.Min(99, overall * 100));
    }
}

partial class Downloader(string tools, string downloads)
{
    string Tool(string name) => Path.Combine(tools, name);
    async Task Run(IEnumerable<string> args, string cwd, Action<string> line, CancellationToken token)
    {
        var node = File.Exists(Tool("node.txt")) ? File.ReadAllText(Tool("node.txt")).Trim() : "";
        if (!File.Exists(node) || new[] { "yt-dlp.exe", "ffmpeg.exe", "ffprobe.exe" }.Any(f => !File.Exists(Tool(f))))
            throw new UserError("A helper component is missing. Run Setup.cmd again.");
        string[] common = ["--ignore-config", "--no-plugin-dirs", "--no-playlist", "--no-cache-dir",
            "--encoding", "utf-8", "--color", "never", "--socket-timeout", "15", "--retries", "2",
            "--js-runtimes", "node:" + node, "--ffmpeg-location", tools];
        await Execute("yt-dlp.exe", common.Concat(args), cwd, line, token);
    }

    async Task Execute(string tool, IEnumerable<string> args, string cwd, Action<string> line, CancellationToken token)
    {
        var info = new ProcessStartInfo(Tool(tool)) {
            WorkingDirectory = cwd, UseShellExecute = false, CreateNoWindow = true,
            RedirectStandardOutput = true, RedirectStandardError = true, RedirectStandardInput = true,
            StandardOutputEncoding = Encoding.UTF8, StandardErrorEncoding = Encoding.UTF8
        };
        foreach (var a in args) info.ArgumentList.Add(a);
        token.ThrowIfCancellationRequested();
        using var proc = Process.Start(info) ?? throw new UserError("Couldn't start a media tool. Run Setup.cmd again.");
        proc.StandardInput.Close();
        using var registration = token.Register(() => {
            try { proc.Kill(entireProcessTree: true); }
            catch (InvalidOperationException) { }
            catch (System.ComponentModel.Win32Exception) { }
        });
        var stderr = proc.StandardError.ReadToEndAsync();
        while (await proc.StandardOutput.ReadLineAsync() is { } output) line(output);
        await proc.WaitForExitAsync();
        var errors = await stderr;
        token.ThrowIfCancellationRequested();
        if (tool == "ffmpeg.exe" && errors.Contains("could not seek", StringComparison.OrdinalIgnoreCase))
            throw new UserError("This source couldn't seek to the selected time. Try another quality.");
        if (proc.ExitCode != 0) throw UserError.FromTool(errors);
    }

    static readonly TimeSpan[] BotRetryDelays = [TimeSpan.FromSeconds(1), TimeSpan.FromSeconds(3)];

    public async Task<Media> Inspect(string id, CancellationToken token, string? url = null, int item = 1, double duration = 0,
        string? amazonTitle = null)
    {
        bool web = url != null;
        if (!web && !Regex.IsMatch(id, @"\A[A-Za-z0-9_-]{11}\z")) throw new UserError("Invalid YouTube video ID.");
        string? metadata = null, found = null;
        BotCheckError? blocked = null;
        using var timeout = CancellationTokenSource.CreateLinkedTokenSource(token);
        timeout.CancelAfter(TimeSpan.FromSeconds(60));
        try {
            if (web) {
                await WebSource.CheckRequest(id, url!, item, timeout.Token);
                await Run(["--dump-json", "--skip-download", "--playlist-items", item.ToString(), "--extractor-retries", "1",
                    "--", url!], tools, s => metadata ??= s, timeout.Token);
                if (metadata == null) throw new UserError("No public video found. Open the individual post and try again.");
                var media = await ReadWebMedia(metadata, id, duration, timeout.Token);
                // Amazon's HLS filenames are generic. Use the public listing title
                // for display and the safe filename builder, never for tool arguments.
                if (amazonTitle is { Length: > 0 and <= 160 } && !string.IsNullOrWhiteSpace(amazonTitle)
                    && !amazonTitle.Any(char.IsControl) && new Uri(url!).Host == "m.media-amazon.com")
                    media = media with { Title = amazonTitle.Trim() };
                return media;
            }
            // YouTube's bot check can reject one request and accept the next. All attempts share the timeout above.
            for (int attempt = 0; metadata == null; attempt++) {
                try {
                    await Run(["--dump-single-json", "--skip-download", "--", "https://www.youtube.com/watch?v=" + id],
                        tools, s => found = s, timeout.Token);
                    metadata = found ?? throw new UserError("No video information was returned.");
                } catch (BotCheckError e) when (attempt < BotRetryDelays.Length) {
                    blocked = e;
                    await Task.Delay(BotRetryDelays[attempt], timeout.Token);
                }
            }
        } catch (OperationCanceledException) when (blocked != null && !token.IsCancellationRequested) {
            throw blocked;
        } catch (OperationCanceledException) when (!token.IsCancellationRequested) {
            throw new UserError("The site took too long to respond. Check your connection and retry.");
        }
        return Media.Parse(metadata, id);
    }

    public async Task<string> Save(Media media, string format, int resolution, Action<object> send, CancellationToken token,
        ClipRange? trim = null)
    {
        var selector = media.Select(format, resolution);
        trim?.Validate(media.Duration);
        if (media.Id.StartsWith("web:")) await WebSource.CheckSelection(media, selector, token);
        var dir = Path.Combine(downloads, ".snapdropper-" + Guid.NewGuid().ToString("N"));
        Directory.CreateDirectory(dir);
        try {
            if (trim != null)
                return await SaveClip(media, format, selector, dir, trim, send, token);
            // Use only stream selectors and metadata from the inspection, never a client-supplied output path.
            await File.WriteAllTextAsync(Path.Combine(dir, "source.json"), media.Metadata, token);
            List<string> args = ["--load-info-json", "source.json", "-f", selector, "-o", "media.%(ext)s",
                "--no-simulate", "--no-overwrites", "--newline", "--progress", "--progress-delta", "0.3",
                "--progress-template", "download:bytes|%(info.format_id)s|%(progress.downloaded_bytes)s|%(progress.total_bytes,progress.total_bytes_estimate)s|%(progress.speed)s|%(progress.status)s",
                "--progress-template", "postprocess:processing"];
            if (format == "mp3") args.AddRange(["-x", "--audio-format", "mp3", "--audio-quality", "0"]);
            else args.AddRange(["--merge-output-format", "mp4", "--remux-video", "mp4"]);
            var parts = selector.Split('+');
            var progress = new TransferProgress(parts.Select(id => media.Sizes.GetValueOrDefault(id)).ToArray());
            bool processing = false;
            await Run(args, dir, output => {
                if (output.StartsWith("bytes|")) {
                    var fields = output.Split('|');
                    if (fields.Length != 6) return;
                    double.TryParse(fields[2], System.Globalization.CultureInfo.InvariantCulture, out var bytes);
                    double.TryParse(fields[3], System.Globalization.CultureInfo.InvariantCulture, out var size);
                    double.TryParse(fields[4], System.Globalization.CultureInfo.InvariantCulture, out var speed);
                    var index = Math.Max(Array.IndexOf(parts, fields[1]), 0);
                    var stage = format == "mp3" || index == 1 ? "Downloading audio" : "Downloading video";
                    var percent = progress.Update(index, bytes, size, fields[5] == "finished");
                    send(new { type = "progress", stage, speed, percent });
                } else if (!processing && output.StartsWith("processing")) {
                    processing = true;
                    send(new { type = "progress", stage = format == "mp3" ? "Converting audio" : "Finishing MP4" });
                }
            }, token);
            token.ThrowIfCancellationRequested();
            var source = Path.Combine(dir, "media." + format);
            if (!File.Exists(source) || new FileInfo(source).Length == 0)
                throw new UserError("The selected format couldn't be saved. Try another quality.");
            return Commit(source, downloads, media.Title, media.Id, format);
        } finally {
            // The directory is uniquely created for this job, never supplied by a client.
            for (var attempt = 0; attempt < 4; attempt++) {
                try { Directory.Delete(dir, recursive: true); break; }
                catch (IOException) { await Task.Delay(150); }
                catch (UnauthorizedAccessException) { break; }
            }
        }
    }

    internal static string Commit(string source, string folder, string title, string id, string format, string suffix = "")
    {
        var clean = string.Concat(title.Select(c => Path.GetInvalidFileNameChars().Contains(c) ? '_' : c)).Trim().TrimEnd('.');
        if (clean.Length > 120) clean = clean[..(char.IsHighSurrogate(clean[119]) ? 119 : 120)].TrimEnd(' ', '.');
        if (clean.Length == 0) clean = id;
        if (Regex.IsMatch(clean, @"^(con|prn|aux|nul|com[1-9]|lpt[1-9])(\.|$)", RegexOptions.IgnoreCase)) clean = "_" + clean;
        for (int i = 0; i < 10000; i++) {
            var name = clean + suffix + (i == 0 ? "" : $" ({i})") + "." + format;
            var target = Path.Combine(folder, name);
            try { File.Move(source, target, overwrite: false); return name; }
            catch (IOException) when (File.Exists(target) || Directory.Exists(target)) { }
        }
        throw new UserError("Too many files with this title already exist.");
    }
}
