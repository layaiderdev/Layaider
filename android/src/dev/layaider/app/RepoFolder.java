package dev.layaider.app;

import android.content.ContentResolver;
import android.database.Cursor;
import android.net.Uri;
import android.os.Bundle;
import android.provider.DocumentsContract;
import android.provider.DocumentsContract.Document;
import android.webkit.MimeTypeMap;
import java.io.ByteArrayOutputStream;
import java.io.IOException;
import java.io.InputStream;
import java.io.OutputStream;
import java.util.ArrayList;
import java.util.Arrays;
import java.util.HashSet;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import java.util.Set;
import java.util.TreeMap;

/** A user-granted SAF tree. All methods, including construction, run on a worker thread. */
final class RepoFolder {
    private static final int PER_FILE = WorkspaceFiles.FILE;
    private static final int MAX_ENTRIES = 4096;
    private static final String[] COLUMNS = {Document.COLUMN_DOCUMENT_ID, Document.COLUMN_DISPLAY_NAME,
            Document.COLUMN_MIME_TYPE, Document.COLUMN_FLAGS};
    private final ContentResolver resolver;
    private final Uri tree;
    private final Node root;

    private static final class Node {
        final String id, name, type;
        final int flags;
        Node(Cursor c) throws IOException {
            id = c.getString(c.getColumnIndexOrThrow(Document.COLUMN_DOCUMENT_ID));
            name = c.getString(c.getColumnIndexOrThrow(Document.COLUMN_DISPLAY_NAME));
            type = c.getString(c.getColumnIndexOrThrow(Document.COLUMN_MIME_TYPE));
            flags = c.getInt(c.getColumnIndexOrThrow(Document.COLUMN_FLAGS));
            if (id == null || id.isEmpty() || name == null || name.isEmpty() || type == null)
                throw new IOException("The storage provider returned an incomplete entry.");
        }
        boolean dir() { return Document.MIME_TYPE_DIR.equals(type); }
        boolean link() {
            return type.equals("inode/symlink") || type.equals("application/x-symlink");
        }
    }

    RepoFolder(ContentResolver resolver, Uri tree) throws IOException {
        this(resolver, tree, false);
    }

    /** Use the picked folder directly, or create the standard layout below it once. */
    RepoFolder(ContentResolver resolver, Uri tree, boolean standard) throws IOException {
        this(resolver, tree, null, standard);
    }

    /** Reopen the saved document ID under the original persistable grant. Never silently recreate it. */
    RepoFolder(ContentResolver resolver, Uri tree, String workspaceId) throws IOException {
        this(resolver, tree, workspaceId, false);
    }

    private RepoFolder(ContentResolver resolver, Uri tree, String savedId, boolean standard) throws IOException {
        if (tree == null || !"content".equals(tree.getScheme()) || tree.getAuthority() == null
                || !DocumentsContract.isTreeUri(tree)) throw new IOException("Select a folder in Android Files.");
        this.resolver = resolver;
        this.tree = tree;
        Node folder = document(savedId == null ? DocumentsContract.getTreeDocumentId(tree) : savedId);
        if (!folder.dir()) throw new IOException("Select a folder for your repositories.");
        if (standard) {
            List<Undo> journal = new ArrayList<>();
            try {
                for (String part : new String[]{"Layaider", "Repositories"}) {
                    Node next = child(folder, part);
                    if (next == null) next = add(folder, part, true, null, journal, null);
                    if (!next.dir()) throw new IOException("A file is already named " + part + ".");
                    folder = next;
                }
            } catch (IOException | RuntimeException failure) {
                throw recover(journal, failure);
            }
        }
        root = folder;
    }

    String id() { return root.id; }

    String label() {
        // Only ExternalStorageProvider documents have a volume:path display convention.
        if ("com.android.externalstorage.documents".equals(tree.getAuthority())) {
            if (root.id.startsWith("primary:") && root.id.length() > 8) return root.id.substring(8);
            if (root.id.indexOf(':') > 0) return root.id;
        }
        return root.name;
    }

    private Uri uri(String id) { return DocumentsContract.buildDocumentUriUsingTree(tree, id); }

