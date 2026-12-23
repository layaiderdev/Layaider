package dev.layaider.app;

import java.io.IOException;
import java.net.URL;
import java.time.DateTimeException;
import java.time.LocalDate;
import java.util.Locale;

/** Release rules used before any download and again at the installer boundary. */
final class UpdatePolicy {
    static final String PACKAGE = "dev.layaider.app";
    static final int MAX_APK = 64 * 1024 * 1024;
    static final int MAX_METADATA = 512 * 1024;

    static String repository(String value) throws IOException {
        if (value == null || !value.matches("[A-Za-z0-9][A-Za-z0-9-]{0,38}/[A-Za-z0-9_][A-Za-z0-9_.-]{0,99}"))
            throw new IOException("This build has no valid release repository.");
        return value;
    }

    static int code(String version) throws IOException {
        if (version == null || !version.matches("20[0-9]{2}\\.[0-9]{2}\\.[0-9]{2}\\.[1-9][0-9]{0,2}"))
            throw new IOException("Expected a stable release version in YYYY.MM.DD.N format.");
        String[] parts = version.split("\\.");
        int year = Integer.parseInt(parts[0]), month = Integer.parseInt(parts[1]), day = Integer.parseInt(parts[2]);
        try { LocalDate.of(year, month, day); }
        catch (DateTimeException badDate) { throw new IOException("The release date is invalid."); }
        return ((year - 2000) * 10000 + month * 100 + day) * 1000 + Integer.parseInt(parts[3]);
    }

    static String name(String version) { return "Layaider-Release-v" + version + ".apk"; }
    static String download(String repo, String version) {
        return "https://github.com/" + repo + "/releases/download/v" + version + "/" + name(version);
    }

    static void trusted(URL url, boolean metadata) throws IOException {
        String host = url.getHost().toLowerCase(Locale.ROOT);
        boolean allowed = metadata ? "api.github.com".equals(host) :
            "github.com".equals(host) || "release-assets.githubusercontent.com".equals(host)
            || "objects.githubusercontent.com".equals(host)
            || "github-production-release-asset-2e65be.s3.amazonaws.com".equals(host);
        if (!allowed || !"https".equals(url.getProtocol()) || url.getUserInfo() != null ||
                (url.getPort() != -1 && url.getPort() != 443) || url.getRef() != null)
            throw new IOException("Unexpected location for a GitHub update.");
    }

    static String candidate(String tag, boolean draft, boolean prerelease, String installed) throws IOException {
        if (draft || prerelease || tag == null || !tag.startsWith("v"))
            throw new IOException("Only stable releases are supported.");
        String version = tag.substring(1);
        return code(version) > code(installed) ? version : null;
    }

    static final class Asset {
        final String version, digest, url;
        final long size;
        Asset(String repo, String version, String url, String state, String digest, long size) throws IOException {
            code(version);
            if (!download(repository(repo), version).equals(url) || !"uploaded".equals(state)
                    || size <= 0 || size > MAX_APK || digest == null || !digest.matches("sha256:[a-fA-F0-9]{64}"))
                throw new IOException("GitHub has no verified Android download for this release.");
            this.version = version;
            this.digest = digest.substring(7).toLowerCase(Locale.ROOT);
            this.size = size;
            this.url = url;
        }
        void checkBytes(long actual, String sha256) throws IOException {
            if (size != actual || !digest.equals(sha256))
                throw new IOException("Download length or SHA-256 mismatch. Discarding this file.");
        }
        void verify(String pkg, String actual, String installed, long nextCode, long currentCode,
                    boolean sameSigner, boolean debug, int minSdk, int deviceSdk) throws IOException {
            if (!PACKAGE.equals(pkg) || debug || !version.equals(actual) || code(actual) != nextCode ||
                    nextCode <= currentCode || code(installed) >= nextCode)
                throw new IOException("This is not a newer compatible Layaider APK.");
            if (minSdk > deviceSdk) throw new IOException("This release requires a newer Android version.");
            if (!sameSigner) throw new IOException("The signing certificate changed. Keep this installation.");
        }
    }
    private UpdatePolicy() {}
}
