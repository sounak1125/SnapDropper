using System.Globalization;
using System.Net;
using System.Text.Json;
using System.Text.Json.Serialization;

record ClipRange([property: JsonRequired] long StartMs, [property: JsonRequired] long EndMs)
{
    public long Length => EndMs - StartMs;

    public void Validate(double duration)
    {
        if (!double.IsFinite(duration) || StartMs < 0 || EndMs > Math.Round(duration * 1000) ||
            StartMs >= EndMs || Length < 1000)
            throw new UserError("Choose at least one second within this video.");
    }

    static string Stamp(long ms)
    {
        var time = TimeSpan.FromMilliseconds(ms);
        var hours = ms >= 3600000 ? $"{ms / 3600000:00}-" : "";
        return hours + $"{time.Minutes:00}-{time.Seconds:00}" + (ms % 1000 == 0 ? "" : $".{ms % 1000:000}");
    }
    public string Suffix => $" [{Stamp(StartMs)} to {Stamp(EndMs)}]";
}

partial class Downloader
{
    static readonly HttpClient RangeClient = new(new HttpClientHandler {
        UseCookies = false, AllowAutoRedirect = false
    }) { Timeout = TimeSpan.FromSeconds(15) };

    static string Field(JsonElement obj, string name) =>
        obj.TryGetProperty(name, out var value) && value.ValueKind == JsonValueKind.String ? value.GetString()! : "";

    static async Task AddInput(List<string> args, JsonElement stream, ClipRange trim, CancellationToken token)
    {
        // Only use URLs from the formats inspected by this process. Never accept URLs from Chrome.
        var url = Field(stream, "url");
        if (!Uri.TryCreate(url, UriKind.Absolute, out var uri) ||
            !(uri.Scheme == "https" && WebSource.PublicHost(uri)
              || uri.Scheme == "http" && uri.IsLoopback && uri.Host == "127.0.0.1"))
            throw new UserError("Trimming isn't available for this stream. Try another quality.");

        var agent = stream.TryGetProperty("http_headers", out var headers) ? Field(headers, "User-Agent") : "";
        var hls = Field(stream, "protocol") is "m3u8" or "m3u8_native";
        // Finite HLS playlists seek by segment. Direct media needs byte ranges so a late
        // clip doesn't silently fall back to reading the entire beginning of the file.
        if (!hls) {
            using var request = new HttpRequestMessage(HttpMethod.Get, uri);
            request.Headers.Range = new(0, 0);
            if (agent.Length > 0) request.Headers.TryAddWithoutValidation("User-Agent", agent);
            try {
                using var response = await RangeClient.SendAsync(request, HttpCompletionOption.ResponseHeadersRead, token);
                if (response.StatusCode != HttpStatusCode.PartialContent || response.Content.Headers.ContentRange?.From != 0)
                    throw new UserError("This stream doesn't allow a partial download. Refresh or try another quality.");
            } catch (HttpRequestException) {
                throw new UserError("Couldn't reach the clip source. Check your connection and refresh.");
            } catch (OperationCanceledException) when (!token.IsCancellationRequested) {
                throw new UserError("The clip source took too long to respond. Try again.");
            }
        }

        args.AddRange(["-protocol_whitelist", uri.IsLoopback ? "http,tcp" : "https,tls,tcp",
            "-rw_timeout", "15000000"]);
        if (agent.Length > 0) args.AddRange(["-user_agent", agent]);
        if (!hls) args.AddRange(["-seekable", "1"]);
        args.AddRange(["-ss", $"{trim.StartMs}ms", "-i", url]);
    }

    async Task<string> SaveClip(Media media, string format, string selector, string dir, ClipRange trim,
        Action<object> send, CancellationToken token)
    {
        using var metadata = JsonDocument.Parse(media.Metadata);
        var formats = metadata.RootElement.GetProperty("formats");
        var ids = selector.Split('+');
        var stage = format == "mp3" ? "Creating MP3 clip" : "Creating MP4 clip";
        send(new { type = "progress", stage = "Preparing clip", percent = 0 });
        List<string> args = ["-nostdin", "-hide_banner", "-loglevel", "warning", "-nostats",
            "-stats_period", "0.3", "-progress", "pipe:1", "-xerror"];
        foreach (var id in ids) {
            var stream = formats.EnumerateArray().First(f => Field(f, "format_id") == id);
            await AddInput(args, stream, trim, token);
        }
        // Seek every input independently, decode from the preceding keyframe, then encode
        // only the requested timeline. An output duration prevents extra trailing frames.
        args.AddRange(["-t", $"{trim.Length}ms", "-map_metadata", "-1", "-map_chapters", "-1"]);
        if (format == "mp3") {
            args.AddRange(["-map", "0:a:0", "-vn", "-c:a", "libmp3lame", "-q:a", "0"]);
        } else {
            args.AddRange(["-map", "0:v:0", "-map", $"{ids.Length - 1}:a:0?",
                "-c:v", "libx264", "-preset", "veryfast", "-crf", "18", "-fps_mode", "passthrough",
                "-c:a", "aac", "-b:a", "256k", "-movflags", "+faststart"]);
        }
        var filename = "clip." + format;
        args.Add(filename);
        int last = -1;
        await Execute("ffmpeg.exe", args, dir, line => {
            const string key = "out_time_us=";
            if (!line.StartsWith(key) || !long.TryParse(line.AsSpan(key.Length), out var elapsed)) return;
            var percent = (int)Math.Clamp(elapsed / (trim.Length * 10d), 0, 99);
            if (percent <= last) return;
            last = percent;
            send(new { type = "progress", stage, percent });
        }, token);
        await VerifyClip(filename, dir, format, trim, media.Duration, media.Audio.Length > 0, token);
        token.ThrowIfCancellationRequested();
        var name = Commit(Path.Combine(dir, filename), downloads, media.Title, media.Id, format, trim.Suffix);
        send(new { type = "progress", stage = "Clip saved", percent = 100 });
        return name;
    }

    async Task VerifyClip(string file, string dir, string format, ClipRange range, double duration, bool hasAudio, CancellationToken token)
    {
        var lines = new List<string>();
        await Execute("ffprobe.exe", ["-v", "error", "-show_entries", "stream=codec_type,duration",
            "-of", "csv=p=0", file], dir, lines.Add, token);
        // YouTube may round the reported end of a video up to a whole second.
        var tolerance = range.EndMs == Math.Round(duration * 1000) ? 1.05 : .15;
        string[] expected = format == "mp3" ? ["audio"] : hasAudio ? ["video", "audio"] : ["video"];
        foreach (var required in expected) {
            var line = lines.FirstOrDefault(l => l.StartsWith(required + ","));
            if (line == null || !double.TryParse(line.Split(',')[1], CultureInfo.InvariantCulture, out var seconds)
                || seconds <= 0 || seconds > range.Length / 1000d + .15 || seconds < range.Length / 1000d - tolerance)
                throw new UserError("Couldn't save the complete clip. Try another quality or a shorter range.");
        }
    }
}