    private List<Node> query(Uri target) throws IOException {
        List<Node> rows = new ArrayList<>();
        try (Cursor c = resolver.query(target, COLUMNS, null, null, null)) {
            if (c == null) throw new IOException("The folder is unavailable. Check your storage connection.");
            Bundle extras = c.getExtras();
            if (extras != null && (extras.getBoolean(DocumentsContract.EXTRA_LOADING)
                    || extras.getString(DocumentsContract.EXTRA_ERROR) != null))
                throw new IOException("The folder listing is incomplete. Wait and try again.");
            while (c.moveToNext()) {
                if (rows.size() >= MAX_ENTRIES) throw new IOException("Too many entries in this folder.");
                rows.add(new Node(c));
            }
        } catch (SecurityException denied) {
            throw new IOException("Folder access expired. Select the folder again.", denied);
        }
        return rows;
    }

    private Node document(String id) throws IOException {
        List<Node> result = query(uri(id));
        if (result.size() != 1 || !id.equals(result.get(0).id))
            throw new IOException("The item moved or is unavailable. Select the folder again.");
        return result.get(0);
    }

    private List<Node> children(Node parent) throws IOException {
        return query(DocumentsContract.buildChildDocumentsUriUsingTree(tree, parent.id));
    }

    private Node child(Node parent, String name) throws IOException {
        Node found = null;
        for (Node n : children(parent)) {
            if (!n.name.equalsIgnoreCase(name)) continue;
            if (!n.name.equals(name) || found != null)
                throw new IOException("Duplicate or differently capitalised name: " + name);
            found = n;
        }
        return found;
    }

    private static void single(String name) throws IOException {
        if (name == null || name.trim().isEmpty() || name.contains("/") || name.contains("\\"))
            throw new IOException("Choose one folder name.");
        WorkspaceFiles.validate(name);
    }

    List<String> folders() throws IOException {
        List<String> result = new ArrayList<>();
        for (Node n : children(root)) {
            if (!n.dir() || n.name.equalsIgnoreCase(".git")) continue;
            single(n.name);
            result.add(n.name);
        }
        result.sort(String.CASE_INSENSITIVE_ORDER);
        return result;
    }

    String folderID(String name)throws IOException{return project(name).id;}
    boolean canPark(String name)throws IOException{
        Node n=project(name);
        return "com.android.externalstorage.documents".equals(tree.getAuthority()) &&
            (n.flags & Document.FLAG_SUPPORTS_RENAME)!=0 && (n.flags & Document.FLAG_SUPPORTS_DELETE)!=0;
    }
    void rename(String from,String to)throws IOException{
        single(to);
        if(!canPark(from)||child(root,to)!=null)throw new IOException("Destination unavailable. Choose an unused name.");
        Node before=project(from);
        Uri result=DocumentsContract.renameDocument(resolver,uri(before.id),to);
        if(result==null||!project(to).id.equals(DocumentsContract.getDocumentId(result)))
            throw new IOException("Check Android Files. Storage did not confirm the rename.");
    }
    void purge(String name)throws IOException{
        if(!name.matches("Layaider-removed-[0-9a-f-]{36}")||!canPark(name))
            throw new IOException("Only archived phone folders can be erased.");
        if(!DocumentsContract.deleteDocument(resolver,uri(project(name).id)))throw new IOException("Could not erase this copy.");
    }
    Map<String,byte[]> checkedCopy(String name)throws IOException{
        Index index=new Index();index.strict=true;
        Map<String,byte[]> files=new TreeMap<>();
        Node folder=project(name);
        index.put("",folder);
        scan(folder,"",index,files,false);
        WorkspaceFiles.validateAll(files);
        return files;
    }
    boolean hasGit(String name) throws IOException {
        for(Node entry:children(project(name))) if(entry.name.equalsIgnoreCase(".git"))return true;
        return false;
    }
    private Node project(String name) throws IOException {
        single(name);
        Node n = child(root, name);
        if (n == null || !n.dir()) throw new IOException("The folder is missing. Refresh repositories.");
        return n;
    }

    private byte[] bytes(Node file, int limit) throws IOException {
        if ((file.flags & (Document.FLAG_VIRTUAL_DOCUMENT | Document.FLAG_PARTIAL)) != 0)
            throw new IOException("Save a local copy of " + file.name + " before importing.");
        try (InputStream input = resolver.openInputStream(uri(file.id))) {
            if (input == null) throw new IOException("Cannot open " + file.name);
            ByteArrayOutputStream output = new ByteArrayOutputStream();
            byte[] buf = new byte[16384];
            for (int n; (n = input.read(buf)) != -1;) {
                if (n > limit - output.size()) throw new IOException("Limit of 8 MiB per file and 24 MiB per project.");
                output.write(buf, 0, n);
            }
            return output.toByteArray();
        }
    }

