package dev.layaider.app;

import android.content.Intent;
import android.content.SharedPreferences;
import android.net.Uri;
import android.provider.DocumentsContract;
import java.io.*;
import java.nio.charset.StandardCharsets;
import java.security.MessageDigest;
import java.util.*;
import java.util.concurrent.*;
import org.json.*;

/** Only the packaged Harbour client can use this dispatcher. No paths are accepted as device paths. */
final class WorkspaceBridge {
    interface Reply { void ok(Object value); void error(String message); }
    private interface Job { Object run() throws Exception; }
    private final MainActivity app;
    private final SharedPreferences settings;
    private static final ExecutorService disk=Executors.newSingleThreadExecutor();
    private final ExecutorService reads=Executors.newSingleThreadExecutor();
    private static final int PICK=376;
    private Reply pending;
    private String kind;
    private JSONObject params;
    private volatile boolean closed;
    private Plan plan;
    private final ConnectionVault accounts;

    WorkspaceBridge(MainActivity a){app=a;accounts=new ConnectionVault(a);settings=a.getSharedPreferences("workspace",0);}
    void close(){closed=true;pending=null;params=null;plan=null;reads.shutdownNow();disk.execute(()->{try{cancelBundle();}catch(IOException ignored){}});}
    private void async(ExecutorService thread,Reply callback,Job task){
        thread.execute(()->{
            if(closed) return;
            try{ Object value=task.run(); if(!closed) callback.ok(value); }
            catch(Exception e){
                if(closed) return;
                String m=e.getMessage();
                if(e instanceof SecurityException) m="Folder permission changed. Choose your workspace again.";
                if(e instanceof JSONException) m="Unexpected response. Refresh the workspace or check the server version.";
                if(e instanceof java.net.SocketTimeoutException) m="Request timed out. Refresh before retrying.";
                if(m==null||m.isEmpty()) m="Unable to complete this operation.";
                callback.error(m.substring(0,Math.min(1200,m.length())));
            }
        });
    }
    void request(String op,JSONObject a,Reply reply){
        if("pick".equals(op)){
            if(pending!=null){reply.error("Finish the current file selection first.");return;}
            kind=a.optString("kind","");
            Intent i;
            if(kind.matches("standard|direct|folder")){
                i=new Intent(Intent.ACTION_OPEN_DOCUMENT_TREE);
                if(kind.equals("standard")) i.putExtra(DocumentsContract.EXTRA_INITIAL_URI,
                    DocumentsContract.buildDocumentUri("com.android.externalstorage.documents","primary:Documents"));
                if(!kind.equals("folder")) i.addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION|Intent.FLAG_GRANT_WRITE_URI_PERMISSION
                    |Intent.FLAG_GRANT_PERSISTABLE_URI_PERMISSION|Intent.FLAG_GRANT_PREFIX_URI_PERMISSION);
            } else if(kind.matches("zip|readJSON|openBundle")){
                i=new Intent(Intent.ACTION_OPEN_DOCUMENT).setType("*/*").addCategory(Intent.CATEGORY_OPENABLE);
            } else if(kind.matches("export|bundle|saveJSON")){
                String name=a.optString("name","Layaider").replaceAll("[^a-zA-Z0-9 _.-]","_");
                String ext=kind.equals("bundle")?".bundle":kind.equals("export")?".zip":".json";
                i=new Intent(Intent.ACTION_CREATE_DOCUMENT).setType(kind.equals("saveJSON")?"application/json":
                    kind.equals("export")?"application/zip":"application/octet-stream")
                    .addCategory(Intent.CATEGORY_OPENABLE).putExtra(Intent.EXTRA_TITLE,name+ext);
            } else {reply.error("Unknown picker.");return;}
            pending=reply;params=a;
            try{app.startActivityForResult(i,PICK);}
            catch(RuntimeException e){pending=null;params=null;reply.error("Android Files is unavailable.");}
            return;
        }
        if("vaultExport".equals(op)){
            final String id=a.optString("account");
            try{
                String login=accounts.profile(id).getString("login");
                new android.app.AlertDialog.Builder(app).setTitle("Back up @"+login+"?")
                    .setMessage("Allow this Layaider workspace to encrypt the saved GitHub token into your signed-in account vault? Only approve your own request.")
                    .setNegativeButton("Cancel",(dialog,which)->reply.error("Cancelled."))
                    .setOnCancelListener(dialog->reply.error("Cancelled."))
                    .setPositiveButton("Encrypt token",(dialog,which)->async(disk,reply,()->accounts.exportVerified(id,login))).show();
            }catch(Exception e){reply.error("Choose a saved account.");}
            return;
        }
        boolean background="api".equals(op)&&!a.has("body")&&Arrays.asList("ping","repos","status").contains(a.optString("path",""));
        async(background?reads:disk,reply,()->handle(op,a));
    }
    void activityResult(int request,int result,Intent data){
        if(request!=PICK||pending==null) return;
        Reply cb=pending; String k=kind; JSONObject a=params;
        pending=null;params=null;
        if(result!=MainActivity.RESULT_OK||data==null||data.getData()==null){cb.error("Cancelled");return;}
        Uri uri=data.getData();
        if(!"content".equals(uri.getScheme())){cb.error("Select a document in Android Files.");return;}
        async(disk,cb,()->{
            if(k.equals("direct")||k.equals("standard")){
                int flags=Intent.FLAG_GRANT_READ_URI_PERMISSION|Intent.FLAG_GRANT_WRITE_URI_PERMISSION;
                if((data.getFlags()&flags)!=flags) throw new IOException("Choose a writable directory.");
                RepoFolder folder=new RepoFolder(app.getContentResolver(),uri,k.equals("standard"));
                app.getContentResolver().takePersistableUriPermission(uri,flags);
                String old=settings.getString("tree","");
                settings.edit().putString("tree",uri.toString()).putString("root",folder.id()).putString("label",folder.label()).apply();
                if(!old.isEmpty()&&!old.equals(uri.toString())) try {
                    app.getContentResolver().releasePersistableUriPermission(Uri.parse(old),flags);
                } catch(SecurityException alreadyExpired) { /* Old grant expired. */ }
                plan=null;
                return directory();
            }
            if(k.equals("readJSON")){
                try(InputStream in=app.getContentResolver().openInputStream(uri)){
                    return new JSONObject(ServiceLink.readText(in,512*1024));
                }
            }
            if(k.equals("saveJSON")){
                byte[] content=a.getJSONObject("document").toString(2).getBytes(StandardCharsets.UTF_8);
                if(content.length>512*1024) throw new IOException("Backup exceeds 512 KiB.");
                try(OutputStream out=app.getContentResolver().openOutputStream(uri,"wt")){out.write(content);}
                return true;
            }
            RepoFolder root=root(a);
            String name=a.optString("project","");
            if(k.equals("openBundle"))return previewBundle(a,uri);
            if(k.equals("zip")||k.equals("folder")){
                Map<String,byte[]> input=k.equals("zip")?WorkspaceFiles.unzip(app.getContentResolver().openInputStream(uri)):
                        new RepoFolder(app.getContentResolver(),uri).read("");
                if(input.isEmpty()) throw new IOException("There are no files to import.");
                Plan p=prepare(a,name,input,"import");
                p.wrapper=k.equals("zip")?WorkspaceFiles.wrapper(input):"";
                plan=p;
                return p.describe();
            }
            name=WorkspaceFiles.projectName(name);
            if(k.equals("bundle")){
                PhoneGit git=git(a,name);
                if(git.head().isEmpty()) throw new IOException("Create a commit first.");
                try(OutputStream out=app.getContentResolver().openOutputStream(uri,"wt")){git.writeBundle(out);}
            }else{
                Map<String,byte[]> current=root.read(name);
                checkFiles(a,current);
                WorkspaceFiles.export(name,current,app.getContentResolver().openOutputStream(uri,"wt"));
            }
            return true;
        });
    }

    private String key(){return settings.getString("tree","")+"|"+settings.getString("root","")+"|";}
    private static String hash(String text) throws Exception {
        return Base64.getUrlEncoder().withoutPadding().encodeToString(
            MessageDigest.getInstance("SHA-256").digest(text.getBytes(StandardCharsets.UTF_8)));
    }
    private String workspace() throws Exception {return hash(key());}
    private RepoFolder root(JSONObject a) throws Exception {
        if(settings.getString("tree","").isEmpty()) throw new IOException("Choose a repository folder first.");
        if(!workspace().equals(a.getString("workspace"))) throw new IOException("Workspace changed. Refresh repositories.");
        return new RepoFolder(app.getContentResolver(),Uri.parse(settings.getString("tree","")),settings.getString("root",""));
    }
    private JSONObject directory() throws Exception {
        JSONObject value=new JSONObject().put("workspace",workspace()).put("label",settings.getString("label","")).put("folders",new JSONArray());
        if(!settings.getString("tree","").isEmpty()) value.put("folders",new JSONArray(visible(root(value))));
        return value;
    }
    private File stagedHistory;
    private String bundleWorkspace="",bundleToken="";
    private long bundleTimeout;
    private void cancelBundle()throws IOException{
        if(stagedHistory!=null)erasePrivate(stagedHistory);
        stagedHistory=null;bundleToken="";
    }
    private JSONObject previewBundle(JSONObject a,Uri uri)throws Exception{
        cancelBundle();
        File temp=java.nio.file.Files.createTempDirectory(app.getCacheDir().toPath(),"git-review-").toFile();
        try(InputStream in=app.getContentResolver().openInputStream(uri)){
            PhoneGit g=new PhoneGit(temp);
            g.importBundle(in);
            Map<String,byte[]> files=g.tree("HEAD");
            WorkspaceFiles.validateAll(files);
            if(safe(files).size()!=files.size())throw new IOException("Protected files at the tip. Review this bundle on a server.");
            bundleToken=UUID.randomUUID().toString();
            bundleWorkspace=a.getString("workspace");
            bundleTimeout=android.os.SystemClock.elapsedRealtime()+600000;
            JSONObject result=new JSONObject().put("ticket",bundleToken).put("branch",g.branch())
                .put("branches",new JSONArray(g.branches())).put("head",g.head()).put("stashes",g.stashes().size())
                .put("files",files.size()).put("bytes",bytes(files));
            stagedHistory=temp;
            return result;
        }finally{if(stagedHistory==null)erasePrivate(temp);}
    }
    private Object restoreBundle(JSONObject a,RepoFolder repo)throws Exception{
        if(stagedHistory==null||!bundleToken.equals(a.getString("ticket"))||!workspace().equals(bundleWorkspace)
                ||android.os.SystemClock.elapsedRealtime()>bundleTimeout)throw new IOException("Review this Git bundle again.");
        String name=WorkspaceFiles.projectName(a.getString("name"));
        PhoneGit g=new PhoneGit(stagedHistory);
        Map<String,byte[]> files=g.tree("HEAD");
        if(!g.head().equals(a.getString("head"))||safe(files).size()!=files.size())throw new IOException("Review this bundle again.");
        File target=history(a,name);
        if(target.exists()||snapshotDir(a,name).exists())throw new IOException("Previous history exists. Choose a new name.");
        for(String k:settings.getAll().keySet())if(k.startsWith(key()+name+"|"))
            throw new IOException("This name has existing settings. Choose a new name.");
        java.nio.file.Files.createDirectories(target.getParentFile().toPath());
        java.nio.file.Files.move(stagedHistory.toPath(),target.toPath());
        try{repo.create(name,files);}
        catch(Exception failure){
            java.nio.file.Files.move(target.toPath(),stagedHistory.toPath());throw failure;
        }
        stagedHistory=null;bundleToken="";gitTicket=null;plan=null;
        return name;
    }
    // Per-root records keep detached history out of new copies with the same name.
    private String generation(String id){return settings.getString("generation:"+id,id);}
    private String recordsKey() throws Exception {return "removed:"+workspace();}
    private JSONObject records() throws Exception {return new JSONObject(settings.getString(recordsKey(),"{}"));}
    private List<String> visible(RepoFolder root) throws Exception {
        List<String> list=root.folders();
        JSONObject saved=records();
        for(Iterator<String> it=saved.keys();it.hasNext();){
            JSONObject r=saved.getJSONObject(it.next());
            if("forget".equals(r.getString("kind")))list.remove(r.getString("path"));
            if("archive".equals(r.getString("kind")))list.remove(r.getString("parked"));
        }
        return list;
    }
    private static void erasePrivate(File dir)throws IOException{
        if(!dir.exists())return;
        if(java.nio.file.Files.isSymbolicLink(dir.toPath()))throw new IOException("Unexpected link in recovery.");
        if(dir.isDirectory()){
            File[] children=dir.listFiles();
            if(children==null)throw new IOException("Recovery store unavailable.");
            for(File file:children)erasePrivate(file);
        }
        java.nio.file.Files.delete(dir.toPath());
    }
    private String copyTicket="",copySignature="";
    private long expires;
    private String issue(String signature){
        expires=android.os.SystemClock.elapsedRealtime()+300000;
        copySignature=signature;
        return copyTicket=UUID.randomUUID().toString();
    }
    private void checkTicket(JSONObject a,String signature)throws Exception{
        if(copyTicket.isEmpty()||!copyTicket.equals(a.optString("ticket"))||!copySignature.equals(signature)
                ||android.os.SystemClock.elapsedRealtime()>expires)throw new IOException("Copy changed or review expired. Review again.");
        copyTicket="";plan=null;gitTicket=null;
    }
    private JSONObject lifecycle(JSONObject a,RepoFolder repo)throws Exception{
        String op=a.getString("operation"),id=a.optString("id","");
        JSONObject store=records(),ok=new JSONObject().put("ok",true);
        if("list".equals(op)){
            JSONArray rows=new JSONArray();
            for(Iterator<String> i=store.keys();i.hasNext();){
                String k=i.next();JSONObject r=store.getJSONObject(k);
                rows.put(new JSONObject().put("id",k).put("kind",r.getString("kind"))
                        .put("time",r.getLong("time")).put("path",r.getString("path")));
            }
            return ok.put("items",rows);
        }
        SharedPreferences.Editor edit=settings.edit();
        if(op.matches("inspect|restore|purge")){
            JSONObject r=store.getJSONObject(id);
            String name=r.getString("path"),kind=r.getString("kind"),old=r.getString("old");
            String original=r.optString("parked",name);
            boolean full=kind.equals("archive");
            String sig=hash(workspace()+id+kind+old+(full?repo.folderID(original)+stamp(repo.checkedCopy(original)):""));
            if(op.equals("inspect"))return ok.put("path",name).put("kind",kind).put("ticket",issue(sig));
            checkTicket(a,sig);
            File current=history(a,name);
            if(op.equals("purge")){
                if(kind.equals("forget")||!a.optString("confirm").equals(name)||old.equals(current.getName()))
                    throw new IOException("Review the folder name and try again.");
                if(full)repo.purge(original);
                erasePrivate(new File(new File(app.getFilesDir(),"history"),old));
                erasePrivate(new File(new File(app.getFilesDir(),"snapshots"),old));
            }else{
                if(!full&&!repo.folderID(name).equals(r.getString("folder")))throw new IOException("The original folder changed.");
                if(!kind.equals("forget")){
                    if(!current.getName().equals(r.getString("next"))||
                        (current.exists()&&!new PhoneGit(current).head().isEmpty())||snapshotDir(a,name).exists())
                        throw new IOException("A new history or backup already exists. It has been preserved.");
                    String prefix=key()+name+"|";
                    for(String k:settings.getAll().keySet())if(k.startsWith(prefix))
                        throw new IOException("This folder has new settings. Keep both copies separate.");
                    JSONObject saved=r.getJSONObject("settings");
                    for(Iterator<String> it=saved.keys();it.hasNext();){
                        String k=it.next();Object v=saved.get(k);
                        if(v instanceof Boolean)edit.putBoolean(k,(Boolean)v);
                        else edit.putString(k,(String)v);
                    }
                    edit.putString("generation:"+baseId(name),old);
                    if(full)repo.rename(original,name);
                }
            }
            store.remove(id);
            if(!edit.putString(recordsKey(),store.toString()).commit())throw new IOException("Check storage. Could not save recovery settings.");
            return ok;
        }
        String name=WorkspaceFiles.projectName(a.getString("path"));
        if(!visible(repo).contains(name))throw new IOException("Select the original phone folder.");
        if(repo.hasGit(name))throw new IOException("This folder has a separate .git directory. Manage it from its server.");
        Map<String,byte[]> files=repo.read(name);
        PhoneGit g=git(a,name);
        JSONObject info=summary(a,name,files);
        String prefix=key()+name+"|",folder=repo.folderID(name);
        Map<String,Object> prefs=new TreeMap<>();
        for(Map.Entry<String,?> e:settings.getAll().entrySet())if(e.getKey().startsWith(prefix))prefs.put(e.getKey(),e.getValue());
        String sig=hash(workspace()+"|"+folder+"|"+name+"|"+stamp(files)+"|"+g.copyState()+"|"+prefs);
        if(op.equals("review"))return ok.put("ticket",issue(sig)).put("path",name).put("branch",g.branch())
                .put("branches",g.branches().size()).put("stashes",g.stashes().size())
                .put("pending",info.getJSONArray("changes").length()).put("ignored",info.getJSONArray("ignored").length())
                .put("outgoing",info.optInt("ahead",-1)).put("head",g.head()).put("canMove",repo.canPark(name));
        if(!op.matches("forget|archive|deinit"))throw new IOException("Unknown copy action.");
        checkTicket(a,sig);
        id=UUID.randomUUID().toString();
        String next=UUID.randomUUID().toString();
        JSONObject record=new JSONObject().put("old",history(a,name).getName()).put("path",name).put("folder",folder)
                .put("kind",op).put("time",System.currentTimeMillis()).put("next",next);
        if(!op.equals("forget")){
            record.put("settings",new JSONObject(prefs));
            for(String k:prefs.keySet())edit.remove(k);
            edit.putString("generation:"+baseId(name),next);
        }
        if(op.equals("archive")){
            if(!repo.canPark(name)||!stamp(repo.checkedCopy(name)).equals(stamp(files)))throw new IOException("Review the original folder.");
            String parked="Layaider-removed-"+id;
            repo.rename(name,parked);
            record.put("parked",parked);
        }
        store.put(id,record);
        if(!edit.putString(recordsKey(),store.toString()).commit())throw new IOException("Check storage. Could not save recovery settings.");
        return ok;
    }

    private String baseId(String project) throws Exception {
        return hash(Uri.parse(settings.getString("tree","")).getAuthority()+"|"+settings.getString("root","")+"|"+WorkspaceFiles.projectName(project));
    }
    private File history(JSONObject a,String project) throws Exception {
        if(!workspace().equals(a.getString("workspace"))) throw new IOException("The workspace changed.");
        String id=generation(baseId(project));
        return new File(new File(app.getFilesDir(),"history"),id);
    }
    private PhoneGit git(JSONObject a,String project) throws Exception {
        return new PhoneGit(history(a,project));
    }
    private void newProject(JSONObject a,RepoFolder root,String name,Map<String,byte[]> files) throws Exception {
        File folder=history(a,name);
        if(folder.exists()&&!new PhoneGit(folder).head().isEmpty())
            throw new IOException("A prior phone history exists under this name. Use a new name or restore the original folder.");
        root.create(name,files);
    }
    private static Map<String,byte[]> safe(Map<String,byte[]> input){
        Map<String,byte[]> filtered=new TreeMap<>();
        for(String path:input.keySet()) if(!WorkspaceFiles.privatePath(path)) filtered.put(path,input.get(path));
        return filtered;
    }
    private static String stamp(Map<String,byte[]> files) throws Exception {
        StringBuilder b=new StringBuilder();
        for(String path:new TreeSet<>(files.keySet())) b.append(path).append('\0').append(Hub.blob(files.get(path))).append('\n');
        return hash(b.toString());
    }
    private static void checkFiles(JSONObject a,Map<String,byte[]> files) throws Exception {
        if(!stamp(files).equals(a.getString("revision"))) throw new IOException("Local files changed. Refresh and review again.");
    }
    private static long bytes(Map<String,byte[]> files){
        long n=0;for(byte[] value:files.values())n+=value.length;return n;
    }

    private static JSONObject checkChange(String path,int previous,byte[] data) throws Exception {
        int size=data==null?-1:data.length;
        JSONObject out=new JSONObject().put("prior",previous);
        String ext=path.substring(path.lastIndexOf('.')+1).toLowerCase(Locale.ROOT);
        boolean source=ext.matches("js|mjs|cjs|jsx|tsx|ts|py|java|kt|css|html|htm|vue|svelte|rs|go|c|cpp|h|cs|php|rb|swift|sh|sql|ps1|xml|json|yaml|yml");
        String text=null,kind="";
        if(data!=null&&size<=2*1024*1024){
            String value=new String(data,StandardCharsets.UTF_8);
            if(value.indexOf(0)<0)text=value;
        }
        int lines=0;
        if(text!=null){
            for(String line:text.split("\\r\\n?|\\n"))if(!line.trim().isEmpty())lines++;
        }
        if(data==null)kind="removed";
        else if(previous>0&&(size==0||text!=null&&text.trim().isEmpty()))kind="empty";
        else if(text!=null&&text.contains("<<<<<<< ")&&(text.contains("=======")||text.contains(">>>>>>> ")))kind="conflict";
        else if(source&&text!=null&&text.length()<1024&&lines<=8
            &&text.matches("(?is).*\\b(remaining code|remaining functionality|rest of (the )?(code|file)|placeholder|implementation omitted|code omitted|unchanged|todo|stub|notimplementederror)\\b.*")
            &&(text.replaceAll("(?s)/\\*.*?\\*/|<!--.*?-->|(?m:^\\s*(?://|#|--)[^\\n]*)","").trim().isEmpty()
                ||previous>size*3&&lines<=3))kind="placeholder";
        else if(previous>size*5L)kind="loss";
        else if(text!=null&&lines<=2&&text.trim().length()>=350&&ext.matches("js|mjs|cjs|css|json|svg|html|xml"))kind="compact";
        else if(source&&text!=null&&lines<=2&&text.trim().length()<120&&(previous<0||previous>size))kind="short";
        if(data!=null&&text==null)out.put("limited",true);
        if(!kind.isEmpty()){
            out.put("issue",kind).put("version",kind+"-"+(data==null?"missing-"+previous:Hub.blob(data)));
            if(text!=null)out.put("lines",lines).put("chars",text.length());
        }
        return out;
    }

    private static String preview(byte[] data){
        if(data==null)return null;
        String text=new String(data,0,Math.min(data.length,96000),StandardCharsets.UTF_8);
        return text.indexOf(0)<0?text:null;
    }

    private static void verifyIntegrity(JSONObject a,Map<String,byte[]> from,Map<String,byte[]> next,
                                        Hub.Snapshot remote,String expected) throws Exception {
        long before=remote==null?bytes(from):remote.totalBytes(),after=before;
        int removed=0;boolean critical=false;
        JSONArray paths=a.getJSONArray("paths");
        Set<String> seen=new HashSet<>();
        for(int i=0;i<paths.length();i++){
            String path=paths.getString(i);
            if(!seen.add(path))continue;
            int prior=remote!=null?remote.sizeOf(path):from.containsKey(path)?from.get(path).length:-1;
            byte[] data=next.get(path);
            after+=(data==null?0:data.length)-Math.max(0,prior);
            if(data==null&&prior>=0)removed++;
            if(checkChange(path,prior,data).optString("issue","").matches("empty|conflict|placeholder"))critical=true;
        }
        if(removed>=5||(removed>=3&&removed*4>=from.size())||(before>=4096&&after*10<=before*6))critical=true;
        if(critical&&!expected.equals(a.optString("integrityConfirm","")))
            throw new IOException("Review and confirm critical changes before continuing.");
    }


    private static JSONArray changes(Map<String,byte[]> from,Map<String,byte[]> to,boolean deletes) throws Exception {
        Set<String> keys=new TreeSet<>(to.keySet());
        if(deletes) keys.addAll(from.keySet());
        JSONArray result=new JSONArray();
        for(String k:keys) if(!Arrays.equals(to.get(k),from.get(k)))
            result.put(new JSONObject().put("path",k).put("kind",!from.containsKey(k)?"Add":!to.containsKey(k)?"Remove":"Replace")
                    .put("size",to.containsKey(k)?to.get(k).length:0));
        return result;
    }
    private File snapshotDir(JSONObject args,String name)throws Exception{
        return new File(new File(app.getFilesDir(),"snapshots"),history(args,name).getName());
    }
    private Map<String,byte[]> readSnapshot(File dir,String id)throws Exception{
        if(!id.matches("[0-9]{13}-[a-f0-9]{8}"))throw new IOException("Invalid recovery snapshot.");
        return WorkspaceFiles.strip(WorkspaceFiles.unzip(new FileInputStream(new File(dir,id+".zip"))),"snapshot/");
    }
    private String saveSnapshot(File dir,Map<String,byte[]> files)throws Exception{
        if(files.isEmpty())throw new IOException("No eligible files to back up.");
        if(!dir.isDirectory()&&!dir.mkdirs())throw new IOException("Cannot create snapshot storage.");
        String id=System.currentTimeMillis()+"-"+UUID.randomUUID().toString().substring(0,8);
        File f=new File(dir,id+".zip");
        try{
            WorkspaceFiles.export("snapshot",files,new FileOutputStream(f));
            if(!WorkspaceFiles.equal(files,readSnapshot(dir,id)))throw new IOException("Backup did not verify.");
        }catch(Exception error){f.delete();throw error;}
        return id;
    }
    private Map<String,byte[]> source(String id,File dir,Map<String,byte[]> work,PhoneGit g)throws Exception{
        if("work".equals(id))return work;
        if(id.startsWith("backup/"))return readSnapshot(dir,id.substring(7));
        if(id.startsWith("stash/"))return safe(g.stashTree(id.substring(6)));
        if(!id.matches("[0-9a-f]{40}"))throw new IOException("Choose a phone revision.");
        return safe(g.tree(id));
    }
    private static String content(byte[] data){
        if(data==null)return "(absent)";
        int count=Math.min(data.length,96000);
        for(int i=0;i<count;i++)if(data[i]==0)return "Binary · "+data.length+" bytes";
        return new String(data,0,count,StandardCharsets.UTF_8)+(count<data.length?"\n… preview truncated":"");
    }
    private JSONObject controls(JSONObject a,String name,RepoFolder repo,Map<String,byte[]> all)throws Exception{
        PhoneGit g=git(a,name);
        File dir=snapshotDir(a,name);
        String task=a.getString("task");
        Map<String,byte[]> work=safe(all);
        String revision=hash(stamp(all)+"|"+g.head()+"|"+g.branch()+"|"+g.stashes());
        JSONObject result=new JSONObject().put("ok",true).put("revision",revision);
        if(task.equals("inventory")){
            JSONArray sources=new JSONArray().put(new JSONArray().put("work").put("Working files")), files=new JSONArray();
            String[] backups=dir.list();
            if(backups!=null){
                Arrays.sort(backups,Collections.reverseOrder());
                for(String file:backups)if(file.endsWith(".zip")){
                    String id=file.substring(0,file.length()-4);
                    sources.put(new JSONArray().put("backup/"+id).put("Backup · "+new Date(new File(dir,file).lastModified()).toString()));
                }
            }
            if(!g.head().isEmpty())sources.put(new JSONArray().put(g.head()).put("HEAD · "+g.branch()));
            for(String branch:g.branches())sources.put(new JSONArray().put(g.resolve(branch)).put("Branch · "+branch));
            for(String stash:g.stashes())sources.put(new JSONArray().put("stash/"+stash).put("Stash · "+stash));
            for(String[] row:g.history(100))sources.put(new JSONArray().put(row[0]).put(row[0].substring(0,9)+" · "+row[1]+" · "+row[2]+" · "+new Date(Long.parseLong(row[3])*1000)));
            PhoneIgnore rules=new PhoneIgnore(all);
            Map<String,byte[]> base=g.tree("HEAD");
            for(String path:work.keySet())files.put(new JSONObject().put("path",path).put("size",work.get(path).length)
                .put("status",rules.reason(path,base.keySet()).isEmpty()?
                    (!base.containsKey(path)?"New":Arrays.equals(base.get(path),work.get(path))?"Tracked":"Changed"):"Ignored"));
            return result.put("sources",sources).put("files",files);
        }
        if(!revision.equals(a.getString("revision")))throw new IOException("Project changed. Reopen repository tools.");
        if(task.equals("health")){
            for(String branch:g.branches())WorkspaceFiles.validateAll(g.tree(branch));
            for(String stash:g.stashes())WorkspaceFiles.validateAll(g.stashTree(stash));
            return result.put("message","Phone branch tips and stash files verified.");
        }
        if(task.equals("search")){
            JSONArray paths=new JSONArray();
            String word=a.getString("word").toLowerCase(Locale.ROOT);
            for(String k:work.keySet())if(new String(work.get(k),StandardCharsets.UTF_8).toLowerCase(Locale.ROOT).contains(word))paths.put(k);
            return result.put("paths",paths);
        }
        if(task.equals("branch")){
            g.branchAt(a.getString("name"),a.getString("left"),g.head());
            return result.put("message","Local branch created. Working files unchanged.");
        }
        if(task.equals("forget")){
            String ref=a.getString("left");
            if(!ref.startsWith("backup/"))throw new IOException("Select a backup.");
            readSnapshot(dir,ref.substring(7));
            if(!new File(dir,ref.substring(7)+".zip").delete())throw new IOException("Cannot remove this snapshot.");
            return result.put("message","Snapshot deleted.");
        }
        if(task.equals("backup"))return result.put("message","Verified working files snapshot · "+saveSnapshot(dir,work));
        Map<String,byte[]> left=source(a.optString("left","work"),dir,work,g),right=source(a.optString("right","work"),dir,work,g);
        if(task.equals("compare")){
            Set<String> keys=new TreeSet<>(left.keySet());keys.addAll(right.keySet());
            JSONArray rows=new JSONArray();
            for(String k:keys)rows.put(new JSONObject().put("path",k)
                .put("before",left.containsKey(k)?left.get(k).length:JSONObject.NULL)
                .put("after",right.containsKey(k)?right.get(k).length:JSONObject.NULL)
                .put("same",Arrays.equals(left.get(k),right.get(k))));
            return result.put("rows",rows);
        }
        if(task.equals("detail")){
            String path=a.getString("file");
            return result.put("before",content(left.get(path))).put("after",content(right.get(path)));
        }
        if(task.equals("drop")&&a.getString("left").startsWith("stash/")){
            saveSnapshot(dir,left);
            g.dropStash(a.getString("left").substring(6),g.head());
            return result.put("message","Stash removed after saving a file snapshot.");
        }
        Map<String,byte[]> next=new TreeMap<>(all);
        JSONArray paths=a.getJSONArray("paths");
        if(paths.length()==0)throw new IOException("Select files.");
        for(int i=0;i<paths.length();i++){
            String k=paths.getString(i);
            if(task.equals("restore")&&right==work&&left!=work&&left.containsKey(k)){
                WorkspaceFiles.validate(k);
                if(WorkspaceFiles.privatePath(k))throw new IOException("Protected file.");
                next.put(k,left.get(k));continue;
            }
            if(!work.containsKey(k)||!task.matches("move|copy|delete"))throw new IOException("Check the file selection.");
            if(!task.equals("delete")){
                String to=a.getString("to");
                if(paths.length()>1)to=to.replaceAll("/+$","")+"/"+k;
                WorkspaceFiles.validate(to);
                if(WorkspaceFiles.privatePath(to)||next.containsKey(to)||all.containsKey(to))throw new IOException("Choose an unused destination.");
                next.put(to,work.get(k));
            }
            if(!task.equals("copy"))next.remove(k);
        }
        WorkspaceFiles.validateAll(next);
        String saved=work.isEmpty()?"":saveSnapshot(dir,work);
        repo.checkout(name,all,next);
        return result.put("message","Working files updated."+(saved.isEmpty()?"":" Recovery snapshot · "+saved));
    }

    private JSONObject summary(JSONObject a,String name,Map<String,byte[]> files) throws Exception {
        PhoneGit g=git(a,name);
        Map<String,byte[]> base=g.tree("HEAD");
        PhoneIgnore rules=new PhoneIgnore(files);
        JSONArray normal=new JSONArray(),ignored=new JSONArray();
        JSONArray rows=changes(base,files,true);
        for(int i=0;i<rows.length();i++){
            JSONObject row=rows.getJSONObject(i);
            String path=row.getString("path");
            row.put("integrity",checkChange(path,base.containsKey(path)?base.get(path).length:-1,files.get(path)));
            String reason=rules.reason(path,base.keySet());
            if(reason.isEmpty())normal.put(row);
            else ignored.put(row.put("ignored",reason));
        }
        JSONObject value=new JSONObject().put("head",g.head()).put("branch",g.branch())
            .put("branches",new JSONArray(g.branches())).put("stashes",new JSONArray(g.stashes()))
            .put("priorCount",base.size()).put("priorBytes",bytes(base)).put("revision",stamp(files)).put("changes",normal).put("ignored",ignored);
        JSONArray items=new JSONArray(),log=new JSONArray();
        for(String path:files.keySet())items.put(new JSONObject().put("path",path).put("size",files.get(path).length)
                .put("tracked",base.containsKey(path)).put("excluded",!rules.reason(path,base.keySet()).isEmpty()));
        for(String[] row:g.history(50)) log.put(new JSONArray(Arrays.asList(row)));
        String prefix=key()+name+"|";
        if(settings.getBoolean(prefix+"tracked",false)){
            String binding=settings.getString(prefix+"upstream|"+settings.getString(prefix+"repoId","")+"|"+g.branch(),"");
            int split=binding.lastIndexOf('|');
            if(split>=0){
                String tip=binding.substring(split+1);
                int[] counts=g.counts(tip);
                value.put("upstream",binding.substring(0,split)).put("tip",tip).put("ahead",counts[0]).put("behind",counts[1]);
            }
        }
        return value.put("recovery",settings.getString(prefix+"recovery","")).put("files",items).put("history",log).put("remote",settings.getString(prefix+"repo",""))
            .put("account",settings.getString(prefix+"account","")).put("ref",settings.getString(prefix+"branch","")).put("last",settings.getString(prefix+"head",""));
    }
    private void remember(String name,Plan reviewed,String head){
        Hub.Snapshot remote=reviewed.remote;
        String prefix=key()+name+"|";
        if(settings.getBoolean(prefix+"tracked",false))return;
        settings.edit().putString(prefix+"account",reviewed.account).putString(prefix+"repo",remote.repo).putString(prefix+"branch",remote.branch)
            .putString(prefix+"head",head).apply();
    }
    // Only one reviewed Git operation may be outstanding. No tokens in tickets or preferences.
    private JSONObject gitTicket;
    private JSONObject linkState(String project)throws Exception {
        String k=key()+project+"|";
        return new JSONObject().put("project",project).put("account",settings.getString(k+"account",""))
            .put("remote",settings.getString(k+"repo","")).put("ref",settings.getString(k+"branch",""))
            .put("localBranch",settings.getString(k+"localBranch","")).put("tracked",settings.getBoolean(k+"tracked",false))
            .put("repoId",settings.getString(k+"repoId","")).put("last",settings.getString(k+"head",""));
    }
    private Object exchange(RepoFolder repo,JSONObject request,boolean apply)throws Exception{
        JSONObject a=request;
        if(apply){
            a=gitTicket;
            gitTicket=null;
            if(a==null||!a.getString("ticket").equals(request.getString("ticket"))||
                !a.getString("workspace").equals(workspace())||System.currentTimeMillis()>a.getLong("expires"))
                throw new IOException("Git review expired. Review again.");
        }else gitTicket=null;
        String action=a.getString("action"),project=WorkspaceFiles.projectName(a.getString("project"));
        if(!action.matches("clone|fetch|pull|merge|push|rebase|park|replace"))throw new IOException("Unknown Git operation.");
        boolean clone=action.equals("clone"),push=action.equals("push"),merge=action.equals("merge");
        boolean rebase=action.equals("rebase"),park=action.equals("park"),replace=action.equals("replace");
        boolean checkout=merge||rebase||park||replace||action.equals("pull");
        String source=a.optString("source",""),account=a.optString("account","");
        if(!source.isEmpty())source=WorkspaceFiles.projectName(source);
        boolean checkpoint=push&&a.optBoolean("checkpoint");
        if(checkpoint&&a.optString("ref","").isEmpty())throw new IOException("Enter the backup branch.");
        if(push&&account.isEmpty())throw new IOException("Select a GitHub connection to push.");
        if(clone){
            for(String name:repo.folders())if(name.equalsIgnoreCase(project))throw new IOException("Choose a new phone folder. Existing folders are never replaced.");
        }else if(repo.hasGit(project))throw new IOException("This folder contains a separate .git directory. Clone alongside it to avoid mixing histories.");
        PhoneGit g=git(a,project);
        String local=g.head(),branch=g.branch();
        if(clone&&!local.isEmpty())throw new IOException("Previous history found. Choose a new folder name.");
        Map<String,byte[]> files=clone?new TreeMap<>():repo.read(project);
        Map<String,byte[]> overlay=clone&&!source.isEmpty()?repo.read(source):new TreeMap<>();
        JSONObject link=linkState(project);
        String signature=hash(link.toString()+"|"+branch+"|"+local+"|"+stamp(files)+"|"+stamp(overlay));
        if(apply&&!signature.equals(a.getString("signature")))throw new IOException("Working copy or connection changed. Review again.");
        Hub hub=accounts.connect(a);
        Hub.Snapshot info=hub.gitInfo();
        if(!account.isEmpty()&&!accounts.profile(account).getString("login").equalsIgnoreCase(info.user))
            throw new IOException("GitHub login changed. Verify the connection.");
        if(info.repo.equalsIgnoreCase(link.getString("remote"))&&!link.getString("repoId").isEmpty()&&!info.repoId.equals(link.getString("repoId")))
            throw new IOException("This GitHub name now points to a different repository. Review and unlink the old target first.");
        if(checkpoint&&info.repoId.equals(link.optString("repoId"))&&info.branch.equals(link.optString("ref")))
            throw new IOException("Choose a separate backup branch or use Push commits.");
        GitWire wire=hub.wire();
        if(!clone&&settings.getBoolean(key()+project+"|tracked",false)&&
                !settings.getString(key()+project+"|repoId","").equals(info.repoId)&&!action.equals("fetch"))
            throw new IOException("Fetch and confirm the new repository before changing its files or publishing.");
        String tip=apply?wire.advertised(info.branch,false):wire.fetch(g,info.branch);
        if(apply&&(!info.repoId.equals(a.getString("repoId"))||!tip.equals(a.getString("tip"))||
                !info.branch.equals(a.getString("target"))||!info.user.equals(a.getString("login"))))
            throw new IOException("GitHub changed. Fetch and review again.");
        if(tip.isEmpty()&&!push&&!hub.inspect().head.isEmpty())throw new IOException("Branch changed. Fetch again."); // Prove empty repository rather than a mistyped branch.
        int[] count=g.counts(tip);
        if(push&&(local.isEmpty()||count[1]>0||local.equals(tip)))
            throw new IOException(local.isEmpty()?"Make a commit first.":local.equals(tip)?"Already up to date.":"Push blocked. Fetch and reconcile GitHub history first. Use a sibling clone for unrelated histories.");
        if(checkout&&(tip.isEmpty()||!replace&&count[1]==0))throw new IOException("No new remote commits to pull.");
        if(checkout&&count[0]>0&&!merge&&!rebase&&!replace)throw new IOException("Histories diverged. Review Safe rebase or Merge.");
        if(merge&&(count[2]==0||count[0]==0))throw new IOException("Merge needs divergent, related histories. Use Pull or clone alongside.");
        Map<String,byte[]> base=g.tree("HEAD"),remote=tip.isEmpty()?new TreeMap<>():g.tree(tip);
        String target=tip;
        if(rebase){
            if(count[0]>0&&count[2]==0)throw new IOException("Unrelated history. Clone alongside.");
            target=apply?a.getString("rebased"):g.rebasePreview(tip,local,a.optString("author",""),a.optString("email",""));
        }
        Map<String,byte[]> next=merge?g.combine(g.mergeBase(local,tip),local,tip):rebase?g.tree(target):new TreeMap<>(remote);
        if((checkout||clone)&&safe(next).size()!=next.size())throw new IOException("Checkout includes protected paths. Inspect this repository using server Git.");
        Map<String,byte[]> pending=new TreeMap<>(files),excluded=new TreeMap<>();
        boolean dirty=false;
        if(checkout){
            PhoneIgnore ignore=new PhoneIgnore(files);
            for(String path:files.keySet())if(!base.containsKey(path)&&!ignore.reason(path,base.keySet()).isEmpty()){
                if(next.containsKey(path))throw new IOException("Move the ignored file first: "+path);
                excluded.put(path,pending.remove(path));
            }
            dirty=!WorkspaceFiles.equal(base,pending);
            if(dirty&&safe(pending).size()!=pending.size())throw new IOException("Review protected tracked paths before stashing.");
            if(dirty&&rebase)next=PhoneGit.replay(base,pending,next);
            else if(dirty&&!park&&!replace)throw new IOException("Choose Safe rebase to retain pending work, or Stash & pull.");
            next.putAll(excluded);
        }
        if(clone&&!source.isEmpty()){
            PhoneIgnore rules=new PhoneIgnore(overlay);
            for(String p:overlay.keySet())if(rules.reason(p,remote.keySet()).isEmpty())next.put(p,overlay.get(p));
        }
        if(clone||checkout)WorkspaceFiles.validateAll(next);
        if(!apply){
            String ticket=UUID.randomUUID().toString();
            JSONArray diff=changes(push?remote:checkout?files:base,push?base:next,true);
            JSONArray protectedPaths=push?new JSONArray(g.outgoingPrivate(tip)):new JSONArray();
            JSONArray outgoing=new JSONArray(),incoming=new JSONArray();
            if(count[0]>0)for(String[] row:g.historyBetween(local,tip,50))outgoing.put(new JSONArray(Arrays.asList(row)));
            if(count[1]>0)for(String[] row:g.historyBetween(tip,local,50))incoming.put(new JSONArray(Arrays.asList(row)));
            gitTicket=a.put("rebased",target).put("signature",signature).put("ticket",ticket).put("expires",System.currentTimeMillis()+600000)
                .put("repoId",info.repoId).put("target",info.branch).put("tip",tip).put("login",info.user)
                .put("sensitive",protectedPaths.length()>0);
            return new JSONObject().put("ticket",ticket).put("dirty",dirty).put("remote",info.repo).put("repoId",info.repoId)
                .put("branch",info.branch).put("localBranch",local.isEmpty()?info.branch:branch).put("login",info.user)
                .put("head",local).put("tip",tip).put("ahead",count[0]).put("behind",count[1]).put("common",count[2])
                .put("files",diff).put("incoming",incoming).put("outgoing",outgoing).put("overlay",changes(remote,next,true)).put("protected",protectedPaths);
        }
        if(push){
            if(a.getBoolean("sensitive")&&!ticketMatches(request,info.repo))throw new IOException("Confirm protected paths and destination before publishing.");
            wire.push(g,info.branch,tip,local);tip=local;
        }else if(clone){
            newProject(a,repo,project,next);
            g.fastForward(local,tip,info.branch);
        }else if(checkout){
            if(replace&&!ticketMatches(request,info.repo))throw new IOException("Confirm the destination before replacing local work.");
            String stamp=Long.toString(System.currentTimeMillis());
            if(!local.isEmpty())g.branchAt("backup/pre-pull-"+stamp,local,local);
            if(dirty)g.stash("Before "+action+" "+stamp,pending,"Layaider backup","backup@localhost",local);
            if(!settings.edit().putString(key()+project+"|recovery","Check "+action+" on "+branch+" against "+target+". See backups and stashes from "+stamp+".").commit())
                throw new IOException("Cannot save recovery details.");
            repo.checkout(project,files,next);
            try{
                if(merge)g.merge(tip,"Merge "+info.repo+" "+info.branch,a.getString("author"),a.getString("email"),local);
                else if((rebase||replace)&&!local.isEmpty())g.moveReviewed(local,target,branch);
                else g.fastForward(local,tip,local.isEmpty()?info.branch:branch);
            }catch(Exception failure){
                repo.checkout(project,next,files);throw failure;
            }
        }
        g.track(info.repoId,info.branch,tip);
        String rev=account.isEmpty()?"public":accounts.profile(account).getString("revision");
        String cache="head-check."+hash(info.repo.toLowerCase(Locale.ROOT)+"|"+info.branch+"|"+account+"|"+rev);
        settings.edit().putLong(cache,System.currentTimeMillis()).putString(cache+".tip",tip).apply();
        String k=key()+project+"|";
        String localName=g.branch();
        if(checkpoint)return new JSONObject().put("remote",info.repo).put("ref",info.branch).put("last",tip);
        SharedPreferences.Editor prefs=settings.edit();
        if(checkout)prefs.remove(k+"recovery");
        if(!prefs.putString(k+"upstream|"+info.repoId+"|"+localName,info.branch+"|"+tip)
            .putString(k+"account",account).putString(k+"repo",info.repo).putString(k+"branch",info.branch)
            .putString(k+"head",tip).putString(k+"repoId",info.repoId).putBoolean(k+"tracked",true)
            .putString(k+"localBranch",g.branch()).commit())throw new IOException("Git completed. Refresh and fetch to restore the link.");
        return linkState(project).put("head",g.head());
    }
    private boolean ticketMatches(JSONObject request,String repo){return repo.equals(request.optString("confirmRemote",""));}

    private JSONObject fileDecision(JSONObject a,RepoFolder repo,String name,PhoneGit g,Map<String,byte[]> files,
            Map<String,byte[]> working,Map<String,byte[]> base)throws Exception{
        if(repo.hasGit(name))throw new IOException("Use the server for folders with their own Git index.");
        String action=a.getString("decision");
        JSONArray paths=a.getJSONArray("paths");
        if(paths.length()==0||!action.matches("stash|discard|ignore|untrack|folder|extension"))throw new IOException("Choose files and a valid action.");
        boolean park=action.matches("stash|discard");
        Map<String,byte[]> next=new TreeMap<>(files),saved=new TreeMap<>(base);
        String gi=park?"":WorkspaceFiles.text(files.getOrDefault(".gitignore",new byte[0]));
        Set<String> rules=new LinkedHashSet<>();
        for(int i=0;i<paths.length();i++){
            String path=paths.getString(i);WorkspaceFiles.validate(path);
            if(park){
                if(WorkspaceFiles.privatePath(path)||Arrays.equals(base.get(path),working.get(path)))
                    throw new IOException("Select changed, eligible files only.");
                if(working.containsKey(path))saved.put(path,working.get(path));else saved.remove(path);
                if(base.containsKey(path))next.put(path,base.get(path));else next.remove(path);
            }else{
                if(path.equals(".gitignore")||!files.containsKey(path)||base.containsKey(path)!=action.equals("untrack"))
                    throw new IOException("Ignore new files only. Use Stop tracking for tracked files.");
                String literal=path.replace("[","\\[").replace("]","\\]");
                String entry="/"+literal;
                if(action.equals("folder")){
                    int pos=literal.lastIndexOf('/');
                    if(pos<0)throw new IOException("Choose a file inside a subfolder.");
                    entry="/"+literal.substring(0,pos+1);
                }
                if(action.equals("extension")){
                    int dot=literal.lastIndexOf('.');
                    if(dot<=literal.lastIndexOf('/')+1)throw new IOException("Select a file with an extension.");
                    entry="*"+literal.substring(dot);
                }
                rules.add(entry);
            }
        }
        String label="";
        if(park){
            label=action+"-"+System.currentTimeMillis();
            g.stash(label,saved,"Layaider backup","backup@localhost",g.head());
        }else{
            if(!gi.isEmpty()&&!gi.endsWith("\n"))gi+="\n";
            for(String entry:rules)gi+=entry+"\n";
            next.put(".gitignore",gi.getBytes(StandardCharsets.UTF_8));
        }
        repo.checkout(name,files,next);
        return new JSONObject().put("stash",label);
    }

    private Object handle(String op,JSONObject a) throws Exception {
        String project=a.optString("project","");
        if("api".equals(op)) return new ServiceLink(a).api(a.getString("path"),a.optJSONObject("body"));
        if("directory".equals(op)) return directory();
        if("vaultVerify".equals(op)){
            String token=a.getString("token").trim();
            JSONObject who=new Hub("layaiderdev/Layaider","",token).verifiedUser();
            String label=a.optString("label","").trim();
            return who.put("token",token).put("label",label.isEmpty()?who.getString("login"):label.substring(0,Math.min(60,label.length())));
        }
        if("mergeAccounts".equals(op)){gitTicket=null;plan=null;return accounts.merge(a);}
        if("verifyAccount".equals(op))return accounts.verify(a.getString("account"));
        if("accounts".equals(op))return accounts.list();
        if("saveAccount".equals(op)){gitTicket=null;plan=null;return accounts.save(a);}
        if("forgetAccount".equals(op)){gitTicket=null;plan=null;return accounts.forget(a.getString("account"));}
        if("cancelPlan".equals(op)){gitTicket=null;plan=null;return true;}
        if("createRemote".equals(op)){
            accounts.connect(a).createPrivate();return true;
        }
        RepoFolder repo=root(a);
        if("restoreBundle".equals(op))return restoreBundle(a,repo);
        if("cancelBundle".equals(op)){if(bundleToken.equals(a.optString("ticket")))cancelBundle();return true;}
        if("lifecycle".equals(op))return lifecycle(a,repo);
        if("gitReview".equals(op)||"gitApply".equals(op)){plan=null;return exchange(repo,a,"gitApply".equals(op));}
        if("links".equals(op)){
            JSONArray links=new JSONArray();
            for(String name:visible(repo))links.put(linkState(name));
            return links;
        }
        if("create".equals(op)){
            newProject(a,repo,WorkspaceFiles.projectName(project),Collections.emptyMap());return true;
        }
        if("review".equals(op)){gitTicket=null;return review(a,project);}
        if("pushFile".equals(op)||"apply".equals(op)||"strip".equals(op)||"link".equals(op))return finishPlan(op,a);
        project=WorkspaceFiles.projectName(project);
        if("ackRecovery".equals(op)){
            String k=key()+project+"|recovery";
            if(!settings.getString(k,"").equals(a.getString("notice")))throw new IOException("Recovery state changed.");
            return settings.edit().remove(k).commit();
        }
        if("accountFor".equals(op)||"useAccount".equals(op)){
            if(!repo.folders().contains(project))throw new IOException("Select the phone folder again.");
            String slot=key()+project+"|account", before=settings.getString(slot,"");
            if("accountFor".equals(op))return before;
            if(!before.equals(a.getString("previous")))throw new IOException("The connection changed. Choose again.");
            String id=a.getString("account");
            if(!id.isEmpty()&&a.has("revisionId")&&!accounts.profile(id).getString("revision").equals(a.getString("revisionId")))
                throw new IOException("Account changed. Review it again.");
            if(!id.isEmpty())accounts.profile(id);
            plan=null;
            if(!settings.edit().putString(slot,id).commit())throw new IOException("Could not save the phone connection.");
            return true;
        }
        if("unlink".equals(op)){
            String k=key()+project+"|";
            settings.edit().remove(k+"repo").remove(k+"account").remove(k+"branch").remove(k+"head").remove(k+"tracked").remove(k+"repoId").remove(k+"localBranch").apply();return true;
        }
        Map<String,byte[]> files=repo.read(project);
        if("overview".equals(op)){
            Map<String,byte[]> base=git(a,project).tree("HEAD");
            PhoneIgnore rules=new PhoneIgnore(files);
            int dirty=0;
            JSONArray diff=changes(base,files,true);
            for(int i=0;i<diff.length();i++)
                if(rules.reason(diff.getJSONObject(i).getString("path"),base.keySet()).isEmpty())dirty++;
            String k=key()+project+"|", target=settings.getString(k+"repo","");
            JSONObject result=new JSONObject().put("changes",dirty).put("linked",!target.isEmpty());
            if(!target.isEmpty())result.put("slug",target).put("branch",settings.getString(k+"branch","")).put("account",settings.getString(k+"account","")).put("head",git(a,project).head());
            if(target.isEmpty())return result;
            JSONObject args=new JSONObject().put("remote",target).put("ref",settings.getString(k+"branch",""))
                .put("account",settings.getString(k+"account",""));
            if(settings.getBoolean(k+"tracked",false)){
                PhoneGit g=git(a,project);
                String tip=settings.getString(k+"head","");
                result.put("repoId",settings.getString(k+"repoId","")).put("remoteHead",tip).put("tracked",true);
                String binding=settings.getString(k+"upstream|"+result.getString("repoId")+"|"+g.branch(),"");
                int split=binding.lastIndexOf('|');
                if(split<0)return result.put("issue","Select upstream for this branch");
                tip=binding.substring(split+1);
                args.put("ref",binding.substring(0,split));
                result.put("remoteHead",tip).put("branch",g.branch()).put("remoteBranch",args.getString("ref"));
                int[] counts=g.counts(tip);
                result.put("ahead",counts[0]).put("behind",counts[1]).put("different",counts[0]).put("remoteOnly",counts[1]);
            }
            if(!a.optBoolean("online"))return result;
            // A status check needs the branch tip only. File trees are fetched on explicit review.
            boolean tracked=result.optBoolean("tracked");
            String branch=args.getString("ref"),account=args.getString("account");
            String rev=account.isEmpty()?"public":accounts.profile(account).getString("revision");
            String cache="head-check."+hash(target.toLowerCase(Locale.ROOT)+"|"+branch+"|"+account+"|"+rev);
            long now=System.currentTimeMillis(),when=settings.getLong(cache,0);
            boolean recent=when>0&&now>=when&&now-when<60000;
            String current=settings.getString(cache+".tip",null);
            GitWire.Pacing pace=null;
            try{
                Hub client=accounts.connect(args);
                if(branch.isEmpty())throw new IOException("Select a branch first.");
                pace=client.budget(true);
                if(!recent||current==null){
                    current=client.wire().advertised(branch,false);
                    settings.edit().putLong(cache,now).putString(cache+".tip",current).apply();
                    when=now;
                }else result.put("reused",true);
                result.put("checked",when/1000);
                String prior=tracked?result.getString("remoteHead"):settings.getString(k+"head","");
                if(!prior.equals(current))result.put("moved",true).put("issue","Fetch to refresh counts");
                result.put("remoteHead",current);
            }catch(Exception failure){
                if(pace!=null&&pace.resume()>now/1000)result.put("retryAt",pace.resume()).put("issue","GitHub cooldown");
                else result.put("issue","Last known state · check connection or branch");
            }
            return result;
        }
        if("duplicate".equals(op)){
            String target=WorkspaceFiles.projectName(a.getString("name"));
            Map<String,byte[]> copy=safe(files),base=git(a,project).tree("HEAD");
            PhoneIgnore rules=new PhoneIgnore(files);
            for(String path:files.keySet())if(!rules.reason(path,base.keySet()).isEmpty())copy.remove(path);
            newProject(a,repo,target,copy);return true;
        }
        if("controls".equals(op))return controls(a,project,repo,files);
        if("summary".equals(op)) return summary(a,project,files).put("link",linkState(project)).put("embedded",repo.hasGit(project));
        checkFiles(a,files);
        if("read".equals(op)||"save".equals(op)){
            String path=a.getString("path"); WorkspaceFiles.validate(path);
            if("read".equals(op)){
                if(!files.containsKey(path)) throw new IOException("File is missing.");
                return WorkspaceFiles.text(files.get(path));
            }
            if(a.optBoolean("create")&&files.containsKey(path)) throw new IOException("File already exists.");
            byte[] bytes=a.getString("text").getBytes(StandardCharsets.UTF_8);
            WorkspaceFiles.text(bytes);
            repo.apply(project,files,Collections.singletonMap(path,bytes));return true;
        }
        PhoneGit g=git(a,project);
        if(!g.branch().equals(a.getString("branch"))||!g.head().equals(a.getString("head")))
            throw new IOException("Git branch changed. Check the latest changes.");
        Map<String,byte[]> base=g.tree("HEAD"),working=new TreeMap<>(files);
        PhoneIgnore rules=new PhoneIgnore(files);
        for(String path:files.keySet())if(!base.containsKey(path)&&!rules.reason(path,base.keySet()).isEmpty())working.remove(path);
        String head=g.head(),ref=a.optString("ref",""),author=a.optString("author",""),email=a.optString("email","");
        if("fileDecision".equals(op))return fileDecision(a,repo,project,g,files,working,base);
        if("reviewFile".equals(op)){
            String path=a.getString("path");WorkspaceFiles.validate(path);
            return new JSONObject().put("previous",preview(base.get(path))).put("current",preview(files.get(path)));
        }
        if("recoverFile".equals(op)){
            String path=a.getString("path");WorkspaceFiles.validate(path);
            if(!base.containsKey(path))throw new IOException("This file is not in HEAD.");
            String backup="";
            if(files.containsKey(path)){
                File dir=new File(app.getFilesDir(),"integrity-backups");
                if(!dir.isDirectory()&&!dir.mkdirs())throw new IOException("Could not create a backup.");
                File file=new File(dir,UUID.randomUUID().toString());
                try(FileOutputStream stream=new FileOutputStream(file)){stream.write(files.get(path));}
                backup=file.toString();
            }
            repo.apply(project,files,Collections.singletonMap(path,base.get(path)));
            return new JSONObject().put("backup",backup);
        }
        if("diff".equals(op)){
            String path=a.getString("path");
            return new JSONObject().put("before",WorkspaceFiles.text(base.containsKey(path)?base.get(path):new byte[0]))
                    .put("after",WorkspaceFiles.text(files.containsKey(path)?files.get(path):new byte[0]));
        }
        if("commit".equals(op)){
            JSONArray paths=a.getJSONArray("paths");
            Map<String,byte[]> next=new TreeMap<>(base);
            Set<String> untrack=new HashSet<>();
            JSONArray removals=a.optJSONArray("untrack");
            if(removals!=null)for(int i=0;i<removals.length();i++)untrack.add(removals.getString(i));
            for(int i=0;i<paths.length();i++){
                String path=paths.getString(i);WorkspaceFiles.validate(path);
                requireOverride(a,path,rules.reason(path,base.keySet()));
                if(untrack.contains(path)){
                    if(!base.containsKey(path)||!files.containsKey(path)||rules.reason(path,Collections.emptySet()).isEmpty())
                        throw new IOException("Review Stop tracking and the ignore rule again.");
                    next.remove(path);
                }else if(files.containsKey(path)) next.put(path,files.get(path));
                else next.remove(path);
            }
            verifyIntegrity(a,base,next,null,a.getString("revision"));
            return g.commitReviewed(next,a.getString("message"),author,email,head);
        }
        if("branch".equals(op)){g.createBranch(ref,head);return true;}
        if("checkoutReview".equals(op)){
            String action=a.getString("action");
            if(!action.equals("stash")&&!WorkspaceFiles.equal(base,working))
                throw new IOException("Commit or stash your pending changes first.");
            Plan p=new Plan();
            p.local=files;p.from=files;p.action=action;p.project=project;p.workspace=workspace();
            p.head=head;p.branch=g.branch();p.ref=ref;
            if(action.equals("merge")||action.equals("switch")) p.target=g.resolve(ref);
            if(action.equals("switch")) p.incoming=g.tree(ref);
            else if(action.equals("merge")) p.incoming=g.mergePreview(ref);
            else if(action.equals("stash")) p.incoming=base;
            else if(action.equals("restore")) p.incoming=g.restoreEdits(ref);
            else throw new IOException("Unknown Git operation.");
            p.incoming=new TreeMap<>(p.incoming);
            p.stashFiles=working;
            for(String path:files.keySet())if(!working.containsKey(path)){
                if(p.incoming.containsKey(path))throw new IOException("Move the ignored file before checkout: "+path);
                p.incoming.put(path,files.get(path));
            }
            p.checkout=true;
            plan=p;
            return p.describe();
        }
        throw new IOException("Unknown operation.");
    }

    private static final class Plan {
        final String ticket=UUID.randomUUID().toString();
        String project,workspace,action,branch,ref,head,target,wrapper="",remoteRevision="",service="";
        long created=System.currentTimeMillis();
        boolean checkout;
        Map<String,byte[]> from,incoming,local,stashFiles;
        final Map<String,String> ignored=new HashMap<>();
        Hub hub;
        Hub.Snapshot remote;
        String account="";
        JSONObject describe() throws Exception {
            JSONArray rows=changes(from,incoming,checkout);
            for(int i=0;i<rows.length();i++){
                JSONObject row=rows.getJSONObject(i);
                String path=row.getString("path");
                if(action.equals("push"))row.put("integrity",checkChange(path,remote.sizeOf(path),incoming.get(path)));
                String reason=ignored.get(path);
                if(reason!=null)row.put("ignored",reason);
            }
            JSONObject view=new JSONObject().put("ticket",ticket).put("rows",rows).put("wrapper",wrapper).put("action",action);
            if(remote!=null)view.put("priorCount",remote.blobs.size()).put("priorBytes",remote.totalBytes());
            if(remote!=null) view.put("remote",remote.repo).put("branch",remote.branch)
                .put("head",remote.head).put("user",remote.user);
            return view;
        }
    }
    private Plan prepare(JSONObject a,String name,Map<String,byte[]> data,String action) throws Exception {
        plan=null;
        Plan p=new Plan();
        p.incoming=data;p.action=action;p.project=name;p.workspace=workspace();
        p.local=name.isEmpty()?new TreeMap<>():root(a).read(WorkspaceFiles.projectName(name));
        if(!name.isEmpty()) checkFiles(a,p.local);
        p.from=p.local;
        return p;
    }
    private static String serviceKey(JSONObject a) throws Exception {
        return a.getInt("port")+"|"+a.getString("boot")+"|"+a.getString("active");
    }
    private Object review(JSONObject a,String name) throws Exception {
        String action=a.getString("action");
        Plan p=prepare(a,name,null,action);
        if(action.equals("toServer")||action.equals("toPhone")){
            String active=a.getString("active");
            JSONObject copy=new ServiceLink(a).copy(active,null);
            if(!active.equals(copy.getString("repo")))throw new IOException("Server repository changed.");
            p.service=serviceKey(a);p.remoteRevision=copy.getString("revision");
            JSONObject encoded=copy.getJSONObject("files");
            Map<String,byte[]> server=new TreeMap<>();
            for(Iterator<String> keys=encoded.keys();keys.hasNext();){
                String path=keys.next();WorkspaceFiles.validate(path);
                if(WorkspaceFiles.privatePath(path)) continue;
                server.put(path,Base64.getDecoder().decode(encoded.getString(path)));
            }
            WorkspaceFiles.validateAll(server);
            if(action.equals("toServer")){p.from=server;p.incoming=safe(p.local);}
            else p.incoming=server;
        } else if(action.equals("pull")||action.equals("push")||action.equals("connect")){
            p.account=a.optString("account","");
            p.hub=accounts.connect(a);
            p.remote=p.hub.inspect();
            if(action.equals("push")){
                if(p.remote.user.isEmpty()) throw new IOException("Enter a GitHub token for this push.");
                p.from=new TreeMap<>();
                p.incoming=p.local;
                PhoneIgnore rules=new PhoneIgnore(p.local);
                for(String path:p.incoming.keySet()){
                    String reason=rules.reason(path,p.remote.blobs.keySet());
                    if(!reason.isEmpty())p.ignored.put(path,reason);
                    String sha=p.remote.blobs.get(path);
                    if(sha!=null){
                        byte[] value=p.incoming.get(path);
                        p.from.put(path,sha.equals(Hub.blob(value))?value:new byte[value.length==0?1:0]);
                    }
                }
            } else if(action.equals("pull")) p.incoming=p.hub.pull(p.remote);
            else p.incoming=p.from;
        } else throw new IOException("Unknown comparison.");
        plan=p;
        return p.describe();
    }
    private static void requireOverride(JSONObject args,String path,String reason) throws Exception {
        if(reason==null||reason.isEmpty())return;
        JSONArray approved=args.has("overrides")?args.getJSONArray("overrides"):null;
        if(approved!=null)for(int i=0;i<approved.length();i++)if(path.equals(approved.getString(i)))return;
        throw new IOException("Confirm the ignore override for "+path);
    }
    private Object finishPlan(String op,JSONObject a) throws Exception {
        Plan p=plan;
        if(p==null||!p.ticket.equals(a.getString("ticket"))||!p.project.equals(a.optString("project",""))
                ||!p.workspace.equals(workspace())||System.currentTimeMillis()-p.created>10*60*1000)
            throw new IOException("Review expired. Compare again.");
        if(op.equals("pushFile")&&p.action.equals("push")){
            String path=a.getString("path");WorkspaceFiles.validate(path);
            if(!p.incoming.containsKey(path))throw new IOException("Refresh the push.");
            return new JSONObject().put("previous",preview(p.hub.reviewFile(p.remote,path)))
                .put("current",preview(p.incoming.get(path)));
        }
        if(op.equals("strip")&&p.action.equals("import")){
            p.incoming=WorkspaceFiles.strip(p.incoming,p.wrapper);p.wrapper="";return p.describe();
        }
        plan=null; // A confirmation is always single-use, even after timeout or an API error.
        RepoFolder root=root(a);
        String name=p.project;
        if(op.equals("link")&&p.remote!=null&&!name.isEmpty()){
            remember(name,p,p.remote.head);return true;
        }
        if(!op.equals("apply"))throw new IOException("Unsupported action.");
        if(p.checkout){
            PhoneGit g=git(a,name);
            if(!p.head.equals(g.head())||!p.branch.equals(g.branch())) throw new IOException("Branch changed.");
            String author=a.optString("author",""),email=a.optString("email","");
            if(p.action.equals("stash"))g.stash(p.ref,p.stashFiles,author,email,p.head);
            if(p.action.equals("switch")||p.action.equals("merge")){
                if(!p.target.equals(g.resolve(p.ref)))throw new IOException("Target branch changed.");
            }
            root.checkout(name,p.local,p.incoming);
            try {
                if(p.action.equals("switch"))g.switchBranch(p.ref,p.head);
                if(p.action.equals("merge"))g.merge(p.ref,"Merge "+p.ref,author,email,p.head);
            } catch(Exception e){
                root.checkout(name,p.incoming,p.local);throw e;
            }
            return true;
        }
        Map<String,byte[]> selected=new TreeMap<>();
        JSONArray paths=a.getJSONArray("paths");
        for(int i=0;i<paths.length();i++){
            String path=paths.getString(i);
            if(!p.incoming.containsKey(path)||Arrays.equals(p.incoming.get(path),p.from.get(path)))
                throw new IOException("This file was not in the review.");
            requireOverride(a,path,p.ignored.get(path));
            selected.put(path,p.incoming.get(path));
        }
        if(selected.isEmpty()&&!(name.isEmpty()&&p.incoming.isEmpty())) throw new IOException("Select files to transfer.");
        if(!p.service.isEmpty()){
            if(!p.service.equals(serviceKey(a))) throw new IOException("Server selection changed.");
            if(p.action.equals("toServer")){
                if(!WorkspaceFiles.equal(p.local,root.read(name))) throw new IOException("Phone files changed.");
                JSONObject files=new JSONObject();
                for(String path:selected.keySet()) files.put(path,Base64.getEncoder().encodeToString(selected.get(path)));
                new ServiceLink(a).copy(a.getString("active"),new JSONObject().put("repo",a.getString("active"))
                    .put("files",files).put("revision",p.remoteRevision));
                return true;
            }
            if(!new ServiceLink(a).copy(a.getString("active"),null).getString("revision").equals(p.remoteRevision))
                throw new IOException("Server files changed. Compare again.");
        }
        if(p.action.equals("push")){
            if(!WorkspaceFiles.equal(p.local,root.read(name))) throw new IOException("Phone files changed.");
            verifyIntegrity(a,p.from,selected,p.remote,p.ticket);
            String sha=p.hub.push(p.remote,selected,a.getString("message"),p.ignored.keySet());remember(name,p,sha);return sha;
        }
        if(p.remote!=null){
            Hub.Snapshot fresh=p.hub.inspect();
            if(!fresh.repoId.equals(p.remote.repoId)||!fresh.head.equals(p.remote.head)||!fresh.branch.equals(p.remote.branch)||!fresh.user.equals(p.remote.user))
                throw new IOException("GitHub changed. Compare again.");
        }
        if(name.isEmpty()){
            name=WorkspaceFiles.projectName(a.getString("name"));
            newProject(a,root,name,selected);
        }else root.apply(name,p.local,selected);
        if(p.remote!=null) remember(name,p,p.remote.head);
        return name;
    }
}
