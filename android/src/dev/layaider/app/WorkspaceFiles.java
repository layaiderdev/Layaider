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
                    || s.equals("master.v1") || s.equals("git_auth.json") || s.equals("aider.env") || s.equals("layaider-credentials")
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

/** Git working-tree exclusions scoped to the directory containing each .gitignore. */
final class PhoneIgnore {
    private final Map<String,List<Rule>> byDirectory=new HashMap<>();
    private final Map<String,String> directories=new HashMap<>();

    PhoneIgnore(Map<String,byte[]> files) throws IOException {
        for(Map.Entry<String,byte[]> file:files.entrySet()){
            String path=file.getKey();
            if(!path.equals(".gitignore")&&!path.endsWith("/.gitignore"))continue;
            if(file.getValue().length>1024*1024)throw new IOException("Ignore file exceeds 1 MiB: "+path);
            // Match UTF-8 filenames bytewise, as native Git does.
            String rules=new String(file.getValue(),StandardCharsets.ISO_8859_1);
            if(rules.startsWith("\u00ef\u00bb\u00bf"))rules=rules.substring(3);
            List<Rule> list=new ArrayList<>();
            byDirectory.put(path.substring(0,path.length()-10),list);
            int number=0;
            for(String raw:rules.split("\n")){
                number++;
                String line=raw.endsWith("\r")?raw.substring(0,raw.length()-1):raw;
                int end=line.length();
                while(end>0&&line.charAt(end-1)==' '){
                    int slash=end-1;
                    while(slash>0&&line.charAt(slash-1)=='\\')slash--;
                    if((end-1-slash)%2!=0)break;
                    end--;
                }
                line=line.substring(0,end);
                if(line.isEmpty()||line.startsWith("#")||line.equals("!"))continue;
                list.add(new Rule(line,path+" · line "+number));
            }
        }
    }

    String reason(String path,Set<String> tracked){
        if(WorkspaceFiles.privatePath(path))return "Layaider private or generated file";
        return tracked.contains(path)?"":match(path,false);
    }

    private String match(String path,boolean directory){
        if(directory&&directories.containsKey(path))return directories.get(path);
        int split=path.lastIndexOf('/');
        String reason=split<0?"":match(path.substring(0,split),true);
        // An excluded parent cannot be reopened by a rule inside it.
        if(reason.isEmpty()){
            int offset=0;
            while(true){
                List<Rule> rules=byDirectory.get(path.substring(0,offset));
                if(rules!=null){
                    String relative=new String(path.substring(offset).getBytes(StandardCharsets.UTF_8),StandardCharsets.ISO_8859_1);
                    String[] components=relative.split("/");
                    for(Rule rule:rules)if(rule.matches(components,directory))reason=rule.reason;
                }
                int slash=path.indexOf('/',offset);
                if(slash<0)break;
                offset=slash+1;
            }
        }
        if(directory)directories.put(path,reason);
        return reason;
    }

    private static final class Rule {
        final String reason;
        final boolean folder,basename;
        final String[] parts;
        final List<List<String>> tokens=new ArrayList<>();
        Rule(String pattern,String source){
            reason=pattern.startsWith("!")?"":source;
            if(reason.isEmpty())pattern=pattern.substring(1);
            folder=pattern.endsWith("/");
            if(folder)pattern=pattern.substring(0,pattern.length()-1);
            basename=pattern.indexOf('/')<0;
            if(pattern.startsWith("/"))pattern=pattern.substring(1);
            parts=pattern.split("/",-1);
            for(String part:parts)tokens.add(tokenize(part));
        }
        boolean matches(String[] path,boolean dir){
            if(folder&&!dir)return false;
            if(basename)return component(tokens.get(0),path[path.length-1]);
            boolean[] seen=new boolean[path.length+1];
            seen[0]=true;
            for(int i=0;i<parts.length;i++){
                boolean[] next=new boolean[seen.length];
                if(parts[i].equals("**")){
                    for(int j=0;j<seen.length;j++)
                        next[j]=(i+1<parts.length&&seen[j])||(j>0&&(next[j-1]||seen[j-1]));
                }else{
                    for(int j=0;j<path.length;j++)if(seen[j])next[j+1]=component(tokens.get(i),path[j]);
                }
                seen=next;
            }
            return seen[path.length];
        }
    }

    private static List<String> tokenize(String part){
        List<String> list=new ArrayList<>();
        for(int i=0;i<part.length();){
            int start=i++;
            char c=part.charAt(start);
            if(c=='\\'&&i<part.length())i++;
            if(c=='['){
                int j=i;
                if(j<part.length()&&"!^".indexOf(part.charAt(j))>=0)j++;
                if(j<part.length()&&part.charAt(j)==']')j++;
                while(j<part.length()&&part.charAt(j)!=']'){
                    if(part.startsWith("[:",j)&&part.indexOf(":]",j+2)>=0)j=part.indexOf(":]",j+2)+2;
                    else if(part.charAt(j++)=='\\'&&j<part.length())j++;
                }
                if(j<part.length())i=j+1;
            }
            String token=part.substring(start,i);
            if(!token.equals("*")||list.isEmpty()||!list.get(list.size()-1).equals("*"))list.add(token);
        }
        return list;
    }

    // Iterative star backtracking stays bounded by pattern length times filename length.
    private static boolean component(List<String> tokens,String name){
        int i=0,j=0,star=-1,retry=0;
        while(j<name.length()){
            if(i<tokens.size()&&tokens.get(i).equals("*")){star=i++;retry=j;}
            else if(i<tokens.size()&&one(tokens.get(i),name.charAt(j))){i++;j++;}
            else if(star>=0){i=star+1;j=++retry;}
            else return false;
        }
        while(i<tokens.size()&&tokens.get(i).equals("*"))i++;
        return i==tokens.size();
    }
    private static boolean one(String token,char c){
        if(token.equals("?"))return true;
        if(token.charAt(0)=='\\')return token.length()==2&&c==token.charAt(1);
        if(token.charAt(0)!='[')return token.length()==1&&token.charAt(0)==c;
        if(token.length()<3)return false;
        boolean inverted="!^".indexOf(token.charAt(1))>=0,found=false;
        for(int i=inverted?2:1;i<token.length()-1;){
            if(token.startsWith("[:",i)){
                int end=token.indexOf(":]",i+2);
                if(end>i){
                    String group=token.substring(i+2,end);
                    if(!Arrays.asList("alnum","alpha","blank","cntrl","digit","graph","lower","print","punct","space","upper","xdigit").contains(group))return false;
                    found|=String.valueOf(c).matches("\\p{"+(group.equals("xdigit")?"XDigit":Character.toUpperCase(group.charAt(0))+group.substring(1))+"}");
                    i=end+2;continue;
                }
            }
            char lo=token.charAt(i++);
            if(lo=='\\'&&i<token.length()-1)lo=token.charAt(i++);
            char hi=lo;
            if(i+1<token.length()-1&&token.charAt(i)=='-'){
                i++;hi=token.charAt(i++);
                if(hi=='\\'&&i<token.length()-1)hi=token.charAt(i++);
            }
            found|=c>=lo&&c<=hi;
        }
        return found!=inverted;
    }
}
