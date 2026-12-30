package dev.layaider.app;

import java.io.ByteArrayOutputStream;
import java.io.IOException;
import java.io.InputStream;
import java.io.OutputStream;
import java.net.URL;
import java.net.URLEncoder;
import java.nio.charset.StandardCharsets;
import java.security.MessageDigest;
import java.util.Arrays;
import java.util.Base64;
import java.util.Collections;
import java.util.HashSet;
import java.util.LinkedHashMap;
import java.util.Locale;
import java.util.Map;
import java.util.Set;
import java.util.TreeMap;
import java.util.zip.ZipEntry;
import java.util.zip.ZipInputStream;
import javax.net.ssl.HttpsURLConnection;
import org.json.JSONArray;
import org.json.JSONException;
import org.json.JSONObject;

/** GitHub.com snapshot transport. All operations run off the UI thread. */
final class Hub {
    private static final int MIB = 1024 * 1024, FILE = 8 * MIB, TOTAL = 24 * MIB, COUNT = 2000;
    private static final int MAX_FALLBACK = 16;
    private static final String API = "https://api.github.com";
    private static final String JSON = "application/vnd.github+json";
    private final String repo, branch, token, endpoint;

    static final class Snapshot {
        final String repo, branch, head, user;
        final Map<String, String> blobs;
        private final String tree;
        final String repoId;
        private final Map<String, String> modes;
        private final Map<String, Integer> sizes;

        int sizeOf(String path){return sizes.containsKey(path)?sizes.get(path):-1;}
        long totalBytes(){long total=0;for(int n:sizes.values())total+=n;return total;}
        private Snapshot(String repo, String repoId, String branch, String head,
                         String user, String tree, Files files) {
            this.repo = repo;
            this.repoId = repoId;
            this.branch = branch;
            this.head = head;
            this.user = user;
            this.tree = tree;
            blobs = Collections.unmodifiableMap(files.blobs);
            modes = Collections.unmodifiableMap(files.modes);
            sizes = Collections.unmodifiableMap(files.sizes);
        }
    }

    private static final class Files {
        final Map<String, String> blobs = new LinkedHashMap<>(), modes = new LinkedHashMap<>();
        final Map<String, Integer> sizes = new LinkedHashMap<>();
    }

    private static final class Problem extends IOException {
        final int status;
        Problem(String message) { this(0, message); }
        Problem(int status, String message) { super(message); this.status = status; }
    }

    Hub(String repository, String branch, String token) throws Exception {
        String name = repository == null ? "" : repository.trim();
        name = name.replaceFirst("(?i)^https://github[.]com/", "").replaceFirst("/$", "")
                   .replaceFirst("(?i)[.]git$", "");
        if (!name.matches("[a-zA-Z0-9][a-zA-Z0-9-]{0,38}/[a-zA-Z0-9_.-]{1,100}")
                || name.endsWith("/.") || name.endsWith("/.."))
            throw new Problem("Enter owner/repository or an HTTPS GitHub.com repository URL.");
        this.repo = name;
        this.endpoint = "/repos/" + name;
        this.branch = branch == null ? "" : branch.trim();
        if (!this.branch.isEmpty()) checkBranch(this.branch);
        this.token = token == null ? "" : token.trim();
        if (!this.token.matches("[A-Za-z0-9_]{0,1024}"))
            throw new Problem("Enter the GitHub token alone without a prefix or spaces.");
    }

    private static void checkBranch(String branch) throws Problem {
        if (branch.isEmpty() || branch.length() > 240 || branch.startsWith("-")
                || branch.endsWith(".") || branch.contains("..") || branch.contains("@{")
                || branch.equals("@") || branch.equals("HEAD"))
            throw new Problem("Choose a valid Git branch, for example main.");
        for (String part : branch.split("/", -1)) {
            if (part.isEmpty() || part.startsWith(".") || part.endsWith(".lock"))
                throw new Problem("Invalid Git branch component.");
            for (int i = 0; i < part.length(); i++) {
                char ch = part.charAt(i);
                if (ch <= 32 || ch == 127 || "~^:?*[\\".indexOf(ch) >= 0)
                    throw new Problem("Invalid character in Git branch.");
            }
        }
    }

