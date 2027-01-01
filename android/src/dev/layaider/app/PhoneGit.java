package dev.layaider.app;

import java.io.*;
import java.nio.charset.StandardCharsets;
import java.nio.file.*;
import java.security.DigestOutputStream;
import java.security.MessageDigest;
import java.util.*;
import java.util.zip.*;

/**
 * App-owned, standard bare Git repository for an Android working folder.
 * Only reads loose objects and refs created here. Never imports a user-supplied
 * .git, executes hooks, or reads repository config. GitWire imports verified objects without executing repository content.
 * The caller stages a complete snapshot and handles reviewed SAF writes.
 */
final class PhoneGit {
    private static final String HEADS = "refs/heads/", STASH = "refs/layaider/stashes/";
    private static final Object LOCK = new Object();  // also serialise separate activity instances
    private static final int MAX_HISTORY = 100000;
    private final Path root;

    PhoneGit(File dir) throws IOException {
        synchronized (LOCK) {
            root = dir.getCanonicalFile().toPath();
            Files.createDirectories(root.resolve("objects"));
            Files.createDirectories(root.resolve(HEADS));
            if (!Files.exists(root.resolve("config")))
                atomic(root.resolve("config"), utf8("[core]\n\trepositoryformatversion = 0\n\tbare = true\n"));
            if (!Files.exists(root.resolve("HEAD"))) {
                if (!branches().isEmpty()) throw new IOException("Missing Git HEAD. Restore the project backup.");
                setBranch("main");
            }
            branch();
        }
    }

    private static byte[] utf8(String value) { return value.getBytes(StandardCharsets.UTF_8); }
    private static String text(byte[] data) { return new String(data, StandardCharsets.UTF_8); }

    private static void atomic(Path target, byte[] bytes) throws IOException {
        Files.createDirectories(target.getParent());
        Path tmp = Files.createTempFile(target.getParent(), ".temp-", ".lock");
        try {
            try (FileOutputStream out = new FileOutputStream(tmp.toFile())) {
                out.write(bytes);
                out.getFD().sync();
            }
            Files.move(tmp, target, StandardCopyOption.ATOMIC_MOVE, StandardCopyOption.REPLACE_EXISTING);
        } finally { Files.deleteIfExists(tmp); }
    }

    static String hex(byte[] bytes) {
        StringBuilder out = new StringBuilder(bytes.length*2);
        for (byte b : bytes) out.append(Character.forDigit((b>>4)&15,16)).append(Character.forDigit(b&15,16));
        return out.toString();
    }

    private static byte[] unhex(String value) throws IOException {
        if (value.length()%2 != 0 || !value.matches("[0-9a-f]+")) throw new IOException("Invalid hexadecimal ID.");
        byte[] data = new byte[value.length()/2];
        for (int i=0; i<data.length; i++) data[i]=(byte)Integer.parseInt(value.substring(i*2,i*2+2),16);
        return data;
    }

    private static boolean isId(String value) {
        return value != null && value.length()==40 && value.matches("[0-9a-f]{40}");
    }

    static String checkedId(String value) throws IOException {
        if (!isId(value)) throw new IOException("Invalid Git object ID.");
        return value;
    }

    static String validBranch(String name) throws IOException {
        if (name == null || name.length()>180 || !name.matches("[A-Za-z0-9_][A-Za-z0-9_.\\-/]*")
                || name.equalsIgnoreCase("HEAD") || name.contains("..") || name.matches("[a-fA-F0-9]{40}"))
            throw new IOException("Use a branch name such as main or feature/changes.");
        for (String part:name.split("/",-1))
            if (part.isEmpty() || part.startsWith(".") || part.endsWith(".") || part.endsWith(".lock"))
                throw new IOException("Invalid branch name.");
        return name;
    }

    private String readRef(String ref) throws IOException {
        Path file=root.resolve(ref);
        if (!Files.isRegularFile(file,LinkOption.NOFOLLOW_LINKS) || Files.size(file)>512)
            throw new IOException("Git reference unavailable: "+ref);
        return text(Files.readAllBytes(file)).trim();
    }

    private void update(String ref,String id) throws IOException {
        atomic(root.resolve(ref),utf8(checkedId(id)+"\n"));
    }

    private void setBranch(String name) throws IOException {
        atomic(root.resolve("HEAD"),utf8("ref: "+HEADS+validBranch(name)+"\n"));
    }

    String branch() throws IOException {
        String header=readRef("HEAD"), prefix="ref: "+HEADS;
        if (!header.startsWith(prefix)) throw new IOException("Detached or invalid phone Git HEAD.");
        return validBranch(header.substring(prefix.length()));
    }

