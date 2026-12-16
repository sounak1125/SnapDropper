using System.Globalization;
using System.Net;
using System.Net.Sockets;
using System.Security.Cryptography;
using System.Text;
using System.Text.Json;
using System.Text.Json.Nodes;

static class WebSource
{
    static readonly IPNetwork[] Local = new[] {
        "0.0.0.0/8", "10.0.0.0/8", "100.64.0.0/10", "127.0.0.0/8", "169.254.0.0/16",
        "172.16.0.0/12", "192.0.0.0/24", "192.168.0.0/16", "198.18.0.0/15", "224.0.0.0/3",
        "::/96", "fc00::/7", "fe80::/10", "ff00::/8"
    }.Select(IPNetwork.Parse).ToArray();

    public static bool PublicHost(Uri url) => url.Scheme == "https" && url.IsDefaultPort &&
        url.UserInfo.Length == 0 && url.HostNameType == UriHostNameType.Dns &&
        url.Host.Contains('.') && !url.Host.EndsWith('.') &&
        !new[] { ".local", ".internal", ".localhost", ".lan", ".home" }.Any(s => url.Host.EndsWith(s, StringComparison.OrdinalIgnoreCase));

    public static async Task CheckUrl(string? url, CancellationToken token)
    {
        if (!Uri.TryCreate(url, UriKind.Absolute, out var uri) || !PublicHost(uri) ||
            url.Any(char.IsControl)) throw new UserError("Open a public HTTPS video page.");
        try {
            var addresses = await Dns.GetHostAddressesAsync(uri.IdnHost, token);
            if (addresses.Length == 0 || addresses.Any(a =>
                Local.Any(n => n.Contains(a.IsIPv4MappedToIPv6 ? a.MapToIPv4() : a))))
                throw new UserError("Private network sources aren't supported.");
        } catch (SocketException) {
            throw new UserError("Couldn't reach the video host. Check your connection and retry.");
        }
    }

    public static async Task CheckRequest(string key, string url, int item, CancellationToken token)
    {
        var digest = SHA256.HashData(Encoding.UTF8.GetBytes($"{item}\n{url}"));
        if (url.Length > 8192 || item is < 1 or > 99 || key != "web:" + Convert.ToHexStringLower(digest))
            throw new UserError("Refresh the video page and try again.");
        await CheckUrl(url, token);
    }

    public static async Task CheckSelection(Media media, string selector, CancellationToken token)
    {
        using var data = JsonDocument.Parse(media.Metadata);
        var formats = data.RootElement.GetProperty("formats");
        foreach (var id in selector.Split('+')) {
            var f = formats.EnumerateArray().Single(s => s.GetProperty("format_id").GetString() == id);
            await CheckUrl(f.GetProperty("url").GetString(), token);
            if (f.TryGetProperty("fragment_base_url", out var root) && root.ValueKind == JsonValueKind.String)
                await CheckUrl(root.GetString(), token);
        }
    }
}

partial class Downloader
{
    // Some site extractors report dimensions without codecs. Direct files often
    // have neither. Probe one representative stream rather than every rendition.
    async Task<JsonObject?> ProbeWeb(JsonNode f, CancellationToken token)
    {
        var url = f["url"]!.ToString();
        await WebSource.CheckUrl(url, token);
        using var deadline = CancellationTokenSource.CreateLinkedTokenSource(token);
        deadline.CancelAfter(TimeSpan.FromSeconds(12));
        List<string> args = ["-v", "error", "-protocol_whitelist", "https,tls,tcp", "-rw_timeout", "8000000",
            "-probesize", "2000000", "-analyzeduration", "3000000"];
        if (f["http_headers"]?["User-Agent"] is JsonNode agent) args.AddRange(["-user_agent", agent.ToString()]);
        args.AddRange(["-show_entries", "format=duration:stream=codec_type,codec_name,width,height,avg_frame_rate", "-of", "json", url]);
        var json = new StringBuilder();
        try {
            await Execute("ffprobe.exe", args, tools, line => json.AppendLine(line), deadline.Token);
            return JsonNode.Parse(json.ToString())?.AsObject();
        } catch (OperationCanceledException) when (!token.IsCancellationRequested) { return null; }
        catch (UserError) { return null; }
        catch (JsonException) { return null; }
    }