    private static String encode(String path) throws IOException {
        return URLEncoder.encode(path, "UTF-8").replace("+", "%20").replace("%2F", "/");
    }

    static String blob(byte[] data) throws Exception {
        // Git's object name includes its type and byte count, followed by a NUL.
        MessageDigest digest = MessageDigest.getInstance("SHA-1");
        digest.update(("blob " + data.length + "\0").getBytes(StandardCharsets.US_ASCII));
        StringBuilder hex = new StringBuilder(40);
        for (byte b : digest.digest(data)) {
            hex.append(Character.forDigit((b >> 4) & 15, 16));
            hex.append(Character.forDigit(b & 15, 16));
        }
        return hex.toString();
    }

    private static String sha(JSONObject object) throws Exception {
        String s = object.getString("sha");
        if (!s.matches("[0-9a-f]{40}")) throw new Problem("Unsupported Git object ID.");
        return s;
    }

    private static Problem http(int status, boolean limited) {
        String advice;
        if (status == 401) advice = "Check the account token and its expiry.";
        else if (status == 429 || limited) advice = "GitHub rate limit reached. Wait before checking again.";
        else if (status == 403) advice = "Check token permissions, organisation access and branch rules.";
        else if (status == 404) advice = "Check the repository, branch and account access.";
        else if (status == 409 || status == 422)
            advice = "Review the branch again. Check for changes, branch rules or missing workflow permissions.";
        else if (status >= 300 && status < 400) advice = "Check the repository name. Redirects are blocked.";
        else advice = "Check the repository on GitHub and try again later.";
        return new Problem(status, "GitHub HTTP " + status + ". " + advice);
    }

    private static byte[] read(InputStream input, int limit) throws IOException {
        ByteArrayOutputStream bytes = new ByteArrayOutputStream();
        byte[] buffer = new byte[16384];
        int n;
        while ((n = input.read(buffer)) != -1) {
            if (Thread.currentThread().isInterrupted()) throw new Problem("GitHub transfer cancelled.");
            if (n > limit - bytes.size()) throw new Problem("GitHub response exceeds the mobile size limit.");
            bytes.write(buffer, 0, n);
        }
        return bytes.toByteArray();
    }

    // Only the fixed API origin gets credentials. Follow the archive redirect manually.
    // Never include signed archive URLs, request headers or raw server bodies in errors.
    GitWire.Pacing budget(boolean git)throws IOException{return GitWire.Pacing.of(token,git);}
    private byte[] request(String method, String path, JSONObject body, String accept, int limit) throws Exception {
        synchronized(GitWire.Pacing.class){
            budget(false).allow(false);
            return send(method,path,body,accept,limit);
        }
    }
    private byte[] send(String method, String path, JSONObject body, String accept, int limit) throws Exception {
        boolean zip = path.startsWith(endpoint + "/zipball/");
        try {
            URL url = new URL(API + path);
            for (int i = 0; i < 2; i++) {
                if (Thread.currentThread().isInterrupted()) throw new Problem("GitHub transfer cancelled.");
                String host = i == 0 ? "api.github.com" : "codeload.github.com";
                if (!"https".equals(url.getProtocol()) || !host.equals(url.getHost())
                        || url.getUserInfo() != null || url.getPort() != -1 || url.getRef() != null)
                    throw new Problem("Unexpected GitHub download destination.");
                HttpsURLConnection connection = (HttpsURLConnection) url.openConnection();
                try {
                    connection.setInstanceFollowRedirects(false);
                    connection.setUseCaches(false);
                    connection.setConnectTimeout(15000);
                    connection.setReadTimeout(40000);
                    connection.setRequestMethod(method);
                    connection.setRequestProperty("User-Agent", "Layaider-Android");
                    connection.setRequestProperty("Accept-Encoding", "identity");
                    if (i == 0) {
                        connection.setRequestProperty("Accept", accept);
                        connection.setRequestProperty("X-GitHub-Api-Version", "2026-03-10");
                        if (!token.isEmpty()) connection.setRequestProperty("Authorization", "Bearer " + token);
                    }
                    if (body != null) {
                        byte[] bytes = body.toString().getBytes(StandardCharsets.UTF_8);
                        connection.setDoOutput(true);
                        connection.setRequestProperty("Content-Type", "application/json; charset=utf-8");
                        connection.setFixedLengthStreamingMode(bytes.length);
                        try (OutputStream out = connection.getOutputStream()) { out.write(bytes); }
                    }
                    int status = connection.getResponseCode();
                    if(i==0){
                        budget(false).observe(connection,status);
                        if(status>=400)try{budget(false).allow(false);}catch(IOException paused){throw new Problem(status,paused.getMessage());}
                    }
                    if (i == 0 && zip && status == 302 && connection.getHeaderField("Location") != null) {
                        url = new URL(connection.getHeaderField("Location"));
                        continue;
                    }
                    if (status != 200 && status != 201)
                        throw http(status, "0".equals(connection.getHeaderField("X-RateLimit-Remaining"))
                                || connection.getHeaderField("Retry-After") != null);
                    if (connection.getContentLengthLong() > limit)
                        throw new Problem("GitHub response exceeds the mobile size limit.");
                    try (InputStream stream = connection.getInputStream()) { return read(stream, limit); }
                } finally { connection.disconnect(); }
            }
        } catch (Problem safe) {
            throw safe;
        } catch (IOException network) {
            throw new Problem("GitHub connection interrupted. Check the connection and review the remote again.");
        }
        throw new Problem("Unexpected GitHub archive redirect.");
    }