    String head() throws IOException {
        String ref=HEADS+branch();
        if (Files.notExists(root.resolve(ref))) {
            if (!branches().isEmpty()) throw new IOException("The selected branch is missing.");
            return "";
        }
        return checkedId(readRef(ref));
    }

    String resolve(String ref) throws IOException {
        if ("HEAD".equals(ref)) return head();
        if (isId(ref)) return ref;
        return checkedId(readRef(HEADS+validBranch(ref)));
    }

    private void checkHead(String expected) throws IOException {
        if (!head().equals(expected)) throw new IOException("Local Git changed. Refresh and review again.");
    }

    private void collect(String base, String prefix, List<String> names) throws IOException {
        Path directory=root.resolve(base+prefix);
        if (Files.notExists(directory)) return;
        try (DirectoryStream<Path> items=Files.newDirectoryStream(directory)) {
            for (Path item:items) {
                String name=item.getFileName().toString();
                if (name.startsWith(".") || name.endsWith(".lock")) continue;
                if (Files.isDirectory(item,LinkOption.NOFOLLOW_LINKS)) collect(base,prefix+name+"/",names);
                else if (Files.isRegularFile(item,LinkOption.NOFOLLOW_LINKS)) names.add(prefix+name);
            }
        }
    }

    List<String> branches() throws IOException {
        List<String> result=new ArrayList<>();
        collect(HEADS,"",result);
        for (String name:result) validBranch(name);
        Collections.sort(result);
        return result;
    }

    void createBranch(String name,String expectedHead) throws IOException {
        createAt(name,expectedHead,expectedHead);
    }

    void branchAt(String name,String id,String expectedHead) throws Exception {
        synchronized (LOCK) {
            revision(checkedId(id));
            createAt(name,id,expectedHead);
        }
    }

    private void createAt(String name,String id,String expectedHead) throws IOException {
        synchronized (LOCK) {
            validBranch(name);
            checkHead(expectedHead);
            if (expectedHead.isEmpty()) throw new IOException("Make the first commit before creating a branch.");
            for (String other:branches()) {
                String a=name.toLowerCase(Locale.ROOT), b=other.toLowerCase(Locale.ROOT);
                if (a.equals(b) || a.startsWith(b+"/") || b.startsWith(a+"/"))
                    throw new IOException("That branch name is taken or conflicts with an existing branch.");
            }
            update(HEADS+name,id);
        }
    }

    void switchBranch(String name,String expectedHead) throws Exception {
        synchronized (LOCK) {
            checkHead(expectedHead);
            revision(resolve(validBranch(name)));
            setBranch(name);
        }
    }

    // Git loose objects use a zlib-compressed header and body, addressed by their combined SHA-1.
    private static String objectId(byte[] header,byte[] body) throws Exception {
        MessageDigest hash=MessageDigest.getInstance("SHA-1");
        hash.update(header);
        return hex(hash.digest(body));
    }

    private Path objectPath(String id) throws IOException {
        checkedId(id);
        return root.resolve("objects").resolve(id.substring(0,2)).resolve(id.substring(2));
    }

    String put(String type,byte[] body) throws Exception {
        byte[] header=utf8(type+" "+body.length+"\0");
        String id=objectId(header,body);
        Path path=objectPath(id);
        if (Files.isRegularFile(path,LinkOption.NOFOLLOW_LINKS)) {
            // A damaged existing blob must never be referenced by a new commit.
            read(id,type);
            return id;
        }
        Files.createDirectories(path.getParent());
        Path tmp=Files.createTempFile(path.getParent(),".object-",".lock");
        try {
            try (DeflaterOutputStream out=new DeflaterOutputStream(Files.newOutputStream(tmp))) {
                out.write(header);
                out.write(body);
            }
            Files.move(tmp,path,StandardCopyOption.ATOMIC_MOVE);
        } finally { Files.deleteIfExists(tmp); }
        return id;
    }

    byte[] read(String id,String type) throws Exception {
        Path path=objectPath(id);
        if (!Files.isRegularFile(path,LinkOption.NOFOLLOW_LINKS)) throw new IOException("Missing Git object "+id);
        try (DataInputStream input=new DataInputStream(new InflaterInputStream(Files.newInputStream(path)))) {
            StringBuilder header=new StringBuilder();
            for (int c;(c=input.readUnsignedByte())!=0;) {
                if (header.length()>24) throw new IOException("Invalid Git object header.");
                header.append((char)c);
            }
            String prefix=type+" ";
            if (!header.toString().matches(prefix+"[0-9]{1,8}")) throw new IOException("Expected Git "+type+".");
            int length=Integer.parseInt(header.substring(prefix.length()));
            int limit="blob".equals(type)?WorkspaceFiles.FILE:1024*1024;
            if (length>limit) throw new IOException("Git object exceeds the phone limit.");
            byte[] content=new byte[length];
            input.readFully(content);
            if (input.read()!=-1 || !id.equals(objectId(utf8(header+"\0"),content)))
                throw new IOException("Git object verification failed: "+id);
            return content;
        }
    }

