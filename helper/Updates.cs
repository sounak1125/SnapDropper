using System.IO.Compression;
using System.Security.Cryptography;
using System.Text.Json;
using System.Text.RegularExpressions;

record ReleaseInfo(Version Version, string Notes, string Digest, long Size)
{
    public string FileName => $"SnapDropper-{Version}-Windows-x64.zip";
}

static class Updates
{
    const string Repo = "sounak1125/SnapDropper";
    const string Api = $"https://api.github.com/repos/{Repo}/releases/latest";
    const long MaxSize = 128 * 1024 * 1024;
    static readonly HttpClient Client = new(new HttpClientHandler { UseCookies = false }) {
        DefaultRequestHeaders = { { "User-Agent", "SnapDropper-Windows" } },
        Timeout = TimeSpan.FromMinutes(3), MaxResponseContentBufferSize = MaxSize
    };

    static Version Stable(string? value)
    {
        if (value == null || !Regex.IsMatch(value, @"\A[0-9]{1,5}\.[0-9]{1,5}\.[0-9]{1,5}\z")
            || !Version.TryParse(value, out var v) || v.ToString() != value || v.Major > 65535 || v.Minor > 65535 || v.Build > 65535)
            throw new UserError("The release version is invalid.");
        return v;
    }

    internal static ReleaseInfo Parse(JsonElement root)
    {
        var tag = root.GetProperty("tag_name").GetString();
        if (root.GetProperty("draft").GetBoolean() || root.GetProperty("prerelease").GetBoolean() || tag?.StartsWith('v') != true)
            throw new UserError("This release is not a stable update.");
        var version = Stable(tag[1..]);
        var name = $"SnapDropper-{version}-Windows-x64.zip";
        var assets = root.GetProperty("assets").EnumerateArray().Where(x => x.GetProperty("state").GetString() == "uploaded").ToArray();
        var file = assets.SingleOrDefault(x => x.GetProperty("name").GetString() == name);
        if (file.ValueKind != JsonValueKind.Object || !assets.Any(x => x.GetProperty("name").GetString() == name + ".sig"))
            throw new UserError("The update package is incomplete. Try again later.");
        var size = file.GetProperty("size").GetInt64();
        var digest = file.GetProperty("digest").GetString() ?? "";
        if (size is <=0 or >MaxSize || !Regex.IsMatch(digest, @"\Asha256:[a-f0-9]{64}\z"))
            throw new UserError("This release has no valid checksum.");
        var notes = root.TryGetProperty("body", out var body) ? body.GetString() ?? "" : "";
        return new(version, notes[..Math.Min(notes.Length, 2000)], digest[7..], size);
    }

    internal static void Verify(ReleaseInfo info, Stream zip, byte[] signature)
    {
        using var key = RSA.Create();
        using var pem = new StreamReader(typeof(Updates).Assembly.GetManifestResourceStream("release-public.pem")!);
        key.ImportFromPem(pem.ReadToEnd());
        var hash = SHA256.HashData(zip);
        zip.Position = 0;
        if (zip.Length != info.Size || Convert.ToHexStringLower(hash) != info.Digest ||
            !key.VerifyHash(hash, signature, HashAlgorithmName.SHA256, RSASignaturePadding.Pss))
            throw new UserError("Update verification failed. No changes were made.");
    }

    static JsonElement Manifest(string home) =>
        JsonSerializer.Deserialize<JsonElement>(File.ReadAllText(Path.Combine(home,"extension","manifest.json")));

