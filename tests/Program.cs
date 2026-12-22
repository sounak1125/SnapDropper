using System.Diagnostics;
using System.Net;
using System.Net.Sockets;
using System.Text;
using System.Text.Json;

if (args is ["--update", var archive]) {
    UpdateTests.Run(archive);
    return 0;
}

// yt-dlp stand-in started by BotCheckTests.
if (Path.GetFileName(Environment.ProcessPath) == BotCheckTests.Tool) return BotCheckTests.FakeTool(args);
if (args is ["--bot-check"]) {
    await BotCheckTests.Run();
    return 0;
}

static void Check(bool success, string label)
{
    if (!success) throw new Exception("FAIL: " + label);
    Console.WriteLine("PASS: " + label);
}

var tools = Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData), "SnapDropper");
var dir = Directory.CreateTempSubdirectory("SnapDropper-").FullName;
string Tool(string exe, params string[] arguments)
{
    var psi = new ProcessStartInfo(Path.Combine(tools, exe + ".exe")) {
        WorkingDirectory = dir, UseShellExecute = false, CreateNoWindow = true, RedirectStandardOutput = true
    };
    foreach (string a in arguments) psi.ArgumentList.Add(a);
    using var process = Process.Start(psi)!;
    string result = process.StandardOutput.ReadToEnd();
    process.WaitForExit();
    if (process.ExitCode != 0) throw new Exception(exe + " failed");
    return result;
}
JsonElement Probe(string name) => JsonDocument.Parse(Tool("ffprobe", "-v", "error", "-of", "json", "-show_streams", name)).RootElement.GetProperty("streams");
double Seconds(JsonElement e, string key) => double.Parse(e.GetProperty(key).GetString()!, System.Globalization.CultureInfo.InvariantCulture);
using var server = new TcpListener(IPAddress.Loopback, 0);
server.Start();
var root = "http://" + server.LocalEndpoint;
var id = "TESTvid-123";
var metadata = JsonSerializer.Serialize(new {
    id, title = "Test: 4K / clip", channel = "Test", duration = 1, extractor = "generic", extractor_key = "Generic",
    webpage_url = root + "/clip", formats = new object[] {
        new { format_id="1", url=root+"/audio", ext="m4a", vcodec="none", acodec="mp4a.40.2" },
        new { format_id="2", url=root+"/video", ext="mp4", vcodec="avc1", acodec="none", width=3840,height=2160,fps=24 },
    }
});
var downloader = new Downloader(tools, dir);
try {
    var locations = new DownloadFolder(dir, dir);
    var picked = Directory.CreateDirectory(Path.Combine(dir, "Media & clips ✓")).FullName;
    Check(!locations.Current().Custom && locations.ForDownload().Path == dir, "Downloads by default");
    var custom = locations.Choose(_ => picked);
    Check(custom.Custom && custom.Label == "Media & clips ✓" && !Directory.EnumerateFileSystemEntries(picked).Any(), "folder selection and write test cleanup");
    Check(new DownloadFolder(dir,dir).ForDownload() == custom, "saved folder survives helper restart");
    Check(locations.Choose(_ => null) == custom, "cancelling the folder picker preserves the last choice");
    try { locations.Choose(_ => "relative"); throw new Exception("relative location accepted"); }
    catch (UserError) { Check(locations.Current() == custom,"invalid selection leaves preference intact"); }
    Directory.Delete(picked);
    try { locations.ForDownload(); throw new Exception("silently replaced a missing folder"); }
    catch (UserError) { Check(!Directory.Exists(picked), "missing custom folder requires a new choice"); }
    Directory.CreateDirectory(picked);
    var customDownloader = new Downloader(tools, locations.ForDownload().Path);
    Check(!locations.Reset().Custom && new DownloadFolder(dir,dir).Current().Path == dir,"reset to Windows Downloads");
    var media = Media.Parse(metadata, id);
    foreach (var blocked in new[] { "http://example.com/clip", "file:///file.mp4", "https://localhost/", "https://127.0.0.1/", "https://user:pw@example.com/" })
        Check(!WebSource.PublicHost(new Uri(blocked)), "reject non-public URL");
    var silent = await downloader.ReadWebMedia("""
        {"title":"Silent","id":"a1","duration":5,"formats":[{"format_id":"dash-1","url":"https://media.example.com/v.mp4","protocol":"https","vcodec":"h264","acodec":"none","width":720,"height":1280,"ext":"mp4"}]}
        """, "web:test", 0, default);
    Check(silent.Select("mp4",720)=="dash-1" && silent.Audio=="", "silent Instagram-style video");
    try { silent.Select("mp3", 0); throw new Exception("Allowed silent MP3"); } catch (UserError) { }
    if (Environment.GetEnvironmentVariable("AMAZON_TEST_URL") is string demoUrl) {
        var key = "web:" + Convert.ToHexStringLower(System.Security.Cryptography.SHA256.HashData(Encoding.UTF8.GetBytes("1\n" + demoUrl)));
        var found = await downloader.Inspect(key, default, demoUrl, amazonTitle:"Product demo");
        Check(found.Title == "Product demo" && found.Audio != "" && found.Choices.Length > 0, "Amazon product title and tracks");
        Console.WriteLine("Amazon resolutions: " + string.Join(", ", found.Choices.Select(c => c.Resolution)));
        var name = await downloader.Save(found,"mp4",found.Choices.Last().Resolution, _ => {}, default);
        var tracks = Probe(name).EnumerateArray().Select(s => s.GetProperty("codec_type").GetString()).ToArray();
        Check(name == "Product demo.mp4" && tracks.Contains("video") && tracks.Contains("audio"),"Amazon MP4 with audio");
        var demoClip = await downloader.Save(found,"mp3",0,_ => {},default,new(1500,3000));
        Check(Math.Abs(Seconds(Probe(demoClip)[0],"duration") - 1.5)<.1,"Amazon MP3 clip");
        return 0;
    }
    if (Environment.GetEnvironmentVariable("LIVE_SITES") == "1") {
        var sites = new[] {
            "https://x.com/BrooklynNets/status/1349794411333394432",
            "https://www.instagram.com/reel/CDUMkliABpa/",
            "https://www.instagram.com/reel/Chunk8-jurw/",
            "https://www.w3schools.com/html/mov_bbb.mp4"
        };
        await Task.WhenAll(sites.Select(async url => {
            var key = "web:" + Convert.ToHexStringLower(System.Security.Cryptography.SHA256.HashData(Encoding.UTF8.GetBytes("1\n" + url)));
            var found = await downloader.Inspect(key, default, url);
            Console.WriteLine(url + " " + string.Join(", ",found.Choices.Select(c => c.Resolution+"p "+c.Selector)) + " audio=" + found.Audio + " duration=" + found.Duration);
            Check(found.Choices.Length > 0, "public stream selection " + url);
            if (url == sites.Last()) {
                var name = await downloader.Save(found,"mp4",found.Choices[0].Resolution, _ => {},default);
                var kinds = Probe(name).EnumerateArray().Select(s => s.GetProperty("codec_type").GetString()).ToArray();
                Check(kinds.Contains("video") && kinds.Contains("audio"),"public direct MP4 with audio");
                var cutName = await downloader.Save(found,"mp3",0,_ => {},default,new(1500,3000));
                Check(Math.Abs(Seconds(Probe(cutName)[0],"duration") - 1.5)<.1,"public direct MP3 clip");
            }
        }));
        return 0;
    }
    await BotCheckTests.Run();
    var combined = new TransferProgress([800, 200]);
    Check(combined.Update(0, 400, 800, false) == 40 && combined.Update(0, 800, 800, true) == 80
        && combined.Update(1, 0, 200, false) == 80 && combined.Update(1, 100, 200, false) == 90
        && combined.Update(1, 101, 400, false) == 90 && combined.Update(1, 400, 400, true) == 100,
        "combined byte progress never goes backwards when the audio estimate changes");
    var fallback = new TransferProgress([0, 0]);
    Check(fallback.Update(0, 20, 0, false) == null && fallback.Update(0, 100, 100, true) == 50
        && fallback.Update(1, 0, 0, false) == 50 && fallback.Update(1, 100, 100, true) == 100, "missing size fallback");
    Check(media.Select("mp4", 2160) == "2+1" && media.Select("mp3", 0) == "1", "separate MP4 and best audio selection");
    var portrait = Media.Parse(metadata.Replace("3840", "1080").Replace("2160", "1920"), id);
    Check(portrait.Choices.Single().Resolution == 1080, "vertical quality");
    try { media.Select("mp4", 1440); throw new Exception("Invalid selection accepted"); }
    catch (UserError) { Check(true, "unavailable quality rejected"); }
    try { await downloader.Inspect("../bad", default); throw new Exception("Invalid id accepted"); }
    catch (UserError) { Check(true, "invalid video ID rejected"); }
    try { await new Downloader(dir, dir).Inspect(id, default); throw new Exception("missing dependency not detected"); }
    catch (UserError e) { Check(e.Message.Contains("Setup.cmd"), "missing dependency instructions"); }
    Check(UserError.FromTool("getaddrinfo failed").Message.Contains("connection"), "network error");
    Check(UserError.FromTool("Video unavailable").Message.Contains("unavailable"), "unavailable video");
    foreach (string flag in new[] { "\"is_live\":true", "\"availability\":\"private\"" }) {
        try { Media.Parse("{" + flag + "," + metadata[1..], id); throw new Exception("Restricted video accepted"); }
        catch (UserError) { Check(true, "excluded " + flag); }
    }
    // One second of black video and a reference tone. All transfers stay on the loopback interface.
    Tool("ffmpeg", "-v","error","-f","lavfi","-i","color=black:s=3840x2160:r=24:d=1","-an","-c:v","libx264","-preset","ultrafast","video.mp4");
    Tool("ffmpeg", "-v","error","-f","lavfi","-i","sine=frequency=440:duration=1","-c:a","aac","-b:a","192k","audio.m4a");
    var audio = File.ReadAllBytes(Path.Combine(dir, "audio.m4a"));
    var video = File.ReadAllBytes(Path.Combine(dir, "video.mp4"));
    using var stop = new CancellationTokenSource();
    var loop = Task.Run(async () => {
        while (!stop.IsCancellationRequested) {
            using var client = await server.AcceptTcpClientAsync(stop.Token);
            using var stream = client.GetStream();
            using var reader = new StreamReader(stream);
            var request = await reader.ReadLineAsync();
            string? range = null;
            while (await reader.ReadLineAsync() is { Length: > 0 } header)
                if (header.StartsWith("Range: bytes=", StringComparison.OrdinalIgnoreCase)) range = header[13..];
            var bytes = request?.Contains("/audio") == true ? audio : video;
            int start = 0, end = bytes.Length - 1;
            var status = "200 OK";
            if (range != null && !request!.Contains("/no-seek")) {
                var bounds = range.Split('-');
                start = int.Parse(bounds[0]);
                if (bounds[1].Length > 0) end = Math.Min(end, int.Parse(bounds[1]));
                status = $"206 Partial Content\r\nContent-Range: bytes {start}-{end}/{bytes.Length}";
            }
            try {
                await stream.WriteAsync(Encoding.ASCII.GetBytes($"HTTP/1.1 {status}\r\nContent-Length: {end-start+1}\r\nConnection: close\r\n\r\n"));
                await stream.WriteAsync(bytes.AsMemory(start, end-start+1));
            } catch (IOException) { /* FFmpeg can close a range early when it seeks. */ }
        }
    });
    var events = new List<string>();
    void Progress(object value) { events.Add(JsonSerializer.Serialize(value)); }
    var mp4 = await downloader.Save(media, "mp4", 2160, Progress, default);
    Console.WriteLine(string.Join('\n', events.TakeLast(8)));
    var percentages = events.Where(x => x.Contains("Downloading")).Select(x =>
        JsonSerializer.Deserialize<JsonElement>(x).GetProperty("percent").GetDouble()).ToArray();
    Check(percentages.SequenceEqual(percentages.Order()) && percentages.Last() == 100
          && !events.Any(x => x.Contains("Downloading video") && x.Contains("\"percent\":100"))
          && events.Any(x => x.Contains("Downloading audio")) && events.Any(x => x.Contains("Finishing MP4")), "continuous progress across both downloads");
    var streams = Probe(mp4);
    var v = streams.EnumerateArray().Single(x => x.GetProperty("codec_type").GetString() == "video");
    var a = streams.EnumerateArray().Single(x => x.GetProperty("codec_type").GetString() == "audio");
    Check(v.GetProperty("width").GetInt32() == 3840 && v.GetProperty("height").GetInt32() == 2160
        && v.GetProperty("r_frame_rate").GetString() == "24/1", "4K output preserves frame rate");
    Check(Math.Abs(Seconds(v,"start_time") - Seconds(a,"start_time")) < .05 && Math.Abs(Seconds(v,"duration") - Seconds(a,"duration")) < .05, "audio/video sync within 50ms");
    var audioName = await customDownloader.Save(media, "mp3", 0, Progress, default);
    var mp3 = Path.Combine(picked, audioName);
    Check(File.Exists(mp3) && !File.Exists(Path.Combine(dir, audioName)), "active transfer keeps its chosen folder after reset");
    var track = Probe(mp3).EnumerateArray().Single();
    Check(track.GetProperty("codec_name").GetString() == "mp3" && Math.Abs(Seconds(track,"duration") - 1) < .1, "MP3 codec and duration");
    Tool("ffmpeg", "-v","error","-xerror","-i",mp3,"-f","null","-");
    Check(Downloader.Commit(Path.Combine(dir, "video.mp4"), dir, media.Title, id, "mp4") == "Test_ 4K _ clip (1).mp4", "safe filenames and duplicate protection");
    foreach (var bad in new ClipRange[] { new(-1, 1000), new(1, 1000), new(1500, 1000), new(0, 3001) }) {
        try { bad.Validate(3); throw new Exception("Invalid trim accepted"); }
        catch (UserError) { }
    }
    Check(new ClipRange(3600123, 3610000).Suffix == " [01-00-00.123 to 01-00-10]", "long fractional timestamp filenames");
    // The first keyframe is black. White starts at 1s. A 1.25s cut must begin on white.
    Tool("ffmpeg", "-v","error","-f","lavfi","-i","color=black:s=3840x2160:r=24:d=3",
        "-vf","drawbox=color=white:t=fill:enable='gte(t,1)'","-c:v","libx264","-g","240","-sc_threshold","0",
        "-preset","ultrafast","-movflags","+faststart","long.mp4");
    Tool("ffmpeg", "-v","error","-f","lavfi","-i","sine=frequency=440:duration=3","-c:a","aac","-movflags","+faststart","long.m4a");
    video = File.ReadAllBytes(Path.Combine(dir, "long.mp4"));
    audio = File.ReadAllBytes(Path.Combine(dir, "long.m4a"));
    var longer = media with { Duration = 3 };
    var noSeek = longer with { Metadata = metadata.Replace("/video", "/no-seek") };
    try { await downloader.Save(noSeek, "mp4", 2160, Progress, default, new(1000, 2500)); throw new Exception("Unseekable input accepted"); }
    catch (UserError e) { Check(e.Message.Contains("partial download"), "no fallback to full download"); }
    events.Clear();
    var clip = Path.Combine(picked, await customDownloader.Save(longer, "mp4", 2160, Progress, default, new(1250, 2500)));
    Check(File.Exists(clip),"4K MP4 clip in custom folder");
    var cut = Probe(clip).EnumerateArray().ToArray();
    Check(clip.EndsWith("[00-01.250 to 00-02.500].mp4") && cut.Length == 2 &&
        cut[0].GetProperty("height").GetInt32() == 2160 && cut[0].GetProperty("r_frame_rate").GetString() == "24/1" &&
        cut.All(s => Math.Abs(Seconds(s,"duration") - 1.25) < .05 && Seconds(s,"start_time") < .05), "4K fractional clip timing, name, sync and frame rate");
    var stats = Tool("ffmpeg","-v","error","-i",clip,"-vf","signalstats,metadata=print:key=lavfi.signalstats.YAVG:file=-","-frames:v","1","-f","null","-");
    Check(stats.Contains("YAVG=235"), "first frame comes from after the selected non-keyframe cut");
    var values = events.Select(x => JsonSerializer.Deserialize<JsonElement>(x).GetProperty("percent").GetInt32()).ToArray();
    Check(values.Length > 2 && values.SequenceEqual(values.Order()) && values.First() == 0 && values.Last() == 100, "clip progress is continuous");
    foreach (var range in new ClipRange[] { new(0, 1000), new(1010, 2200), new(1750, 3000) }) {
        var name = await downloader.Save(longer, "mp3", 0, Progress, default, range);
        var sound = Probe(name).EnumerateArray().Single();
        Check(sound.GetProperty("codec_name").GetString() == "mp3" && Math.Abs(Seconds(sound,"duration") - range.Length / 1000d) < .06, "MP3 " + range.Suffix);
    }
    using var abortClip = new CancellationTokenSource();
    try {
        await downloader.Save(longer, "mp4", 2160, e => {
            if (JsonSerializer.Serialize(e).Contains("Creating MP4")) abortClip.Cancel();
        }, abortClip.Token, new(500, 2900));
        throw new Exception("Clip cancellation ignored");
    } catch (OperationCanceledException) { Check(Directory.EnumerateDirectories(dir,"*",SearchOption.AllDirectories).SequenceEqual([picked]), "clip cancellation cleanup"); }
    Tool("ffmpeg", "-v","error","-f","lavfi","-i","color=black:s=360x640:r=30:d=3",
        "-i","long.m4a","-c:v","libx264","-c:a","copy","-movflags","+faststart","portrait.mp4");
    video = File.ReadAllBytes(Path.Combine(dir,"portrait.mp4"));
    var shortMedia = Media.Parse(JsonSerializer.Serialize(new {
        id, title = "Short", duration = 3, formats = new[] { new {
            format_id="18", url=root+"/video", ext="mp4", vcodec="avc1", acodec="mp4a.40.2", width=360,height=640,fps=30
        } }
    }), id);
    foreach (var range in new ClipRange[] { new(0, 1000), new(1750, 3000) }) {
        var name = await downloader.Save(shortMedia, "mp4", 360, Progress, default, range);
        var tracks = Probe(name).EnumerateArray().ToArray();
        Check(tracks.Length == 2 && tracks[0].GetProperty("height").GetInt32() == 640 &&
            tracks.All(s => Math.Abs(Seconds(s,"duration") - range.Length / 1000d) < .05), "vertical combined MP4 " + range.Suffix);
    }
    using var cancel = new CancellationTokenSource(400);
    try { await downloader.Save(media, "mp3", 0, Progress, cancel.Token); throw new Exception("Cancelled download completed"); }
    catch (OperationCanceledException) { Check(Directory.EnumerateDirectories(dir,"*",SearchOption.AllDirectories).SequenceEqual([picked]), "cancel and partial file cleanup"); }
    stop.Cancel();
    try { await loop; } catch (OperationCanceledException) { }
    if (Environment.GetEnvironmentVariable("LIVE_CLIP") == "1") {
        var live = await downloader.Inspect("YE7VzlLtp-4", default);
        foreach (var kind in new[] { "mp4", "mp3" }) {
            var name = await downloader.Save(live, kind, kind == "mp4" ? 360 : 0,
                x => Console.WriteLine(JsonSerializer.Serialize(x)), default, new(80250, 84250));
            Check(Probe(name).EnumerateArray().All(s => Math.Abs(Seconds(s, "duration") - 4) < .1), "live " + kind + " clip");
        }
    }
} finally {
    Directory.Delete(dir, recursive: true);
}
return 0;