    private JSONObject json(String method, String path, JSONObject body) throws Exception {
        byte[] response = request(method, path, body, JSON, 6 * MIB);
        try { return new JSONObject(new String(response, StandardCharsets.UTF_8)); }
        catch (JSONException e) { throw new Problem("Invalid GitHub response. Review the repository again."); }
    }

    private JSONObject get(String path) throws Exception { return json("GET", path, null); }
    private JSONObject post(String path, JSONObject body) throws Exception { return json("POST", path, body); }

    JSONObject verifiedUser() throws Exception {
        JSONObject u=get("/user");
        return new JSONObject().put("login",u.getString("login")).put("githubId",u.getString("id")).put("name",u.isNull("name")?"":u.optString("name",""));
    }
    String login() throws Exception {
        if (token.isEmpty()) return "";
        String user = get("/user").getString("login");
        if (user.isEmpty()) throw new Problem("Could not verify the GitHub account.");
        return user;
    }

    void createPrivate() throws Exception {
        if (!repo.substring(0, repo.indexOf('/')).equalsIgnoreCase(login()))
            throw new Problem("Use a token for the owner of this personal repository.");
        JSONObject info = post("/user/repos", new JSONObject().put("name", repo.substring(repo.indexOf('/') + 1))
                .put("private", true).put("auto_init", false));
        if (!repo.equalsIgnoreCase(info.getString("full_name")) || !info.getBoolean("private"))
            throw new Problem("Could not verify the new private repository. Check GitHub before trying again.");
    }

    private String head(String target) throws Exception {
        JSONObject ref = get(endpoint + "/git/ref/heads/" + encode(target));
        JSONObject object = ref.getJSONObject("object");
        if (!("refs/heads/" + target).equals(ref.getString("ref")) || !"commit".equals(object.getString("type")))
            throw new Problem("Unexpected GitHub branch response. Check the branch name.");
        return sha(object);
    }

    GitWire wire() throws IOException {return GitWire.github(repo,token);}
    Snapshot gitInfo() throws Exception {
        String user = login();
        JSONObject info = get(endpoint);
        String canonical = info.getString("full_name");
        if (!repo.equalsIgnoreCase(canonical)) throw new Problem("The repository has moved. Check its new name.");
        String id = info.getString("id");
        String defaultBranch = info.getString("default_branch");
        String target = branch.isEmpty() ? defaultBranch : branch;
        checkBranch(target);
        return new Snapshot(canonical,id,target,"",user,"",new Files());
    }
    Snapshot inspect() throws Exception {
        String user = login();
        JSONObject info = get(endpoint);
        String canonical = info.getString("full_name");
        if (!repo.equalsIgnoreCase(canonical)) throw new Problem("The repository has moved. Check its new name.");
        String id = info.getString("id");
        String defaultBranch = info.getString("default_branch");
        String target = branch.isEmpty() ? defaultBranch : branch;
        checkBranch(target);
        String current;
        try {
            current = head(target);
        } catch (Problem p) {
            if (p.status != 404 && p.status != 409) throw p;
            // A missing ref alone does not mean that the repository is empty.
            byte[] body = request("GET", endpoint + "/branches?per_page=1", null, JSON, MIB);
            if (new JSONArray(new String(body, StandardCharsets.UTF_8)).length() != 0)
                throw new Problem("Branch not found. Choose an existing branch or leave it blank for the default.");
            if (!defaultBranch.equals(target))
                throw new Problem("Empty repository. Use its default branch " + defaultBranch + ".");
            return new Snapshot(canonical, id, target, "", user, "", new Files());
        }
        JSONObject commit = get(endpoint + "/git/commits/" + current);
        if (!current.equals(sha(commit))) throw new Problem("GitHub returned a different commit.");
        String tree = sha(commit.getJSONObject("tree"));
        return new Snapshot(canonical, id, target, current, user, tree, treeFiles(tree));
    }