    // A slash after each directory name implements Git's bytewise tree ordering.
    private static final Comparator<String> TREE_ORDER=(a,b)->{
        byte[] left=utf8(a), right=utf8(b);
        for (int i=0; i<Math.min(left.length,right.length); i++) {
            int d=(left[i]&255)-(right[i]&255);
            if (d!=0) return d;
        }
        return left.length-right.length;
    };

    private String writeTree(Map<String,String> paths,String prefix,Set<String> executable) throws Exception {
        Map<String,String> entries=new TreeMap<>(TREE_ORDER);
        Map<String,Map<String,String>> children=new HashMap<>();
        for (Map.Entry<String,String> item:paths.entrySet()) {
            String name=item.getKey();
            int slash=name.indexOf('/');
            if (slash<0) entries.put(name,item.getValue());
            else children.computeIfAbsent(name.substring(0,slash+1),k->new HashMap<>())
                    .put(name.substring(slash+1),item.getValue());
        }
        for (Map.Entry<String,Map<String,String>> sub:children.entrySet())
            entries.put(sub.getKey(),writeTree(sub.getValue(),prefix+sub.getKey(),executable));
        ByteArrayOutputStream out=new ByteArrayOutputStream();
        for (Map.Entry<String,String> entry:entries.entrySet()) {
            String key=entry.getKey();
            String field=key.endsWith("/")?"40000 "+key.substring(0,key.length()-1):(executable.contains(prefix+key)?"100755 ":"100644 ")+key;
            out.write(utf8(field+"\0"));
            out.write(unhex(entry.getValue()));
        }
        return put("tree",out.toByteArray());
    }

    private static void eligible(String path) throws IOException {
        WorkspaceFiles.validate(path);
        if (!path.equals(text(utf8(path))))
            throw new IOException("Invalid UTF-8 filename: "+path);
    }

    private Set<String> executables(String id) throws Exception {
        Set<String> modes=new HashSet<>();
        if(!id.isEmpty())traverse(revision(id).tree,"",new TreeMap<>(),null,modes);
        return modes;
    }
    private String snapshot(Map<String,byte[]> files) throws Exception {
        return snapshot(files,executables(head()));
    }
    private String snapshot(Map<String,byte[]> files,Set<String> modes) throws Exception {
        WorkspaceFiles.validateAll(files);
        for (String path:files.keySet()) eligible(path);
        Map<String,String> ids=new TreeMap<>();
        for (Map.Entry<String,byte[]> item:files.entrySet()) ids.put(item.getKey(),put("blob",item.getValue()));
        return writeTree(ids,"",modes);
    }

    private void traverse(String tree,String prefix,Map<String,String> paths,Map<String,Integer> pack) throws Exception {
        traverse(tree,prefix,paths,pack,null);
    }
    private void traverse(String tree,String prefix,Map<String,String> paths,Map<String,Integer> pack,Set<String> exec) throws Exception {
        if (pack!=null && pack.put(tree,2)!=null) return;
        Set<String> entries=new HashSet<>();
        byte[] data=read(tree,"tree");
        for (int i=0;i<data.length;) {
            int j=i;
            while (j<data.length && data[j]!=0) j++;
            if (j+21>data.length) throw new IOException("Incomplete Git tree entry.");
            String field=new String(data,i,j-i,StandardCharsets.UTF_8);
            boolean folder=field.startsWith("40000 ");
            if (!folder && !field.startsWith("100644 ") && !field.startsWith("100755 ")) throw new IOException("Unsupported file mode in phone history.");
            if(!Arrays.equals(utf8(field),Arrays.copyOfRange(data,i,j)))throw new IOException("Unsupported filename encoding.");
            String part=field.substring(folder?6:7);
            if (!entries.add(part)||part.contains("/")) throw new IOException("Invalid Git tree entry.");
            String path=prefix+part;
            WorkspaceFiles.validate(path);
            String id=hex(Arrays.copyOfRange(data,j+1,j+21));
            if (folder) traverse(id,path+"/",paths,pack,exec);
            else {
                eligible(path);
                if(exec!=null&&field.startsWith("100755 "))exec.add(path);
                if (pack!=null) pack.put(id,3);
                if (paths!=null && (paths.put(path,id)!=null || paths.size()>WorkspaceFiles.COUNT))
                    throw new IOException("Invalid number of files in phone history.");
            }
            i=j+21;
        }
    }