    internal async Task<Media> ReadWebMedia(string json, string key, double playerDuration, CancellationToken token)
    {
        var data = JsonNode.Parse(json)!.AsObject();
        if (data["formats"] is not JsonArray formats || data["is_live"]?.ToString() == "true" ||
            data["live_status"]?.ToString() is "is_live" or "is_upcoming" or "post_live" ||
            data["availability"]?.ToString() is "private" or "premium_only" or "subscriber_only" or "needs_auth" ||
            data["has_drm"]?.ToString() == "true" || (data["age_limit"]?.GetValue<double>() ?? 0) >= 18)
            throw new UserError("Choose a public, recorded video without access restrictions.");

        var usable = formats.OfType<JsonObject>().Where(f =>
            f["has_drm"]?.ToString() != "true" && f["format_id"] != null &&
            Uri.TryCreate(f["url"]?.ToString(), UriKind.Absolute, out var uri) && WebSource.PublicHost(uri) &&
            f["protocol"]?.ToString() is "https" or "m3u8_native" or "m3u8" or "http_dash_segments").ToList();
        if (usable.Count == 0) throw new UserError("No supported public streams found on this page.");
        var candidates = usable.Where(f => f["vcodec"]?.ToString() != "none" &&
            f["ext"]?.ToString() is "mp4" or "webm" or "mov" or "m4v").ToList();
        if ((data["duration"]?.GetValue<double>() ?? 0) <= 0 && playerDuration is > 0 and < 604800)
            data["duration"] = playerDuration;
        bool missingDuration = (data["duration"]?.GetValue<double>() ?? 0) <= 0;
        var sample = candidates.LastOrDefault(f => f["protocol"]?.ToString() == "https" &&
            (f["acodec"] == null || f["vcodec"] == null || f["width"] == null))
            ?? (missingDuration ? candidates.LastOrDefault() : null);
        if (sample != null && await ProbeWeb(sample, token) is { } info) {
            if (missingDuration && double.TryParse(info["format"]?["duration"]?.ToString(),
                CultureInfo.InvariantCulture, out var seconds) && double.IsFinite(seconds)) data["duration"] = seconds;
            var tracks = info["streams"]?.AsArray().OfType<JsonObject>().ToList() ?? [];
            var video = tracks.FirstOrDefault(t => t["codec_type"]?.ToString() == "video");
            var audio = tracks.FirstOrDefault(t => t["codec_type"]?.ToString() == "audio");
            if (video != null) {
                sample["width"] = video["width"]?.DeepClone();
                sample["height"] = video["height"]?.DeepClone();
                var fps = video["avg_frame_rate"]?.ToString().Split('/');
                if (fps?.Length == 2 && int.TryParse(fps[0], out var frames) && int.TryParse(fps[1], out var span) && span > 0)
                    sample["fps"] = (double)frames / span;
                foreach (var f in candidates.Where(f => f["ext"]?.ToString() == sample["ext"]?.ToString()
                    && f["protocol"]?.ToString() == sample["protocol"]?.ToString())) {
                    f["vcodec"] ??= video["codec_name"]?.DeepClone();
                    f["acodec"] ??= audio?["codec_name"]?.ToString() ?? "none";
                }
            }
        }

        // X supplies progressive MP4s alongside HLS video-only renditions. The HLS
        // audio playlist may lack a codec tag even when it is a valid audio track.
        foreach (var f in usable) {
            if (f["vcodec"]?.ToString() == "none" && f["protocol"]?.ToString() is "m3u8" or "m3u8_native")
                f["acodec"] ??= "aac";
        }
        if (data["extractor_key"]?.ToString() == "Twitter") {
            foreach (var f in candidates.Where(f => f["protocol"]?.ToString() == "https")) {
                f["vcodec"] ??= "h264";
                f["acodec"] ??= "aac";
            }
        }
        formats.Clear();
        foreach (var f in usable) formats.Add(f);
        return Media.Parse(data.ToJsonString(), key);
    }
}
