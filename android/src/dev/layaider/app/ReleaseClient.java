package dev.layaider.app;

import android.app.PendingIntent;
import android.content.Context;
import android.content.Intent;
import android.content.pm.ApplicationInfo;
import android.content.pm.PackageInfo;
import android.content.pm.PackageInstaller;
import android.content.pm.PackageManager;
import android.content.pm.Signature;
import android.os.Build;
import java.io.ByteArrayOutputStream;
import java.io.File;
import java.io.FileInputStream;
import java.io.FileOutputStream;
import java.io.IOException;
import java.io.InputStream;
import java.io.OutputStream;
import java.net.URL;
import java.nio.charset.StandardCharsets;
import java.security.MessageDigest;
import java.util.Locale;
import javax.net.ssl.HttpsURLConnection;
import org.json.JSONArray;
import org.json.JSONObject;

/** No WebView bridge, URL parameter or user-supplied file is accepted by the updater. */
final class ReleaseClient {
    private final Context context;
    final String repo, version;
    private final File file;

    ReleaseClient(Context context) throws Exception {
        this.context = context.getApplicationContext();
        version = installed().versionName;
        UpdatePolicy.code(version);
        try (InputStream in = context.getAssets().open("repository.txt")) {
            repo = UpdatePolicy.repository(readText(in, 180).trim());
        }
        file = new File(context.getCacheDir(), "update-" + version + ".apk");
        File[] cached = context.getCacheDir().listFiles();
        if (cached != null) for (File item : cached)
            if (item.getName().matches("update-[0-9.]+\\.apk") && !item.equals(file)) item.delete();
    }

    private PackageInfo installed() throws Exception {
        return context.getPackageManager().getPackageInfo(context.getPackageName(), PackageManager.GET_SIGNING_CERTIFICATES);
    }
    static String readText(InputStream in, int max) throws IOException {
        ByteArrayOutputStream buffer = new ByteArrayOutputStream();
        byte[] data = new byte[4096];
        int n;
        while ((n = in.read(data)) != -1) {
            if (buffer.size() + n > max) throw new IOException("Response too large.");
            buffer.write(data, 0, n);
        }
        return new String(buffer.toByteArray(), StandardCharsets.UTF_8);
    }

    private static HttpsURLConnection open(String address, boolean metadata, long limit) throws IOException {
        URL url = new URL(address);
        for (int i = 0; i < 5; i++) {
            UpdatePolicy.trusted(url, metadata);
            HttpsURLConnection c = (HttpsURLConnection)url.openConnection();
            boolean keep = false;
            try {
                c.setRequestProperty("User-Agent", "Layaider-Android");
                c.setRequestProperty("Accept", metadata ? "application/vnd.github+json" : "application/octet-stream");
                c.setRequestProperty("Accept-Encoding", "identity");
                c.setUseCaches(false);
                c.setInstanceFollowRedirects(false);
                c.setConnectTimeout(10000);
                c.setReadTimeout(20000);
                int status = c.getResponseCode();
                if(metadata){
                    GitWire.Pacing rate=GitWire.Pacing.of("",false);
                    rate.observe(c,status);
                    if(status>=400)rate.allow(false);
                }
                if (status == 404 && metadata)
                    throw new IOException("No public stable release found. Check the repository and release visibility.");
                if (status == 403 || status == 429)
                    throw new IOException("GitHub limited this request. Try later.");
                if (!metadata && (status == 301 || status == 302 || status == 303 || status == 307 || status == 308)) {
                    String next = c.getHeaderField("Location");
                    if (next == null) throw new IOException("Invalid redirect.");
                    url = new URL(url, next);
                    continue;
                }
                if (status != 200) throw new IOException("GitHub returned HTTP " + status + ". Try again later.");
                if (c.getContentLengthLong() > limit) throw new IOException("Unexpected download size.");
                keep = true;
                return c;
            } finally { if (!keep) c.disconnect(); }
        }
        throw new IOException("Too many download redirects.");
    }

    UpdatePolicy.Asset check() throws Exception {
        synchronized(GitWire.Pacing.class){
            GitWire.Pacing.of("",false).allow(true);
            return latest();
        }
    }
    private UpdatePolicy.Asset latest() throws Exception {
        HttpsURLConnection connection = open("https://api.github.com/repos/" + repo + "/releases/latest",
                true, UpdatePolicy.MAX_METADATA);
        JSONObject data;
        try (InputStream in = connection.getInputStream()) {
            data = new JSONObject(readText(in, UpdatePolicy.MAX_METADATA));
        } finally { connection.disconnect(); }
        String candidate = UpdatePolicy.candidate(data.getString("tag_name"), data.getBoolean("draft"),
                data.getBoolean("prerelease"), version);
        if (candidate == null) return null;
        JSONArray assets = data.getJSONArray("assets");
        UpdatePolicy.Asset found = null;
        for (int i = 0; i < assets.length(); i++) {
            JSONObject asset = assets.getJSONObject(i);
            if (!UpdatePolicy.name(candidate).equals(asset.getString("name"))) continue;
            if (found != null) throw new IOException("Ambiguous Android release.");
            found = new UpdatePolicy.Asset(repo, candidate, asset.getString("browser_download_url"),
                    asset.getString("state"), asset.optString("digest"), asset.getLong("size"));
        }
        if (found == null) throw new IOException("The latest release has no matching Android APK.");
        return found;
    }