    private Map<String,String> fileIds(String commit) throws Exception {
        Map<String,String> paths=new TreeMap<>();
        if (!commit.isEmpty()) traverse(revision(commit).tree,"",paths,null);
        return paths;
    }

    private Map<String,byte[]> materialize(Map<String,String> paths) throws Exception {
        Map<String,byte[]> values=new TreeMap<>();
        int total=0;
        for (Map.Entry<String,String> item:paths.entrySet()) {
            byte[] content=read(item.getValue(),"blob");
            if ((total+=content.length)>WorkspaceFiles.TOTAL) throw new IOException("Project exceeds 24 MiB.");
            values.put(item.getKey(),content);
        }
        WorkspaceFiles.validateAll(values);
        return values;
    }

    Map<String,byte[]> tree(String ref) throws Exception {
        return materialize(fileIds(resolve(ref)));
    }

    private static final class Revision {
        String tree,subject,author,seconds;
        final List<String> parents=new ArrayList<>(2);
    }

    private Revision revision(String id) throws Exception {
        String content=text(read(id,"commit"));
        int end=content.indexOf("\n\n");
        if (end<0) throw new IOException("Invalid Git commit.");
        Revision commit=new Revision();
        commit.subject=content.substring(end+2).split("\n",2)[0];
        for (String line:content.substring(0,end).split("\n")) {
            if (line.startsWith("tree ")) commit.tree=checkedId(line.substring(5));
            else if (line.startsWith("parent ")) commit.parents.add(checkedId(line.substring(7)));
            else if (line.startsWith("author ")) {
                int split=line.lastIndexOf("> ");
                if (split<7) throw new IOException("Invalid Git author.");
                commit.author=line.substring(7,split+1);
                commit.seconds=line.substring(split+2).split(" ",2)[0];
            }
        }
        if (commit.tree==null || commit.seconds==null || !commit.seconds.matches("[0-9]{1,14}"))
            throw new IOException("Incomplete Git commit.");
        return commit;
    }

    private String record(String tree,List<String> parents,String message,String author,String email) throws Exception {
        if (message==null || message.trim().isEmpty() || message.indexOf('\0')>=0 || utf8(message).length>65536)
            throw new IOException("Use a nonempty commit message of at most 64 KiB.");
        if (author==null || author.trim().isEmpty() || author.length()>200 || !author.matches("[^<>\\p{Cntrl}]+")
                || email==null || email.length()>254 || !email.matches("[^<>\\s@\\p{Cntrl}]+@[^<>\\s@\\p{Cntrl}]+"))
            throw new IOException("Set a commit author and email address first.");
        String identity=author.trim()+" <"+email+"> "+System.currentTimeMillis()/1000+" +0000\n";
        StringBuilder data=new StringBuilder("tree ").append(tree).append('\n');
        for (String parent:parents) data.append("parent ").append(checkedId(parent)).append('\n');
        data.append("author ").append(identity).append("committer ").append(identity).append('\n')
                .append(message.trim()).append('\n');
        return put("commit",utf8(data.toString()));
    }

    String commit(Map<String,byte[]> files,String message,String name,String email,String expectedHead) throws Exception {
        for(String path:files.keySet())if(WorkspaceFiles.privatePath(path))
            throw new IOException("Explicit override required for "+path);
        return commitReviewed(files,message,name,email,expectedHead);
    }

    String commitReviewed(Map<String,byte[]> files,String message,String name,String email,String expectedHead) throws Exception {
        synchronized (LOCK) {
            checkHead(expectedHead);
            String tree=snapshot(files);
            if (!expectedHead.isEmpty() && revision(expectedHead).tree.equals(tree))
                throw new IOException("No staged changes to commit.");
            List<String> parents=expectedHead.isEmpty()?Collections.emptyList():Collections.singletonList(expectedHead);
            String id=record(tree,parents,message,name,email);
            update(HEADS+branch(),id);
            return id;
        }
    }

    List<String[]> history(int limit) throws Exception {
        return historyBetween(head(),"",limit);
    }
    List<String[]> historyBetween(String id,String exclude,int limit) throws Exception {
        Set<String> skip=exclude.isEmpty()?Collections.emptySet():ancestors(exclude,new HashMap<>());
        List<String[]> rows=new ArrayList<>();
        if (id.isEmpty() || skip.contains(id) || limit<1) return rows;
        Map<String,Revision> revisions=new LinkedHashMap<>();
        PriorityQueue<String> queue=new PriorityQueue<>((a,b)->Long.compare(
                Long.parseLong(revisions.get(b).seconds),Long.parseLong(revisions.get(a).seconds)));
        revisions.put(id,revision(id));
        queue.add(id);
        while (!queue.isEmpty() && rows.size()<Math.min(limit,MAX_HISTORY)) {
            String next=queue.remove();
            Revision c=revisions.get(next);
            rows.add(new String[]{next,c.subject,c.author,c.seconds});
            for (String parent:c.parents) if (!skip.contains(parent)&&!revisions.containsKey(parent)) {
                revisions.put(parent,revision(parent));
                queue.add(parent);
            }
        }
        return rows;
    }