    internal static void Apply(string home, ZipArchive package, Version version)
    {
        var current = Manifest(home);
        if (version <= Stable(current.GetProperty("version").GetString()))
            throw new UserError("This version is already installed. Reload SnapDropper.");
        // Keep the swap on the same volume, including when TEMP is redirected.
        var stage = Directory.CreateDirectory(Path.Combine(home, ".upgrade-" + Guid.NewGuid().ToString("N"))).FullName;
        var backup = Path.Combine(stage, "backup");
        bool keepBackup = false;
        try {
            Directory.CreateDirectory(Path.Combine(stage,"extension"));
            Directory.CreateDirectory(Path.Combine(backup,"extension"));
            var files = new HashSet<string>(StringComparer.OrdinalIgnoreCase);
            long total = 0;
            foreach (var entry in package.Entries) {
                var name = entry.FullName.Replace('\\','/');
                if (!name.StartsWith("files/",StringComparison.Ordinal)) continue;
                name = name[6..];
                if (name is not ("SnapDropper.exe" or "DOTNET-LICENSE.txt" or "DOTNET-NOTICES.txt") &&
                    !Regex.IsMatch(name, @"\Aextension/[A-Za-z0-9_-]+\.(js|json|css|html|png)\z")) continue;
                if (!files.Add(name) || (total += entry.Length) > MaxSize)
                    throw new UserError("Invalid update contents.");
                entry.ExtractToFile(Path.Combine(stage,name));
            }
            string[] required = ["SnapDropper.exe","extension/manifest.json","extension/worker.js","extension/popup.html","extension/popup.js"];
            var next = Manifest(stage);
            if (!required.All(files.Contains) || next.GetProperty("version").GetString() != version.ToString() ||
                next.GetProperty("key").GetString() != current.GetProperty("key").GetString())
                throw new UserError("The package does not match this extension.");
            var changed = new Stack<string>();
            try {
                // An executing Windows EXE can be renamed, but not overwritten.
                foreach (var name in files.OrderBy(n => n == "extension/manifest.json")) {
                    var dest = Path.Combine(home,name);
                    if (File.Exists(dest)) File.Move(dest,Path.Combine(backup,name));
                    changed.Push(name);
                    File.Move(Path.Combine(stage,name),dest);
                }
            } catch {
                keepBackup = true;
                foreach (var name in changed) {
                    var old = Path.Combine(backup,name);
                    var dest = Path.Combine(home,name);
                    if (File.Exists(old)) File.Move(old,dest,true);
                    else File.Delete(dest);
                }
                keepBackup = false;
                throw;
            }
        } finally {
            // A running helper's old image stays locked until this process exits.
            if (!keepBackup) {
                var old = Path.Combine(backup,"SnapDropper.exe");
                try {
                    if (File.Exists(old)) File.Move(old,Path.Combine(home,"SnapDropper.previous"),true);
                    Directory.Delete(stage,true);
                } catch (Exception e) when (e is IOException or UnauthorizedAccessException) { }
            }
        }
    }

    internal static async Task ReadPackage(Stream source, MemoryStream target, long size, Action<object>? send, CancellationToken token)
    {
        byte[] buffer = new byte[65536];
        int last = -1;
        int count;
        while ((count = await source.ReadAsync(buffer, token)) > 0) {
            if (target.Length + count > size) throw new UserError("Unexpected update size. No changes were made.");
            target.Write(buffer, 0, count);
            int percent = (int)(100 * target.Length / size);
            if (percent != last) {
                send?.Invoke(new { type = "updateProgress", stage = "download", percent });
                last = percent;
            }
        }
        if (target.Length != size) throw new UserError("Incomplete download. Retry the update.");
        target.Position = 0;
    }

    public static async Task<object> Handle(string type, string? requested, CancellationToken token, Action<object>? send)
    {
        var home = Path.TrimEndingDirectorySeparator(AppContext.BaseDirectory);
        var installed = Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData),"SnapDropper");
        bool managed = home.Equals(installed,StringComparison.OrdinalIgnoreCase) &&
            File.Exists(Path.Combine(home,"extension","manifest.json")) && File.Exists(Path.Combine(home,".snapdropper"));
        using var deadline = CancellationTokenSource.CreateLinkedTokenSource(token);
        deadline.CancelAfter(TimeSpan.FromSeconds(18));
        using var metadata = JsonDocument.Parse(await Client.GetByteArrayAsync(Api,deadline.Token));
        var release = Parse(metadata.RootElement);
        string version = release.Version.ToString();
        if (type == "checkUpdate") return new {type="release", version, notes=release.Notes, managed};
        if (!managed || version != requested)
            throw new UserError("Check for updates again or install the latest Windows ZIP.");
        string asset = $"https://github.com/{Repo}/releases/download/v{version}/{release.FileName}";
        var signature = await Client.GetByteArrayAsync(asset + ".sig",token);
        using var data = new MemoryStream((int)release.Size);
        using (var timeout = CancellationTokenSource.CreateLinkedTokenSource(token)) {
            timeout.CancelAfter(TimeSpan.FromMinutes(3));
            using var response = await Client.GetAsync(asset,HttpCompletionOption.ResponseHeadersRead,timeout.Token);
            response.EnsureSuccessStatusCode();
            using var source = await response.Content.ReadAsStreamAsync(timeout.Token);
            await ReadPackage(source,data,release.Size,send,timeout.Token);
        }
        send?.Invoke(new {type="updateProgress",stage="verify",percent=100});
        Verify(release,data,signature);
        using var archive = new ZipArchive(data,ZipArchiveMode.Read);
        using var updateLock = new FileStream(Path.Combine(home,".update-lock"), FileMode.OpenOrCreate,FileAccess.ReadWrite,
            FileShare.None,1,FileOptions.DeleteOnClose);
        token.ThrowIfCancellationRequested();
        send?.Invoke(new {type="updateProgress",stage="install",percent=100});
        Apply(home,archive,release.Version);
        return new {type="installed",version};
    }
}