    private Files treeFiles(String tree) throws Exception {
        JSONObject answer = get(endpoint + "/git/trees/" + tree + "?recursive=1");
        if (!tree.equals(sha(answer)) || answer.getBoolean("truncated"))
            throw new Problem("The GitHub tree is incomplete. Use a smaller repository.");
        JSONArray entries = answer.getJSONArray("tree");
        Files result = new Files();
        long total = 0;
        Set<String> paths = new HashSet<>();
        for (int i = 0; i < entries.length(); i++) {
            JSONObject entry = entries.getJSONObject(i);
            String path = entry.getString("path");
            WorkspaceFiles.validate(path);
            if (!paths.add(path.toLowerCase(Locale.ROOT)))
                throw new Problem("GitHub contains duplicate or case-conflicting paths.");
            String mode = entry.getString("mode");
            if ("040000".equals(mode) && "tree".equals(entry.getString("type"))) continue;
            if (!"blob".equals(entry.getString("type")) || !("100644".equals(mode) || "100755".equals(mode)))
                throw new Problem("Symlinks and submodules require a full Git client. Check " + path);
            long size = entry.getLong("size");
            if (size < 0 || size > FILE || (total += size) > TOTAL || result.blobs.size() >= COUNT)
                throw new Problem("This snapshot exceeds 2,000 files, 8 MiB per file or 24 MiB total. Check " + path);
            result.blobs.put(path, sha(entry));
            result.modes.put(path, mode);
            result.sizes.put(path, (int) size);
        }
        return result;
    }

    private void requireTarget(Snapshot snapshot) throws Problem {
        if (!repo.equalsIgnoreCase(snapshot.repo) || (!branch.isEmpty() && !branch.equals(snapshot.branch)))
            throw new Problem("Repository or branch changed. Review again.");
    }

    byte[] reviewFile(Snapshot snapshot,String path) throws Exception {
        requireTarget(snapshot);
        String id=snapshot.blobs.get(path);
        if(id==null||snapshot.sizeOf(path)>2*1024*1024)return null;
        byte[] content=request("GET",endpoint+"/git/blobs/"+id,null,"application/vnd.github.raw+json",snapshot.sizeOf(path));
        if(!id.equals(blob(content)))throw new Problem("Could not verify GitHub's version.");
        return content;
    }

    Map<String, byte[]> pull(Snapshot snapshot) throws Exception {
        requireTarget(snapshot);
        Map<String, byte[]> result = new LinkedHashMap<>();
        if (snapshot.head.isEmpty()) return result;
        if (!snapshot.user.equals(login())) throw new Problem("GitHub account changed. Review again.");
        if (!snapshot.blobs.isEmpty()) {
            byte[] archive = request("GET", endpoint + "/zipball/" + snapshot.head, null, JSON, TOTAL + 4 * MIB);
            unpack(snapshot, archive, result);
        }
        // Git archives can omit export-ignore files or rewrite export-subst contents.
        // In both cases, recover the actual Git blob by immutable object ID.
        Set<String> missing = new java.util.LinkedHashSet<>(snapshot.blobs.keySet());
        missing.removeAll(result.keySet());
        if (missing.size() > MAX_FALLBACK) {
            StringBuilder names = new StringBuilder();
            int n = 0;
            for (String path : missing) {
                if (n++ == 4) break;
                if (names.length() > 0) names.append(", ");
                names.append(path);
            }
            throw new Problem("GitHub ZIP omitted or changed " + missing.size() + " files including " + names
                    + ". Check export-ignore or Git LFS. No files applied.");
        }
        for (String path : missing) {
            String id = snapshot.blobs.get(path);
            byte[] bytes = request("GET", endpoint + "/git/blobs/" + id, null,
                    "application/vnd.github.raw+json", snapshot.sizes.get(path));
            if (!id.equals(blob(bytes))) throw new Problem("GitHub contents did not verify for " + path);
            result.put(path, bytes);
        }
        WorkspaceFiles.validateAll(result);
        return result;
    }