    private Set<String> ancestors(String tip,Map<String,List<String>> graph) throws Exception {
        Set<String> result=new HashSet<>();
        Deque<String> queue=new ArrayDeque<>();
        queue.add(tip);
        while (!queue.isEmpty()) {
            String id=queue.remove();
            if (!result.add(id)) continue;
            if (result.size()>MAX_HISTORY) throw new IOException("Use desktop Git for this large history.");
            if (!graph.containsKey(id)) graph.put(id,revision(id).parents);
            queue.addAll(graph.get(id));
        }
        return result;
    }

    String mergeBase(String left,String right) throws Exception {
        Map<String,List<String>> graph=new HashMap<>();
        Set<String> common=ancestors(left,graph);
        common.retainAll(ancestors(right,graph));
        Set<String> best=new HashSet<>(common);
        for (String id:common) best.removeAll(graph.get(id));
        if (best.size()!=1) throw new IOException("No unique common ancestor. Merge in desktop Git.");
        return best.iterator().next();
    }

    Map<String,byte[]> combine(String base,String left,String right) throws Exception {
        Map<String,String> before=fileIds(base), ours=fileIds(left), theirs=fileIds(right);
        SortedSet<String> paths=new TreeSet<>();
        paths.addAll(before.keySet()); paths.addAll(ours.keySet()); paths.addAll(theirs.keySet());
        Map<String,String> result=new TreeMap<>();
        List<String> conflicts=new ArrayList<>();
        for (String path:paths) {
            String a=ours.get(path), b=theirs.get(path), old=before.get(path);
            if (Objects.equals(a,b) || Objects.equals(b,old)) {
                if (a!=null) result.put(path,a);
            } else if (Objects.equals(a,old)) {
                if (b!=null) result.put(path,b);
            } else conflicts.add(path);
        }
        if (!conflicts.isEmpty()) throw new IOException("Both sides changed "+String.join(", ",
                conflicts.subList(0,Math.min(6,conflicts.size())))+". Resolve these files before merging.");
        return materialize(result);
    }

    Map<String,byte[]> mergePreview(String ref) throws Exception {
        String left=head(), right=resolve(ref);
        if (left.isEmpty() || right.isEmpty()) throw new IOException("Commit before merging.");
        return combine(mergeBase(left,right),left,right);
    }

    String merge(String ref,String message,String name,String email,String expectedHead) throws Exception {
        synchronized (LOCK) {
            checkHead(expectedHead);
            String right=resolve(ref);
            if (expectedHead.isEmpty() || right.isEmpty()) throw new IOException("Commit before merging.");
            String base=mergeBase(expectedHead,right);
            if (base.equals(right)) return expectedHead;
            Map<String,byte[]> preview=combine(base,expectedHead,right);
            Set<String> modes=executables(expectedHead),before=executables(base),incoming=executables(right);
            for(String path:preview.keySet())if(modes.contains(path)==before.contains(path)){
                if(incoming.contains(path))modes.add(path);else modes.remove(path);
            }
            String id=base.equals(expectedHead)?right:record(snapshot(preview,modes),
                    Arrays.asList(expectedHead,right),message,name,email);
            update(HEADS+branch(),id);
            return id;
        }
    }

    private static String stashRef(String label) throws IOException {
        if (label==null || label.trim().isEmpty() || label.length()!=label.trim().length()
                || !label.matches("[^\\p{Cntrl}]+") || utf8(label).length>100 || !label.equals(text(utf8(label))))
            throw new IOException("Use a stash name of 1 to 100 UTF-8 bytes.");
        return STASH+hex(utf8(label));
    }

    List<String> stashes() throws IOException {
        List<String> refs=new ArrayList<>(), names=new ArrayList<>();
        collect(STASH,"",refs);
        for (String ref:refs) names.add(text(unhex(ref)));
        Collections.sort(names);
        return names;
    }

