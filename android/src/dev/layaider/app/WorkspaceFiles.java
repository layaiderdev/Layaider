package dev.layaider.app;

import java.io.*;
import java.nio.ByteBuffer;
import java.nio.charset.StandardCharsets;
import java.text.Normalizer;
import java.util.*;
import java.util.zip.*;

/** Limits and portable paths shared by the Android folder, ZIP and GitHub readers. */
final class WorkspaceFiles {
    static final int FILE = 8*1024*1024, TOTAL = 24*1024*1024, COUNT = 2000;
    private WorkspaceFiles() {}

    static void validate(String path) throws IOException {
        if (path == null || path.isEmpty() || path.length() > 1024 || path.indexOf('\\') >= 0)
            throw new IOException("Invalid file path.");
        String[] parts = path.split("/", -1);
        if (parts.length > 32) throw new IOException("A path is more than 32 folders deep.");
        for (String s : parts) {
            if (s.isEmpty() || s.endsWith(".") || !s.equals(s.trim()) || ".git".equalsIgnoreCase(s)
                    || s.getBytes(StandardCharsets.UTF_8).length > 255 || s.matches(".*[\\p{Cntrl}:*?\"<>|].*")
                    || s.indexOf('\n') >= 0 || s.indexOf('\r') >= 0)
                throw new IOException("Unsupported path in this project: " + path);
        }
    }

    static void validateAll(Map<String,byte[]> files) throws IOException {
        if (files.size() > COUNT) throw new IOException("Limit of 2,000 files per project.");
        long bytes = 0;
        Map<String,String> seen = new HashMap<>();
        for (Map.Entry<String,byte[]> e : files.entrySet()) {
            String name = e.getKey();
            validate(name);
            int size = e.getValue().length;
            if (size > FILE || (bytes += size) > TOTAL) throw new IOException("Maximum 8 MiB per file and 24 MiB per project.");
            // Also catch a file colliding with a parent directory on a Windows/FAT volume.
            for (int i = 0; i < name.length(); ) {
                int end = name.indexOf('/', i);
                String prefix = end < 0 ? name : name.substring(0, end + 1);
                String key = Normalizer.normalize(end < 0 ? name : prefix.substring(0, end),
                        Normalizer.Form.NFC).toLowerCase(Locale.ROOT);
                String earlier = seen.put(key, prefix);
                if (earlier != null && !earlier.equals(prefix))
                    throw new IOException("Conflicting names: " + earlier + " and " + prefix);
                if (end < 0) break;
                i = end + 1;
            }
        }
    }

    static boolean privatePath(String path) {
        String lower = path.toLowerCase(Locale.ROOT);
        for (String s : lower.split("/")) {
            if (s.equals(".git") || s.equals(".ssh") || s.equals(".aws") || s.equals(".gnupg")
                    || s.equals(".gradle") || s.equals(".venv") || s.equals("__pycache__")
                    || s.equals("node_modules") || s.equals(".layaider") || s.startsWith(".aider")
                    || s.equals(".env") || s.startsWith(".env.") || s.endsWith(".env")
                    || s.equals(".netrc") || s.equals(".npmrc") || s.equals(".git-credentials")
                    || s.startsWith("id_rsa") || s.startsWith("id_ed25519") || s.startsWith("id_ecdsa")
                    || s.equals("local.properties") || s.equals("keystore.properties") || s.equals("signing.properties")
                    || s.equals("keys.list") || s.equals("credentials") || s.equals("credentials.json")
                    || s.startsWith("layaider_keystore_") || s.matches(".*\\.(pem|key|p12|pfx|jks|keystore)(\\..*)?"))
                return true;
        }
        return lower.equals("config.json") || lower.equals("dev") || lower.endsWith(".apk");
    }

    static String projectName(String value) throws IOException {
        String name = value.trim();
        validate(name);
        if (name.contains("/") || name.startsWith(".") || name.length() > 100)
            throw new IOException("Use a single project name of up to 100 characters.");
        return name;
    }