    private static final class Index {
        final Map<String,Node> paths = new TreeMap<>(String.CASE_INSENSITIVE_ORDER);
        final Set<String> seen = new HashSet<>();
        int count, total;
        boolean strict;
        void put(String path, Node node) throws IOException {
            if (paths.size() >= MAX_ENTRIES || !seen.add(node.id) || paths.put(path, node) != null)
                throw new IOException("Too many entries, repeated document or conflicting name: " + path);
        }
    }

    private void scan(Node parent, String prefix, Index index, Map<String,byte[]> data, boolean checking)
            throws IOException {
        for (Node n : children(parent)) {
            if (n.name.equalsIgnoreCase(".git") || n.link()) {
                if(index.strict)throw new IOException("Separate Git history or file link found. Archive this copy manually.");
                continue;
            }
            single(n.name);
            String path = prefix + n.name;
            WorkspaceFiles.validate(path);
            index.put(path, n);
            if (n.dir()) scan(n, path + "/", index, data, checking);
            else {
                if (++index.count > WorkspaceFiles.COUNT)
                    throw new IOException("Repositories can contain up to 2,000 files.");
                byte[] b = bytes(n, Math.min(PER_FILE, WorkspaceFiles.TOTAL - index.total));
                index.total += b.length;
                if (checking) {
                    if (!Arrays.equals(data.get(path), b)) throw stale();
                } else data.put(path, b);
            }
        }
    }

    Map<String,byte[]> read(String name) throws IOException {
        Node folder = name.isEmpty() ? root : project(name);
        Index index = new Index();
        Map<String,byte[]> files = new TreeMap<>();
        index.put("", folder);
        scan(folder, "", index, files, false);
        WorkspaceFiles.validateAll(files);
        return files;
    }

    void create(String name, Map<String,byte[]> files) throws IOException {
        single(name);
        WorkspaceFiles.validateAll(files);
        if (child(root, name) != null) throw new IOException("A file or project already has this name.");
        List<Undo> journal = new ArrayList<>();
        try {
            Node folder = add(root, name, true, null, journal, null);
            Index index = new Index();
            index.put("", folder);
            writeChanges(index, new TreeMap<>(), files, journal);
        } catch (IOException | RuntimeException failure) {
            throw recover(journal, failure);
        }
    }

    void apply(String name, Map<String,byte[]> expected, Map<String,byte[]> changes) throws IOException {
        WorkspaceFiles.validateAll(expected);
        WorkspaceFiles.validateAll(changes);
        Map<String,byte[]> merged = new TreeMap<>(expected);
        merged.putAll(changes);
        WorkspaceFiles.validateAll(merged);
        Index index = new Index();
        // Compare one file at a time so a pull never needs three whole snapshots in memory.
        Node folder = project(name);
        index.put("", folder);
        scan(folder, "", index, expected, true);
        if (index.count != expected.size()) throw stale();
        List<Undo> journal = new ArrayList<>();
        try {
            writeChanges(index, expected, changes, journal);
        } catch (IOException | RuntimeException failure) {
            throw recover(journal, failure);
        }
    }

    private static IOException stale() {
        return new IOException("Files changed since review. Refresh the repository and review again.");
    }

    // Only an explicitly reviewed Git checkout may remove files. Imports,
    // GitHub and cross-device copies always use the additive apply() path.
    void checkout(String name, Map<String,byte[]> expected, Map<String,byte[]> next) throws IOException {
        WorkspaceFiles.validateAll(next);
        Index index=new Index();
        Node folder=project(name);
        index.put("",folder);
        scan(folder,"",index,expected,true);
        if(index.count!=expected.size()) throw stale();
        List<Undo> journal=new ArrayList<>();
        List<String> removed=new ArrayList<>();
        try {
            writeChanges(index,expected,next,journal);
            for(String path:expected.keySet()) if(!next.containsKey(path)) {
                Node file=index.paths.get(path);
                if(file==null||file.dir()||
                        !Arrays.equals(expected.get(path),bytes(file,PER_FILE))) throw stale();
                if(!DocumentsContract.deleteDocument(resolver,uri(file.id)))
                    throw new IOException("Could not remove "+path);
                removed.add(path);
            }
        } catch(IOException | RuntimeException problem) {
            IOException error=recover(journal,problem);
            for(String path:removed) {
                int i=path.lastIndexOf('/');
                Node parent=index.paths.get(path.substring(0,i<0?0:i));
                String file=path.substring(i+1);
                try {
                    if(child(parent,file)!=null) throw stale();
                    Node n=add(parent,file,false,expected.get(path),new ArrayList<>(),null);
                    write(n,expected.get(path));
                } catch(Exception partial) {
                    error=new IOException("Incomplete checkout. Recover "+path+" from Git history. "+error.getMessage(),error);
                }
            }
            throw error;
        }
    }