    String stash(String label,Map<String,byte[]> files,String name,String email,String expectedHead) throws Exception {
        synchronized (LOCK) {
            checkHead(expectedHead);
            String ref=stashRef(label);
            if (Files.exists(root.resolve(ref))) throw new IOException("Choose a different stash name.");
            String tree=snapshot(files);
            if (!expectedHead.isEmpty() && revision(expectedHead).tree.equals(tree))
                throw new IOException("No changes to stash.");
            List<String> parents=expectedHead.isEmpty()?Collections.emptyList():Collections.singletonList(expectedHead);
            String id=record(tree,parents,"Stash: "+label,name,email);
            update(ref,id);
            return id;
        }
    }

    Map<String,byte[]> stashTree(String label) throws Exception {
        return tree(checkedId(readRef(stashRef(label))));
    }

    // Three-way replay of pending edits. Never restore a whole stale checkout on a new tip.
    static Map<String,byte[]> replay(Map<String,byte[]> base,Map<String,byte[]> edits,Map<String,byte[]> onto)throws IOException{
        Map<String,byte[]> out=new TreeMap<>(onto);
        Set<String> paths=new TreeSet<>(base.keySet());paths.addAll(edits.keySet());
        List<String> conflicts=new ArrayList<>();
        for(String path:paths){
            byte[] before=base.get(path),ours=edits.get(path),now=onto.get(path);
            if(Arrays.equals(before,ours)||Arrays.equals(now,ours))continue;
            if(!Arrays.equals(before,now)){conflicts.add(path);continue;}
            if(ours==null)out.remove(path);else out.put(path,ours);
        }
        if(!conflicts.isEmpty())throw new IOException("Overlapping changes at "+String.join(", ",conflicts)+". No checkout applied. Compare these files or resolve on the server.");
        WorkspaceFiles.validateAll(out);
        return out;
    }

    Map<String,byte[]> restoreEdits(String label)throws Exception{
        String id=checkedId(readRef(stashRef(label)));
        List<String> parents=revision(id).parents;
        return replay(parents.isEmpty()?Collections.emptyMap():tree(parents.get(0)),tree(id),tree("HEAD"));
    }

    // Build loose objects for review without advancing any ref. Preserve original author and message.
    String rebasePreview(String tip,String current,String name,String email)throws Exception{
        if(current.isEmpty())return tip;
        String base=mergeBase(current,tip),id=current;
        if(base.equals(tip))return current;
        List<String> chain=new ArrayList<>();
        while(!id.equals(base)){
            Revision c=revision(id);
            if(c.parents.size()!=1||chain.size()>=250)throw new IOException("Use server rebase for merges or more than 250 outgoing commits.");
            chain.add(id);id=c.parents.get(0);
        }
        Collections.reverse(chain);
        String next=tip;
        for(String original:chain){
            String parent=revision(original).parents.get(0);
            Map<String,byte[]> result=combine(parent,next,original);
            Set<String> modes=executables(next),old=executables(parent),ours=executables(original);
            for(String path:result.keySet())if(ours.contains(path)!=old.contains(path)){
                if(ours.contains(path))modes.add(path);else modes.remove(path);
            }
            String data=text(read(original,"commit"));
            int split=data.indexOf("\n\n");
            String author=null;
            for(String line:data.substring(0,split).split("\n")){
                if(line.startsWith("author "))author=line;
                if(line.startsWith("gpgsig")||line.startsWith("encoding "))throw new IOException("Use desktop Git to review signed or encoded commits before rebasing.");
            }
            if(author==null||author.contains("\r")||author.indexOf(0)>=0)throw new IOException("Invalid author.");
            if(name==null||name.trim().isEmpty()||name.length()>200||!name.matches("[^<>\\p{Cntrl}]+")||
                    email==null||!email.matches("[^<>\\s@\\p{Cntrl}]+@[^<>\\s@\\p{Cntrl}]+"))throw new IOException("Enter your committer name and email.");
            String committer=name.trim()+" <"+email+"> "+System.currentTimeMillis()/1000+" +0000";
            next=put("commit",utf8("tree "+snapshot(result,modes)+"\nparent "+next+"\n"+author+"\ncommitter "+committer+data.substring(split)));
        }
        return next;
    }

    void moveReviewed(String expected,String next,String local)throws Exception{
        synchronized(LOCK){
            checkHead(expected);
            if(!branch().equals(local)||expected.isEmpty())throw new IOException("Branch changed. Review again.");
            revision(checkedId(next));
            update(HEADS+validBranch(local),next);
        }
    }

    void dropStash(String label,String expectedHead) throws IOException {
        synchronized (LOCK) {
            checkHead(expectedHead);
            Files.delete(root.resolve(stashRef(label)));
        }
    }