    private static void unpack(Snapshot snapshot, byte[] data, Map<String, byte[]> result) throws Exception {
        String prefix = null;
        int remaining = TOTAL, entries = 0;
        Set<String> seen = new HashSet<>();
        try (ZipInputStream zip = new ZipInputStream(new java.io.ByteArrayInputStream(data))) {
            ZipEntry entry;
            while ((entry = zip.getNextEntry()) != null) {
                String name = entry.getName();
                int slash = name.indexOf('/');
                if (slash <= 0 || ++entries > 12000)
                    throw new Problem("Unexpected GitHub archive layout.");
                if (prefix == null) {
                    WorkspaceFiles.validate(name.substring(0, slash));
                    prefix = name.substring(0, slash + 1);
                }
                if (!name.startsWith(prefix) || !seen.add(name))
                    throw new Problem("Duplicate path or multiple GitHub archive roots.");
                String path = name.substring(slash + 1);
                if (entry.isDirectory()) {
                    if (!path.isEmpty()) WorkspaceFiles.validate(path.substring(0, path.length() - 1));
                    if (zip.read() != -1) throw new Problem("GitHub archive contains an invalid folder.");
                    continue;
                }
                WorkspaceFiles.validate(path);
                String expected = snapshot.blobs.get(path);
                if (expected == null) throw new Problem("Unexpected file in GitHub archive: " + path);
                byte[] bytes = read(zip, Math.min(FILE, remaining));
                remaining -= bytes.length;
                if (expected.equals(blob(bytes))) result.put(path, bytes);
            }
        }
    }

    /** No deletion API. A base tree and the exact reviewed parent are mandatory for existing branches. */
    String push(Snapshot reviewed, Map<String, byte[]> changes, String message) throws Exception {
        return push(reviewed,changes,message,Collections.emptySet());
    }

    String push(Snapshot reviewed, Map<String,byte[]> changes, String message, Set<String> overrides) throws Exception {
        requireTarget(reviewed);
        if (token.isEmpty() || reviewed.user.isEmpty()) throw new Problem("Connect a GitHub account before pushing.");
        if (message == null || message.trim().isEmpty()) throw new Problem("Enter a commit message.");
        WorkspaceFiles.validateAll(changes);
        Map<String, byte[]> pending = new TreeMap<>();
        Map<String, byte[]> union = new LinkedHashMap<>();
        byte[] placeholder = new byte[0];
        long total = 0;
        for (String path : reviewed.blobs.keySet()) {
            union.put(path, placeholder);
            total += reviewed.sizes.get(path);
        }
        for (Map.Entry<String, byte[]> entry : changes.entrySet()) {
            String path = entry.getKey();
            byte[] data = entry.getValue();
            if (blob(data).equals(reviewed.blobs.get(path))) continue;
            if (WorkspaceFiles.privatePath(path) && !overrides.contains(path)) throw new Problem("Remove private or generated file from push: " + path);
            pending.put(path, data);
            union.put(path, data);
            total += data.length - (reviewed.sizes.containsKey(path) ? reviewed.sizes.get(path) : 0);
        }
        WorkspaceFiles.validateAll(union); // Reject file/directory replacements and case collisions.
        if (total > TOTAL) throw new Problem("The resulting repository would exceed 24 MiB.");
        if (pending.isEmpty()) throw new Problem("There are no additions or updates to publish.");

        Snapshot current = inspect();
        if (!reviewed.head.equals(current.head) || !reviewed.branch.equals(current.branch)
                || !reviewed.repoId.equals(current.repoId) || !reviewed.user.equals(current.user))
            throw new Problem("The GitHub account or branch changed. Review the current files before pushing.");
        if (!current.head.isEmpty()) return commit(current, pending, message);

        // GitHub cannot create Git refs in an empty repository. Seed its default
        // branch with one reviewed file. Never invent a README or a placeholder.
        String path = pending.keySet().iterator().next();
        for (String name : pending.keySet()) {
            if (name.equalsIgnoreCase("README.md")) { path = name; break; }
            if (path.startsWith(".github/") && !name.startsWith(".github/")) path = name;
        }
        byte[] first = pending.remove(path);
        JSONObject seed = new JSONObject().put("message", pending.isEmpty() ? message : "Initial file: " + path)
                .put("content", Base64.getEncoder().encodeToString(first));
        JSONObject response = json("PUT", endpoint + "/contents/" + encode(path), seed);
        try {
            String firstHead = sha(response.getJSONObject("commit"));
            Snapshot initial = inspect();
            if (!initial.head.equals(firstHead) || !initial.branch.equals(current.branch)
                    || !initial.repoId.equals(current.repoId) || !initial.user.equals(current.user)
                    || initial.blobs.size() != 1 || !blob(first).equals(initial.blobs.get(path)))
                throw new Problem("The initial commit no longer matches the reviewed files.");
            return pending.isEmpty() ? firstHead : commit(initial, pending, message);
        } catch (Exception e) {
            throw new Problem("GitHub accepted the first file (" + path + "). Check GitHub and review again "
                    + "before retrying. " + (e instanceof Problem ? e.getMessage() : "Could not verify the complete push."));
        }
    }

