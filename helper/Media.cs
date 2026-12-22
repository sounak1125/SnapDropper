using System.Text.Json;
using System.Text.RegularExpressions;

record StreamInfo(string Id, int Width, int Height, double Fps, string Video, string Audio, string Ext, string Language)
{
    public bool HasAudio => Audio is not ("none" or "");
    public bool HasVideo => Video is not ("none" or "");
    public int Resolution => Math.Min(Width, Height);
    public bool Aac => Audio.StartsWith("mp4a") || Audio == "aac";
    public bool CompatibleVideo => new[] { "avc", "h264", "vp9", "vp09", "av01", "hevc", "hvc1", "hev1" }.Any(Video.StartsWith);
}

record Choice(int Resolution, int Width, int Height, double Fps, string Selector);
record Media(string Id, string Title, string Channel, double Duration, Choice[] Choices, string Audio, string Metadata,
    IReadOnlyDictionary<string, double> Sizes, string? Thumbnail = null)
{
    public object Preview => new {
        id = Id, title = Title, channel = Channel, duration = Duration, supportsTrim = true,
        thumbnail = Thumbnail, hasAudio = Audio.Length > 0,
        qualities = Choices.Select(c => new { resolution = c.Resolution, width = c.Width, height = c.Height, fps = c.Fps })
    };

    static string Text(JsonElement obj, string key) =>
        obj.TryGetProperty(key, out var p) && p.ValueKind == JsonValueKind.String ? p.GetString()! : "";
    static double Num(JsonElement obj, string key) =>
        obj.TryGetProperty(key, out var p) && p.ValueKind == JsonValueKind.Number ? p.GetDouble() : 0;
    static bool Yes(JsonElement obj, string key) =>
        obj.TryGetProperty(key, out var p) && p.ValueKind == JsonValueKind.True;

    public static Media Parse(string json, string id)
    {
        using var doc = JsonDocument.Parse(json);
        var data = doc.RootElement;
        var web = id.StartsWith("web:");
        if ((!web && Text(data, "id") != id) || Text(data, "_type") is not ("" or "video"))
            throw new UserError("Open a single video and try again.");
        if (Yes(data, "is_live") || Text(data, "live_status") is "is_live" or "is_upcoming" or "post_live")
            throw new UserError("Live videos and premieres aren't supported. Try again after the recording is available.");
        if (Text(data, "availability") is "private" or "premium_only" or "subscriber_only" or "needs_auth" || Num(data, "age_limit") >= 18)
            throw new UserError("This video requires special access. Choose a public video.");
        if (!data.TryGetProperty("formats", out var formats) || formats.ValueKind != JsonValueKind.Array)
            throw new UserError("No downloadable formats were found.");
        // yt-dlp orders formats from least to most preferred, including its language preference.
        var streams = formats.EnumerateArray()
            .Where(f => !Yes(f, "has_drm") && Regex.IsMatch(Text(f, "format_id"), @"\A[a-zA-Z0-9_-]{1,96}\z"))
            .Select(f => new StreamInfo(Text(f, "format_id"), (int)Num(f, "width"), (int)Num(f, "height"),
                Num(f, "fps"), Text(f, "vcodec"), Text(f, "acodec"), Text(f, "ext"), Text(f, "language")))
            .ToArray();
        var audio = streams.Where(f => f.HasAudio && !f.HasVideo).ToArray();
        var best = audio.LastOrDefault() ?? streams.LastOrDefault(f => f.HasAudio);
        var track = audio.LastOrDefault(a => a.Aac && a.Language == best?.Language)
            ?? audio.LastOrDefault(a => a.Audio == "opus" && a.Language == best?.Language);
        var choices = streams.Where(v => v.CompatibleVideo && v.Resolution > 0 &&
                (v.HasAudio ? v.Aac || v.Audio == "opus" : track != null || best == null))
            .GroupBy(v => v.Resolution).OrderByDescending(g => g.Key)
            // Prefer H.264 at equal frame rates for broad Windows playback support.
            .Select(g => g.OrderBy(v => v.Fps).ThenBy(v => web && v.HasAudio).ThenBy(v => v.Ext == "mp4")
                .ThenBy(v => v.Video.StartsWith("avc") || v.Video == "h264").Last())
            .Select(v => new Choice(v.Resolution, v.Width, v.Height, v.Fps,
                v.HasAudio || track == null ? v.Id : v.Id + "+" + track.Id)).ToArray();
        if (choices.Length == 0 && best == null) throw new UserError("No supported video or audio stream was found.");
        var sizes = new Dictionary<string, double>();
        foreach (var f in formats.EnumerateArray()) {
            var size = Num(f, "filesize");
            if (size <= 0) size = Num(f, "filesize_approx");
            if (size <= 0) size = Num(f, "tbr") * 125 * Num(data, "duration");
            sizes[Text(f, "format_id")] = size;
        }
        var channel = Text(data, "channel");
        return new(id, Text(data, "title"), channel == "" ? Text(data, "uploader") : channel,
            Num(data, "duration"), choices, best?.Id ?? "", json, sizes, web ? Text(data, "thumbnail") : null);
    }

    public string Select(string? format, int resolution) => format switch {
        "mp3" when Audio.Length == 0 => throw new UserError("This video has no audio track."),
        "mp3" when resolution == 0 => Audio,
        "mp4" => Choices.FirstOrDefault(c => c.Resolution == resolution)?.Selector
            ?? throw new UserError("That resolution isn't available. Refresh and try again."),
        _ => throw new UserError("Choose MP4 or MP3.")
    };
}

class UserError(string message) : Exception(message)
{
    public static UserError FromTool(string log)
    {
        string s = log.ToLowerInvariant();
        if (s.Contains("no space") || s.Contains("disk full")) return new("There isn't enough free disk space.");
        // Checked before "sign in": the full message is "Sign in to confirm you're not a bot".
        if (s.Contains("not a bot")) return new BotCheckError();
        if (s.Contains("private video") || s.Contains("sign in") || s.Contains("login") || s.Contains("log in") || s.Contains("members-only") || s.Contains("age-restricted"))
            return new("This site requires sign-in or additional access. Try a public post.");
        if (s.Contains("unsupported url") || s.Contains("no video") || s.Contains("no media"))
            return new("No supported public video found. Try opening the individual video or post.");
        if (s.Contains("drm")) return new("This video is protected and cannot be downloaded.");
        if (s.Contains("unavailable") || s.Contains("removed") || s.Contains("not available in"))
            return new("This video is unavailable or restricted.");
        if (s.Contains("timed out") || s.Contains("network") || s.Contains("connection") || s.Contains("getaddrinfo") || s.Contains("resolve"))
            return new("Couldn't reach the site. Check your connection and try again.");
        if (s.Contains("403") || s.Contains("429")) return new("The site refused the request. Refresh the video or try again later.");
        if (s.Contains("ffmpeg") || s.Contains("postprocessing")) return new("Media processing failed. Check disk space and run Setup.cmd again.");
        return new("Couldn't read this video. Refresh and try again, or check for a yt-dlp update.");
    }
}

class BotCheckError() : UserError("YouTube is blocking automated requests for this video right now. Try again later.");