    static String text(byte[] data) throws IOException {
        if (data.length > 256*1024) throw new IOException("The editor accepts UTF-8 text up to 256 KiB.");
        for (byte b : data) if (b == 0) throw new IOException("Use a file manager to open binary files.");
        try { return StandardCharsets.UTF_8.newDecoder().decode(ByteBuffer.wrap(data)).toString(); }
        catch (java.nio.charset.CharacterCodingException binary) {
            throw new IOException("This file is not UTF-8 text.");
        }
    }

    static Map<String,byte[]> unzip(InputStream input) throws IOException {
        if (input == null) throw new IOException("Cannot open the selected ZIP.");
        Map<String,byte[]> files = new TreeMap<>();
        int count = 0, total = 0;
        try (ZipInputStream zip = new ZipInputStream(new BufferedInputStream(input))) {
            byte[] buf = new byte[16384];
            for (ZipEntry entry; (entry = zip.getNextEntry()) != null; ) {
                if (++count > 5000) throw new IOException("Too many ZIP entries.");
                String path = entry.getName();
                if (entry.isDirectory()) path = path.substring(0, path.length()-1);
                boolean skip = Arrays.asList(path.toLowerCase(Locale.ROOT).split("/")).contains(".git")
                        || path.startsWith("__MACOSX/") || path.endsWith(".DS_Store");
                if (!skip) validate(path);
                ByteArrayOutputStream out = new ByteArrayOutputStream();
                int size = 0;
                for (int n; (n = zip.read(buf)) != -1; ) {
                    if ((total += n) > TOTAL || (size += n) > FILE)
                        throw new IOException("ZIP exceeds 24 MiB expanded or has a file over 8 MiB.");
                    if (!skip) out.write(buf,0,n);
                }
                if (!skip && !entry.isDirectory()) {
                    if (files.size() >= COUNT || files.put(path, out.toByteArray()) != null)
                        throw new IOException("ZIP contains duplicate names or over 2,000 files.");
                }
            }
        }
        if (files.isEmpty()) throw new IOException("No source files found in that ZIP.");
        validateAll(files);
        return files;
    }

    static String wrapper(Map<String,byte[]> files) {
        String first = files.keySet().iterator().next();
        int slash = first.indexOf('/');
        if (slash < 1) return "";
        String prefix = first.substring(0, slash+1);
        for (String name : files.keySet()) if (!name.startsWith(prefix)) return "";
        return prefix;
    }

    static Map<String,byte[]> strip(Map<String,byte[]> files, String prefix) throws IOException {
        if (prefix.isEmpty()) return files;
        if (!prefix.equals(wrapper(files))) throw new IOException("Unexpected ZIP wrapper.");
        Map<String,byte[]> result = new TreeMap<>();
        for (String name : files.keySet()) result.put(name.substring(prefix.length()), files.get(name));
        validateAll(result);
        return result;
    }

    static void export(String name, Map<String,byte[]> files, OutputStream target) throws IOException {
        if (target == null) throw new IOException("Cannot write to this location.");
        try (ZipOutputStream out = new ZipOutputStream(new BufferedOutputStream(target))) {
            validateAll(files);
            String prefix = projectName(name) + "/";
            for (String path : new TreeSet<>(files.keySet())) {
                out.putNextEntry(new ZipEntry(prefix + path));
                out.write(files.get(path));
                out.closeEntry();
            }
        }
    }

    static boolean equal(Map<String,byte[]> a, Map<String,byte[]> b) {
        if (!a.keySet().equals(b.keySet())) return false;
        for (String path : a.keySet()) if (!Arrays.equals(a.get(path), b.get(path))) return false;
        return true;
    }

    static Map<String,byte[]> overlay(Map<String,byte[]> current, Map<String,byte[]> incoming) {
        Map<String,byte[]> diff = new TreeMap<>();
        for (String key : incoming.keySet())
            if (!Arrays.equals(current.get(key), incoming.get(key))) diff.put(key, incoming.get(key));
        return diff;
    }
}