    private String commit(Snapshot parent, Map<String, byte[]> changes, String message) throws Exception {
        Map<String, String> expected = new LinkedHashMap<>(parent.blobs);
        Map<String, String> modes = new LinkedHashMap<>(parent.modes);
        JSONArray entries = new JSONArray();
        int inlineBudget = 2 * MIB;
        for (Map.Entry<String, byte[]> change : changes.entrySet()) {
            String path = change.getKey();
            byte[] bytes = change.getValue();
            String id = blob(bytes);
            String mode = parent.modes.containsKey(path) ? parent.modes.get(path) : "100644";
            JSONObject entry = new JSONObject().put("path", path).put("type", "blob").put("mode", mode);
            // Batch small UTF-8 changes into one tree request. Upload binary and
            // large objects separately to avoid corrupting bytes or large JSON bodies.
            String content = bytes.length <= Math.min(inlineBudget, MIB) ? new String(bytes, StandardCharsets.UTF_8) : null;
            if (content != null && content.indexOf('\0') < 0 && Arrays.equals(bytes, content.getBytes(StandardCharsets.UTF_8))) {
                entry.put("content", content);
                inlineBudget -= bytes.length;
            } else {
                JSONObject body = new JSONObject().put("encoding", "base64")
                        .put("content", Base64.getEncoder().encodeToString(bytes));
                if (!id.equals(sha(post(endpoint + "/git/blobs", body))))
                    throw new Problem("GitHub did not confirm the uploaded blob for " + path);
                entry.put("sha", id);
            }
            expected.put(path, id);
            modes.put(path, mode);
            entries.put(entry);
        }
        String tree = sha(post(endpoint + "/git/trees",
                new JSONObject().put("base_tree", parent.tree).put("tree", entries)));
        Files check = treeFiles(tree);
        if (!expected.equals(check.blobs) || !modes.equals(check.modes))
            throw new Problem("The staged GitHub tree differs from your review. No branch updated.");
        if (!parent.head.equals(head(parent.branch)))
            throw new Problem("The remote changed during upload. Review the new branch before pushing.");
        // GitHub derives author and committer from the verified token.
        JSONObject body = new JSONObject().put("tree", tree).put("message", message)
                .put("parents", new JSONArray().put(parent.head));
        String next = sha(post(endpoint + "/git/commits", body));
        JSONObject ref = json("PATCH", endpoint + "/git/refs/heads/" + encode(parent.branch),
                new JSONObject().put("sha", next).put("force", false));
        if (!("refs/heads/" + parent.branch).equals(ref.getString("ref"))
                || !next.equals(sha(ref.getJSONObject("object"))))
            throw new Problem("Could not confirm the branch update. Check GitHub before retrying.");
        return next;
    }
}