    private void writeChanges(Index index, Map<String,byte[]> expected, Map<String,byte[]> changes,
                              List<Undo> journal) throws IOException {
        for (Map.Entry<String,byte[]> entry : new TreeMap<>(changes).entrySet()) {
            String path = entry.getKey(), prefix = "";
            byte[] next = entry.getValue(), before = expected.get(path);
            if (Arrays.equals(next, before)) continue;
            Node parent = index.paths.get("");
            String[] parts = path.split("/");
            for (int i = 0; i < parts.length; i++) {
                String part = parts[i];
                boolean dir = i < parts.length - 1;
                prefix = i == 0 ? part : prefix + "/" + part;
                Node n = index.paths.get(prefix);
                if (n == null) {
                    n = add(parent, part, dir, dir ? null : next, journal, index);
                    index.put(prefix, n);
                } else {
                    if (!n.name.equals(part) || n.dir() != dir) throw stale();
                    if (!dir) {
                        if (before == null || !Arrays.equals(before, bytes(n, PER_FILE))) throw stale();
                        journal.add(new Undo(n, before, next));
                    }
                }
                parent = n;
            }
            write(parent, next);
        }
    }

    private Node add(Node parent, String name, boolean dir, byte[] writing, List<Undo> journal, Index index)
            throws IOException {
        String mime = Document.MIME_TYPE_DIR;
        if (!dir) {
            String ext = name.substring(name.lastIndexOf('.') + 1).toLowerCase(Locale.ROOT);
            mime = name.contains(".") ? MimeTypeMap.getSingleton().getMimeTypeFromExtension(ext) : null;
            if (mime == null) mime = "application/octet-stream";
        }
        Uri created = DocumentsContract.createDocument(resolver, uri(parent.id), mime, name);
        if (created == null || !tree.getAuthority().equals(created.getAuthority()))
            throw new IOException("The provider could not create " + name + ". Check the folder before retrying.");
        String id = DocumentsContract.getDocumentId(created);
        if (id.equals(parent.id) || (index != null && index.seen.contains(id)))
            throw new IOException("Storage returned an existing item. Check the folder before retrying.");
        Node n = document(id);
        journal.add(new Undo(n, null, writing));
        if (n.dir() != dir || !name.equals(n.name) || n.link())
            throw new IOException("Storage changed the requested name or type for " + name + ".");
        return n;
    }

    private void write(Node n, byte[] content) throws IOException {
        try (OutputStream output = resolver.openOutputStream(uri(n.id), "wt")) {
            if (output == null) throw new IOException("Cannot write " + n.name);
            output.write(content);
        }
        if (!Arrays.equals(bytes(n, PER_FILE), content))
            throw new IOException("Storage did not save " + n.name + " correctly.");
    }

    private static final class Undo {
        final Node node;
        final byte[] before, writing;
        Undo(Node node, byte[] before, byte[] writing) {
            this.node = node;
            this.before = before;
            this.writing = writing;
        }
    }

    // SAF has no transaction primitive. Undo this operation's writes in reverse order.
    // Preserve unrelated/concurrent changes, including files added inside a new directory.
    private IOException recover(List<Undo> journal, Exception cause) {
        boolean incomplete = false;
        for (int i = journal.size() - 1; i >= 0; i--) {
            Undo undo = journal.get(i);
            try {
                if (undo.node.dir()) {
                    if (!children(undo.node).isEmpty()) { incomplete = true; continue; }
                } else {
                    byte[] actual = bytes(undo.node, PER_FILE);
                    if (Arrays.equals(undo.before, actual)) continue;
                    if (undo.writing == null || actual.length > undo.writing.length
                            || !Arrays.equals(actual, Arrays.copyOf(undo.writing, actual.length))) {
                        incomplete = true;
                        continue;
                    }
                }
                if (undo.before == null) {
                    if (!DocumentsContract.deleteDocument(resolver, uri(undo.node.id))) incomplete = true;
                } else write(undo.node, undo.before);
            } catch (IOException | RuntimeException failed) {
                incomplete = true;
            }
        }
        String reason = cause.getMessage() == null ? "Cannot write to this folder." : cause.getMessage();
        if (incomplete) reason += " Some files could not be restored. Inspect the folder before retrying.";
        return new IOException(reason, cause);
    }
}
