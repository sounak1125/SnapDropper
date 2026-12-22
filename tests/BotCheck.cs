using System.Diagnostics;
using System.Text.Json;

// Runs the real Inspect code against a copy of this program named yt-dlp.exe. No network or installed tools.
static class BotCheckTests
{
    public const string Tool = "yt-dlp.exe";
    const string Id = "TESTvid-123";

    public static int FakeTool(string[] args)
    {
        // The helper starts tools in their own folder. scenario.txt holds the number of blocked lookups or an error.
        File.AppendAllText("lookups.txt", "x");
        var lookup = File.ReadAllText("lookups.txt").Length;
        var scenario = File.ReadAllText("scenario.txt");
        bool counted = int.TryParse(scenario, out var blocks);
        if (!counted || lookup <= blocks) {
            Console.Error.WriteLine($"ERROR: [youtube] {Id}: " + (counted
                ? "Sign in to confirm you\u2019re not a bot. Use --cookies-from-browser or --cookies for the authentication."
                : scenario));
            return 1;
        }
        if (!args[^1].EndsWith(Id)) return 2;
        Console.WriteLine(JsonSerializer.Serialize(new { id = Id, title = "Recovered", duration = 5, formats = new[] {
            new { format_id = "18", ext = "mp4", vcodec = "avc1", acodec = "mp4a.40.2", width = 640, height = 360 } } }));
        return 0;
    }

    static async Task<(Media? Media, Exception? Error, int Lookups, double Seconds)> Inspect(string scenario, int cancelAfter = -1)
    {
        var tools = Directory.CreateTempSubdirectory("SnapDropper-").FullName;
        try {
            foreach (var file in Directory.EnumerateFiles(AppContext.BaseDirectory))
                File.Copy(file, Path.Combine(tools, Path.GetFileName(file)));
            File.Copy(Environment.ProcessPath!, Path.Combine(tools, Tool));
            foreach (var name in new[] { "ffmpeg.exe", "ffprobe.exe" }) File.WriteAllText(Path.Combine(tools, name), "");
            File.WriteAllText(Path.Combine(tools, "node.txt"), Environment.ProcessPath);
            File.WriteAllText(Path.Combine(tools, "scenario.txt"), scenario);
            using var cancel = new CancellationTokenSource(cancelAfter);
            var clock = Stopwatch.StartNew();
            Media? media = null;
            Exception? error = null;
            try { media = await new Downloader(tools, tools).Inspect(Id, cancel.Token); }
            catch (Exception e) when (e is UserError or OperationCanceledException) { error = e; }
            var log = Path.Combine(tools, "lookups.txt");
            return (media, error, File.Exists(log) ? File.ReadAllText(log).Length : 0, clock.Elapsed.TotalSeconds);
        } finally {
            await DeleteFolder(tools);
        }
    }

    // Windows can keep a program locked for a moment after it exits. A leftover temporary folder isn't a test failure.
    static async Task DeleteFolder(string path)
    {
        for (var attempt = 0; attempt < 20; attempt++) {
            try { Directory.Delete(path, recursive: true); return; }
            catch (Exception e) when (e is IOException or UnauthorizedAccessException) { await Task.Delay(250); }
        }
        Console.WriteLine("Note: couldn't remove " + path);
    }

    public static async Task Run()
    {
        var failures = 0;
        void Check(bool success, string label)
        {
            if (!success) failures++;
            Console.WriteLine((success ? "PASS: " : "FAIL: ") + label);
        }
        var clean = Inspect("0");
        var once = Inspect("1");
        var twice = Inspect("2");
        var always = Inspect("99");
        var secret = Inspect("Private video. Sign in if you've been granted access to this video");
        // Lands inside the three second wait before the final lookup.
        var cancelled = Inspect("99", 2500);
        await Task.WhenAll(clean, once, twice, always, secret, cancelled);

        var r = await clean;
        Check(r.Media?.Title == "Recovered" && r.Lookups == 1, "working video is looked up once");
        r = await once;
        Check(r.Media?.Title == "Recovered" && r.Lookups == 2, $"recovers after one bot check ({r.Seconds:0.0}s)");
        r = await twice;
        Check(r.Media?.Title == "Recovered" && r.Lookups == 3, $"recovers after two bot checks ({r.Seconds:0.0}s)");
        r = await always;
        Check(r.Lookups == 3, $"stops after three lookups (made {r.Lookups}, {r.Seconds:0.0}s)");
        Check(r.Error?.Message.Contains("blocking automated requests") == true, "honest bot check message: " + r.Error?.Message);
        r = await secret;
        Check(r.Lookups == 1 && r.Error?.Message.Contains("requires sign-in") == true, "private video isn't retried");
        r = await cancelled;
        Check(r.Error is OperationCanceledException && r.Lookups < 3, "cancelling stops the retries");
        if (failures > 0) throw new Exception(failures + " bot check tests failed");
    }
}