    // Bundle v2 uses a PACK v2 stream. Include reachable objects only, without deltas.
    private void packObject(DataOutputStream out,Deflater compressor,String id,int type) throws Exception {
        byte[] data=read(id,type==1?"commit":type==2?"tree":"blob");
        int size=data.length, header=(type<<4)|(size&15);
        size>>>=4;
        while (size!=0) {
            out.writeByte(header|128);
            header=size&127;
            size>>>=7;
        }
        out.writeByte(header);
        compressor.reset();
        DeflaterOutputStream stream=new DeflaterOutputStream(out,compressor,16384);
        stream.write(data);
        stream.finish();
    }

    /** Only called in a new, disposable staging directory. Reject partial histories. */
    void importBundle(InputStream input)throws Exception{
        synchronized(LOCK){
            if(input==null||!head().isEmpty()||!branches().isEmpty()||!stashes().isEmpty())
                throw new IOException("Choose a bundle and a new empty copy.");
            ByteArrayOutputStream buf=new ByteArrayOutputStream();
            byte[] block=new byte[16384];
            for(int n;(n=input.read(block))!=-1;){
                if(buf.size()+n>32*1024*1024)throw new IOException("Use a server for bundles over 32 MiB.");
                buf.write(block,0,n);
            }
            byte[] data=buf.toByteArray();
            int end=0;
            while(end+1<data.length&&end<65536&&(data[end]!='\n'||data[end+1]!='\n'))end++;
            if(end>=65536||end+1>=data.length)throw new IOException("Missing Git bundle header.");
            String[] lines=text(Arrays.copyOf(data,end)).split("\n");
            if(!lines[0].equals("# v2 git bundle")||lines.length>130)throw new IOException("Choose a full version 2 Git bundle with up to 128 branches and stashes.");
            Map<String,String> refs=new LinkedHashMap<>();
            for(int i=1;i<lines.length;i++){
                String line=lines[i];
                if(line.length()<42||line.charAt(40)!=' ')throw new IOException("Incremental or invalid bundle. Export a complete copy.");
                String id=checkedId(line.substring(0,40)),ref=line.substring(41);
                if(ref.startsWith(HEADS))validBranch(ref.substring(HEADS.length()));
                else if(ref.startsWith(STASH)){
                    if(!ref.equals(stashRef(text(unhex(ref.substring(STASH.length()))))))throw new IOException("Invalid stash.");
                }else if(!ref.equals("HEAD"))throw new IOException("Use the server for tags or remote refs. Choose a branch-only bundle.");
                for(String other:refs.keySet()){
                    String a=ref.toLowerCase(Locale.ROOT),b=other.toLowerCase(Locale.ROOT);
                    if(a.equals(b)||a.startsWith(b+"/")||b.startsWith(a+"/"))throw new IOException("Conflicting references.");
                }
                refs.put(ref,id);
            }
            String tip=refs.remove("HEAD"),chosen=null;
            for(Map.Entry<String,String> r:refs.entrySet())
                if(r.getKey().startsWith(HEADS)&&(tip==null||tip.equals(r.getValue()))){
                    chosen=r.getKey().substring(HEADS.length());break;
                }
            if(chosen==null)throw new IOException("Missing branch for this bundle. Check it on a server.");
            GitWire.unpack(this,data,end+2);
            for(String id:new HashSet<>(refs.values()))validateHistory(id);
            for(Map.Entry<String,String> r:refs.entrySet())update(r.getKey(),r.getValue());
            setBranch(chosen);
            WorkspaceFiles.validateAll(tree("HEAD"));
        }
    }

