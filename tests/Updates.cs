using System.Diagnostics;
using System.IO.Compression;
using System.Security.Cryptography;
using System.Text.Json;

static class UpdateTests
{
    static void Assert(bool value, string text)
    {
        if (!value) throw new Exception("Update test failed: " + text);
        Console.WriteLine("PASS: " + text);
    }

    public static void Run(string path)
    {
        var tag = Path.GetFileName(path).Split('-')[1];
        var name = Path.GetFileName(path);
        var signature = File.ReadAllBytes(path + ".sig");
        using var stream = File.OpenRead(path);
        var digest = "sha256:" + Convert.ToHexStringLower(SHA256.HashData(stream));
        stream.Position = 0;
        var metadata = JsonSerializer.SerializeToElement(new {
            tag_name="v"+tag, draft=false, prerelease=false, body="Update test", assets=new[] {
                new {name, size=stream.Length,digest,state="uploaded"},
                new {name=name+".sig", size=signature.LongLength,digest,state="uploaded"}
            }
        });
        var release = Updates.Parse(metadata);
        Updates.Verify(release,stream,signature);
        Assert(release.Version.ToString()==tag,"signed ZIP matches GitHub release metadata");
        try {
            Updates.Verify(release,stream,new byte[signature.Length]);
            throw new Exception("Invalid signature accepted");
        } catch (UserError) { Assert(true,"rejected invalid release signature"); }
        try {
            using var corrupt = new MemoryStream([0,1,2]);
            Updates.Verify(release,corrupt,signature);
            throw new Exception("Bad file accepted");
        } catch (UserError) { Assert(true,"rejected damaged archive"); }
        using var zip = new ZipArchive(stream,ZipArchiveMode.Read);
        var home = Directory.CreateTempSubdirectory("SnapDropper-Upgrade-").FullName;
        var manifest = Path.Combine(home,"extension","manifest.json");
        var binary = Path.Combine(home,"SnapDropper.exe");
        var prefs = Path.Combine(home,"download-folder.txt");
        var worker = Path.Combine(home,"extension","worker.js");
        var app = new Process { StartInfo = new ProcessStartInfo(binary) {
            UseShellExecute=false, CreateNoWindow=true, RedirectStandardInput=true, RedirectStandardOutput=true,
            ArgumentList={"chrome-extension://hcabdiipdgbmoghdcagmgdkbfpjmndkp/"}
        }};
        bool running = false;
        try {
            Directory.CreateDirectory(Path.GetDirectoryName(manifest)!);
            var entry = zip.GetEntry("files/extension/manifest.json")!;
            using var input = entry.Open();
            var doc = JsonSerializer.Deserialize<JsonElement>(input);
            File.WriteAllText(manifest, JsonSerializer.Serialize(new {version="1.0.0",key=doc.GetProperty("key").GetString()}));
            File.WriteAllText(worker,"old worker");
            File.WriteAllText(prefs,home);
            zip.GetEntry("files/SnapDropper.exe")!.ExtractToFile(binary);
            using (var locked = File.Open(manifest, FileMode.Open,FileAccess.Read,FileShare.Read)) {
                try { Updates.Apply(home,zip,release.Version); throw new Exception("Expected lock failure"); }
                catch (IOException) { Assert(File.Exists(binary) && File.ReadAllText(worker)=="old worker","locked manifest rolls back changed files"); }
            }
            running = app.Start();
            var reader = new BinaryReader(app.StandardOutput.BaseStream);
            void Status() {
                var body = JsonSerializer.SerializeToUtf8Bytes(new {type="status"});
                app.StandardInput.BaseStream.Write(BitConverter.GetBytes(body.Length));
                app.StandardInput.BaseStream.Write(body);
                app.StandardInput.BaseStream.Flush();
                Assert(JsonSerializer.Deserialize<JsonElement>(reader.ReadBytes(reader.ReadInt32())).GetProperty("type").GetString()=="idle","native host alive during update");
            }
            Status();
            Updates.Apply(home,zip,release.Version);
            Status();
            Assert(File.Exists(binary) && File.Exists(Path.Combine(home,"SnapDropper.previous")) &&
                File.ReadAllText(manifest).Contains(tag) && File.ReadAllText(worker)!="old worker" && File.ReadAllText(prefs)==home,
                "running Windows helper replaced and preferences preserved");
            try { Updates.Apply(home,zip,release.Version); throw new Exception("Replay accepted"); }
            catch (UserError) { Assert(true,"no replay or downgrade"); }
        } finally {
            if (running && !app.HasExited) {
                app.StandardInput.Close();
                if (!app.WaitForExit(5000)) app.Kill();
            }
            app.Dispose();
            Directory.Delete(home,true);
        }
    }
}