    private static String digest(MessageDigest hash) {
        StringBuilder hex = new StringBuilder();
        for (byte b : hash.digest()) hex.append(String.format(Locale.ROOT, "%02x", b & 255));
        return hex.toString();
    }

    volatile long received;
    private void copyChecked(InputStream in, OutputStream out, UpdatePolicy.Asset asset) throws Exception {
        MessageDigest hash = MessageDigest.getInstance("SHA-256");
        byte[] buffer = new byte[32768];
        long total = 0;
        int count;
        while ((count = in.read(buffer)) != -1) {
            total += count;
            if(out instanceof FileOutputStream)received=total;
            if (total > asset.size || Thread.currentThread().isInterrupted())
                throw new IOException("Interrupted or oversized update.");
            hash.update(buffer, 0, count);
            out.write(buffer, 0, count);
        }
        asset.checkBytes(total, digest(hash));
    }

    boolean cached(UpdatePolicy.Asset asset) {
        if (!file.isFile()) return false;
        try (InputStream in = new FileInputStream(file)) {
            verify(asset);
            copyChecked(in, new OutputStream() {
                @Override public void write(int ignored) {}
                @Override public void write(byte[] b, int offset, int length) {}
            }, asset);
            return true;
        } catch (Exception invalid) {
            file.delete();
            return false;
        }
    }

    void download(UpdatePolicy.Asset asset) throws Exception {
        received=0;
        if (cached(asset)) return;
        HttpsURLConnection c = open(asset.url, false, asset.size);
        boolean ok = false;
        try {
            try (InputStream in = c.getInputStream(); FileOutputStream out = new FileOutputStream(file)) {
                copyChecked(in, out, asset);
                out.getFD().sync();
            }
            verify(asset);
            ok = true;
        } finally {
            c.disconnect();
            if (!ok) file.delete();
        }
    }

    private void verify(UpdatePolicy.Asset asset) throws Exception {
        if (!file.isFile() || file.length() != asset.size) throw new IOException("Check and download the release again.");
        PackageInfo next = context.getPackageManager().getPackageArchiveInfo(file.getAbsolutePath(),
                PackageManager.GET_SIGNING_CERTIFICATES);
        PackageInfo current = installed();
        if (next == null || next.applicationInfo == null || next.signingInfo == null || current.signingInfo == null)
            throw new IOException("Android could not read the APK certificate.");
        Signature[] a = current.signingInfo.getApkContentsSigners(), b = next.signingInfo.getApkContentsSigners();
        boolean same = a != null && b != null && a.length == 1 && b.length == 1 && a[0].equals(b[0]);
        asset.verify(next.packageName, next.versionName, current.versionName, next.getLongVersionCode(),
                current.getLongVersionCode(), same, (next.applicationInfo.flags & ApplicationInfo.FLAG_DEBUGGABLE) != 0,
                next.applicationInfo.minSdkVersion, Build.VERSION.SDK_INT);
    }

    void install(UpdatePolicy.Asset asset) throws Exception {
        verify(asset);
        PackageInstaller installer = context.getPackageManager().getPackageInstaller();
        PackageInstaller.SessionParams params = new PackageInstaller.SessionParams(PackageInstaller.SessionParams.MODE_FULL_INSTALL);
        params.setAppPackageName(UpdatePolicy.PACKAGE);
        params.setSize(asset.size);
        if (Build.VERSION.SDK_INT >= 31)
            params.setRequireUserAction(PackageInstaller.SessionParams.USER_ACTION_REQUIRED);
        int id = installer.createSession(params);
        boolean sent = false;
        try (PackageInstaller.Session session = installer.openSession(id)) {
            try (InputStream in = new FileInputStream(file); OutputStream out = session.openWrite("base.apk",0,asset.size)) {
                copyChecked(in, out, asset);
                session.fsync(out);
            }
            // The installer must add status extras. Only this explicit private receiver can receive them.
            Intent target = new Intent(context, InstallResult.class).setAction("dev.layaider.app.INSTALL");
            int flags = PendingIntent.FLAG_UPDATE_CURRENT;
            if (Build.VERSION.SDK_INT >= 31) flags |= PendingIntent.FLAG_MUTABLE;
            PendingIntent result = PendingIntent.getBroadcast(context, id, target, flags);
            session.commit(result.getIntentSender());
            sent = true;
        } finally {
            if (!sent) installer.abandonSession(id);
            file.delete();
        }
    }
}