    String copyState() throws IOException {
        synchronized(LOCK){
            StringBuilder s=new StringBuilder(branch()).append(' ').append(head());
            for(String b:branches())s.append('\n').append(b).append(' ').append(resolve(b));
            for(String label:stashes())s.append('\n').append(label).append(' ').append(readRef(stashRef(label)));
            return s.toString();
        }
    }
    void writeBundle(OutputStream target) throws Exception {
        synchronized (LOCK) {
            StringBuilder header=new StringBuilder("# v2 git bundle\n");
            Map<String,String> refs=new LinkedHashMap<>();
            String current=head();
            if (!current.isEmpty()) refs.put("HEAD",current);
            for (String name:branches()) refs.put(HEADS+name,resolve(name));
            for (String label:stashes()) {
                String ref=stashRef(label);
                refs.put(ref,checkedId(readRef(ref)));
            }
            if (refs.isEmpty()) throw new IOException("Make a commit before exporting history.");
            Map<String,Integer> objects=new LinkedHashMap<>();
            Deque<String> queue=new ArrayDeque<>();
            for (Map.Entry<String,String> item:refs.entrySet()) {
                header.append(item.getValue()).append(' ').append(item.getKey()).append('\n');
                queue.add(item.getValue());
            }
            while (!queue.isEmpty()) {
                String id=queue.remove();
                if (objects.put(id,1)!=null) continue;
                Revision c=revision(id);
                queue.addAll(c.parents);
                traverse(c.tree,"",null,objects);
            }
            target.write(utf8(header.append('\n').toString()));
            writePack(target,objects);
        }
    }
    boolean hasCommit(String id)throws Exception{
        return Files.isRegularFile(objectPath(id))&&Files.exists(root.resolve("verified").resolve(checkedId(id)));
    }
    void validateHistory(String id)throws Exception{
        if(!hasCommit(id)){
            Map<String,Integer> objects=reachable(id,Collections.emptySet());
            for(Map.Entry<String,Integer> entry:objects.entrySet())if(entry.getValue()==3)read(entry.getKey(),"blob");
            atomic(root.resolve("verified").resolve(id),utf8(id));
        }
    }
    private Map<String,Integer> reachable(String tip,Set<String> skip)throws Exception{
        Map<String,Integer> objects=new LinkedHashMap<>();
        Deque<String> queue=new ArrayDeque<>();queue.add(tip);
        while(!queue.isEmpty()){
            String id=queue.remove();
            if(skip.contains(id)||objects.put(id,1)!=null)continue;
            Revision c=revision(id);queue.addAll(c.parents);
            traverse(c.tree,"",null,objects);
            if(objects.size()>MAX_HISTORY)throw new IOException("Use desktop Git for this history.");
        }
        return objects;
    }
    int[] counts(String remote)throws Exception{
        Map<String,List<String>> graph=new HashMap<>();
        Set<String> local=head().isEmpty()?new HashSet<>():ancestors(head(),graph);
        Set<String> other=remote.isEmpty()?new HashSet<>():ancestors(remote,graph);
        int a=local.size(),b=other.size();local.retainAll(other);
        return new int[]{a-local.size(),b-local.size(),local.size()};
    }
    Set<String> outgoingPrivate(String old)throws Exception{
        Set<String> known=old.isEmpty()?Collections.emptySet():ancestors(old,new HashMap<>());
        Set<String> protectedFiles=new TreeSet<>();
        for(String id:ancestors(head(),new HashMap<>()))if(!known.contains(id)){
            for(String path:fileIds(id).keySet())if(WorkspaceFiles.privatePath(path))protectedFiles.add(path);
        }
        return protectedFiles;
    }
    void packForPush(OutputStream target,String old,String head)throws Exception{
        synchronized(LOCK){
            checkHead(head);
            if(!old.isEmpty()&&counts(old)[1]!=0)throw new IOException("Non-fast-forward push blocked. Pull or merge first.");
            Set<String> known=old.isEmpty()?Collections.emptySet():reachable(old,Collections.emptySet()).keySet();
            Map<String,Integer> outgoing=reachable(head,known);
            outgoing.keySet().removeAll(known);
            writePack(target,outgoing);
        }
    }
    void track(String repoId,String branch,String tip)throws IOException{
        if(!repoId.matches("[0-9]+"))throw new IOException("Invalid GitHub repository ID.");
        String ref="refs/remotes/github-"+repoId+"/"+validBranch(branch);
        if(tip.isEmpty())Files.deleteIfExists(root.resolve(ref));else update(ref,tip);
    }
    void fastForward(String expected,String next,String name)throws Exception{
        synchronized(LOCK){
            checkHead(expected);validBranch(name);
            if(expected.isEmpty())setBranch(name);
            else if(!branch().equals(name)||counts(next)[0]!=0)throw new IOException("Pull needs a fast-forward. Review divergent history first.");
            if(!next.isEmpty())update(HEADS+name,next);
        }
    }
    private void writePack(OutputStream target,Map<String,Integer> objects)throws Exception{
            MessageDigest checksum=MessageDigest.getInstance("SHA-1");
            DataOutputStream out=new DataOutputStream(new DigestOutputStream(target,checksum));
            out.writeBytes("PACK"); out.writeInt(2); out.writeInt(objects.size());
            Deflater compressor=new Deflater();
            try {
                for (Map.Entry<String,Integer> item:objects.entrySet())
                    packObject(out,compressor,item.getKey(),item.getValue());
            } finally { compressor.end(); }
            out.flush();
            target.write(checksum.digest());
            target.flush();
    }

    byte[] bundle() throws Exception {
        Path file=Files.createTempFile(root,".export-",".bundle");
        try {
            try (OutputStream stream=Files.newOutputStream(file)) { writeBundle(stream); }
            if (Files.size(file)>32*1024*1024) throw new IOException("Use streaming export for bundles over 32 MiB.");
            return Files.readAllBytes(file);
        } finally { Files.deleteIfExists(file); }
    }
}
