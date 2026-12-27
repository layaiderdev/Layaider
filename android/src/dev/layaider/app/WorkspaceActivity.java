package dev.layaider.app;

import android.app.Activity;
import android.app.AlertDialog;
import android.content.Intent;
import android.content.SharedPreferences;
import android.graphics.Typeface;
import android.graphics.drawable.GradientDrawable;
import android.net.Uri;
import android.os.Build;
import android.os.Bundle;
import android.provider.DocumentsContract;
import android.text.InputType;
import android.view.Gravity;
import android.view.View;
import android.view.WindowInsets;
import android.widget.*;
import java.io.*;
import java.nio.charset.StandardCharsets;
import java.util.*;
import org.json.JSONArray;
import org.json.JSONObject;
import java.util.concurrent.Executors;
import java.util.concurrent.ExecutorService;

/** Native Android workspace. Repository files live exclusively in the user's chosen tree. */
public final class WorkspaceActivity extends Activity {
    private static final int STANDARD=10, EXISTING=11, FOLDER=12, ARCHIVE=13, EXPORT=14;
    private static final int INK=0xff15293c, SOFT=0xff506479, SEA=0xff006761, PALE=0xffddf3ef;
    private static final ExecutorService IO = Executors.newSingleThreadExecutor();
    private SharedPreferences prefs;
    private ShellHost.Palette palette;
    private RepoFolder storage;
    private String project, workspaceKey, reviewAccount="";
    private Map<String,byte[]> files;
    private boolean busy;
    private ScrollView scroll;
    private LinearLayout page;
    private TextView status;
    private Runnable back;

    @Override protected void onCreate(Bundle state) {
        super.onCreate(state);
        prefs = getSharedPreferences("workspace", MODE_PRIVATE);
        palette = ShellHost.Palette.read(this);
        LinearLayout frame = column();
        frame.setBackgroundColor(palette.colour("--bg",0xfff2f6fa));
        scroll = new ScrollView(this);
        page = column();
        scroll.addView(page, -1, -2);
        frame.addView(scroll, -1, -2);
        setContentView(frame);
        palette.system(this);
        if (Build.VERSION.SDK_INT >= 30) Modern.insets(frame);
        if (Build.VERSION.SDK_INT >= 33) Back.register(this);
        start();
    }

    private static final class Modern {
        static void insets(View root) {
            root.setOnApplyWindowInsetsListener((v,w) -> {
                android.graphics.Insets i=w.getInsets(WindowInsets.Type.systemBars()
                        | WindowInsets.Type.displayCutout() | WindowInsets.Type.ime());
                v.setPadding(i.left,i.top,i.right,i.bottom);
                return WindowInsets.CONSUMED;
            });
        }
    }
    private static final class Back {
        static void register(WorkspaceActivity a) {
            a.getOnBackInvokedDispatcher().registerOnBackInvokedCallback(
                    android.window.OnBackInvokedDispatcher.PRIORITY_DEFAULT,a::goBack);
        }
    }
    @Override public void onBackPressed() { goBack(); }
    private void goBack() {
        if (busy) { toast("Please wait for the current operation to finish."); return; }
        if (back == null) finish(); else back.run();
    }
    private int dp(int n) { return Math.round(n*getResources().getDisplayMetrics().density); }
    private LinearLayout column() {
        LinearLayout box=new LinearLayout(this); box.setOrientation(LinearLayout.VERTICAL); return box;
    }
    private void margins() {
        int x=dp(Math.max(16,(getResources().getConfiguration().screenWidthDp-680)/2));
        page.setPadding(x,dp(12),x,dp(28));
    }
    @Override public void onConfigurationChanged(android.content.res.Configuration c) {
        super.onConfigurationChanged(c); margins();
    }
    private void screen(String backTitle, Runnable onBack, String title) {
        back=onBack; page.removeAllViews(); margins();
        action(page,"‹  "+backTitle,false,this::goBack);
        label(page,title,26,INK);
        status=label(page,"",14,SEA); status.setVisibility(View.GONE);
        scroll.scrollTo(0,0);
    }
    private TextView label(LinearLayout parent,String title,int size,int colour) {
        TextView t=new TextView(this); t.setText(title); t.setTextSize(size);
        t.setTextColor(palette.colour(colour==SOFT?"--muted":colour==SEA?"--accent":"--text",colour));
        if (size>=18 || colour==SEA) t.setTypeface(Typeface.create("sans-serif-medium",Typeface.NORMAL));
        t.setPadding(0,dp(6),0,dp(5)); parent.addView(t,-1,-2); return t;
    }
    private void note(LinearLayout p,String value) { label(p,value,15,SOFT); }
    private GradientDrawable box(int color,int radius) {
        GradientDrawable surface=new GradientDrawable(); surface.setCornerRadius(dp(radius)); surface.setColor(color); return surface;
    }
    private LinearLayout card(String heading) {
        LinearLayout c=column(); c.setPadding(dp(16),dp(12),dp(16),dp(16));
        GradientDrawable surface=box(palette.colour("--card",0xffffffff),18);
        surface.setStroke(dp(1),palette.colour("--card-edge",0xffdce4eb));
        c.setBackground(surface); LinearLayout.LayoutParams lp=new LinearLayout.LayoutParams(-1,-2);
        lp.topMargin=dp(12); page.addView(c,lp);
        label(c,heading,13,SEA); return c;
    }
    private void action(LinearLayout parent,String title,boolean primary,Runnable task) {
        Button b=new Button(this); b.setAllCaps(false); b.setText(title); b.setTextSize(15);
        b.setTextColor(palette.colour(primary?"--primary-text":"--secondary-text",primary ? 0xffffffff : SEA));
        b.setBackground(box(palette.colour(primary?"--primary":"--secondary",primary ? SEA : PALE),11));
        b.setPadding(dp(12),dp(9),dp(12),dp(9)); b.setMinHeight(dp(48));
        b.setOnClickListener(v->{ if(!busy) task.run(); });
        LinearLayout.LayoutParams lp=new LinearLayout.LayoutParams(-1,-2);
        lp.topMargin=dp(7); parent.addView(b,lp);
    }
    private EditText field(LinearLayout parent,String title,String value) {
        label(parent,title,14,SOFT); EditText e=new EditText(this); e.setSingleLine();
        e.setTextColor(palette.colour("--input-text",INK)); e.setBackgroundColor(palette.colour("--input",0xffeef3f7));
        e.setPadding(dp(8),dp(9),dp(8),dp(9)); e.setTextSize(16); e.setText(value);
        e.setInputType(InputType.TYPE_CLASS_TEXT | InputType.TYPE_TEXT_FLAG_NO_SUGGESTIONS);
        e.setSaveEnabled(false); parent.addView(e,-1,-2); return e;
    }
    private void toast(String message) { Toast.makeText(this,message,Toast.LENGTH_LONG).show(); }
    private void alert(String title,String message) {
        new AlertDialog.Builder(this).setTitle(title).setMessage(message).setPositiveButton("OK",null).show();
    }
    private void confirm(String title,String detail,String button,Runnable task) {
        new AlertDialog.Builder(this).setTitle(title).setMessage(detail)
                .setNegativeButton("Cancel",null).setPositiveButton(button,(d,w)->{ if(!busy) task.run(); }).show();
    }
    private interface Job<T> { T run() throws Exception; }
    private interface Result<T> { void show(T result); }
    private <T> void work(String title,Job<T> job,Result<T> result) {
        if (busy) return;
        busy=true; status.setText(title); status.setVisibility(View.VISIBLE); scroll.scrollTo(0,0);
        IO.execute(()->{
            try {
                T value=job.run();
                runOnUiThread(()->{ if(isDestroyed()||isFinishing()) return;
                    busy=false; status.setVisibility(View.GONE); result.show(value); });
            } catch (Exception problem) {
                runOnUiThread(()->{ if(isDestroyed()||isFinishing()) return;
                    busy=false; status.setVisibility(View.GONE);
                    String message=problem instanceof SecurityException
                            ? "The folder permission changed. Return to Repositories and choose the folder again."
                            : problem.getMessage();
                    alert("Could not finish",message==null ? "Check your folder and connection, then try again." : message);
                });
            }
        });
    }
    private void start() {
        choose();
        String tree=prefs.getString("tree","");
        String id=prefs.getString("root","");
        if (!tree.isEmpty() && !id.isEmpty())
            work("Opening repositories…",()->new RepoFolder(getContentResolver(),Uri.parse(tree),id),
                    root->{ storage=root; workspaceKey=tree+"|"+id+"|"; list(); });
    }
    private void choose() {
        screen(storage==null?"Launcher":"Repositories",storage==null?null:this::list,"Repository folder");
        LinearLayout standard=card("RECOMMENDED");
        label(standard,"Documents/Layaider/Repositories",18,INK);
        note(standard,"Choose Documents in Android’s folder picker. Layaider creates Layaider/Repositories inside it. Each project gets its own folder.");
        action(standard,"Choose Documents",true,()->pick(STANDARD));
        LinearLayout direct=card("USE YOUR OWN LOCATION");
        note(direct,"Already have a folder of projects? Select it to manage its immediate subfolders in place. Changing folders leaves all files where they are.");
        action(direct,"Use an existing folder",false,()->pick(EXISTING));
        note(page,"Prefer local phone storage. Android remembers the folder permission. Only share a folder you trust.");
    }
    private void pick(int code) {
        Intent intent;
        if(code==ARCHIVE) {
            intent=new Intent(Intent.ACTION_OPEN_DOCUMENT).addCategory(Intent.CATEGORY_OPENABLE).setType("*/*");
        } else if(code==EXPORT) {
            intent=new Intent(Intent.ACTION_CREATE_DOCUMENT).addCategory(Intent.CATEGORY_OPENABLE)
                    .setType("application/zip").putExtra(Intent.EXTRA_TITLE,project+".zip");
        } else {
            intent=new Intent(Intent.ACTION_OPEN_DOCUMENT_TREE);
            if(code==STANDARD) intent.putExtra(DocumentsContract.EXTRA_INITIAL_URI,
                    DocumentsContract.buildDocumentUri("com.android.externalstorage.documents","primary:Documents"));
            if(code!=FOLDER) intent.addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION | Intent.FLAG_GRANT_WRITE_URI_PERMISSION
                    | Intent.FLAG_GRANT_PERSISTABLE_URI_PERMISSION | Intent.FLAG_GRANT_PREFIX_URI_PERMISSION);
        }
        try { startActivityForResult(intent,code); }
        catch (RuntimeException unavailable) { alert("Files unavailable","Enable Android’s system file picker and try again."); }
    }
    @Override protected void onActivityResult(int code,int resultCode,Intent intent) {
        super.onActivityResult(code,resultCode,intent);
        if(resultCode!=RESULT_OK||intent==null||intent.getData()==null) return;
        Uri uri=intent.getData();
        if(!"content".equals(uri.getScheme())) { toast("Choose a local Android folder or file."); return; }
        if(code==STANDARD||code==EXISTING) {
            int flags=intent.getFlags() & (Intent.FLAG_GRANT_READ_URI_PERMISSION|Intent.FLAG_GRANT_WRITE_URI_PERMISSION);
            work("Checking workspace…",()->{
                if (flags!=(Intent.FLAG_GRANT_READ_URI_PERMISSION|Intent.FLAG_GRANT_WRITE_URI_PERMISSION))
                    throw new IOException("Please choose a writable folder.");
                RepoFolder selected=new RepoFolder(getContentResolver(),uri,code==STANDARD);
                getContentResolver().takePersistableUriPermission(uri,flags);
                return selected;
            },root->{
                String prior=prefs.getString("tree","");
                storage=root; workspaceKey=uri+"|"+root.id()+"|";
                prefs.edit().putString("tree",uri.toString()).putString("root",root.id()).putString("label",root.label()).apply();
                if(!prior.isEmpty()&&!prior.equals(uri.toString())) {
                    try { getContentResolver().releasePersistableUriPermission(Uri.parse(prior),flags); }
                    catch(SecurityException ignored) { /* Previous grant expired. */ }
                }
                list();
            });
        } else if(storage==null||busy) {
            toast("Reopen the project and choose the file again.");
        } else if(code==ARCHIVE) {
            work("Reading ZIP…",()->WorkspaceFiles.unzip(getContentResolver().openInputStream(uri)),
                    values->importFiles(values,WorkspaceFiles.wrapper(values)));
        } else if(code==FOLDER) {
            work("Reading folder…",()->new RepoFolder(getContentResolver(),uri).read(""),
                    values->importFiles(values,""));
        } else if(code==EXPORT && files!=null && project!=null) {
            work("Saving project ZIP…",()->{
                WorkspaceFiles.export(project,files,getContentResolver().openOutputStream(uri,"wt"));
                return "Saved "+project+".zip";
            },this::toast);
        }
    }
    private void list() {
        project=null; files=null;
        screen("Launcher",null,"Repositories");
        LinearLayout top=card("WORKSPACE");
        note(top,storage.label());
        action(top,"Refresh folders",false,this::list);
        action(top,"Change folder",false,this::choose);
        work("Reading folders…",()->storage.folders(),names->{
            LinearLayout actions=card("ADD A PROJECT");
            action(actions,"New project",true,()->nameProject(Collections.emptyMap(),"",null));
            action(actions,"Get from GitHub",false,()->github(false));
            action(actions,"Import ZIP or folder",false,this::pickSource);
            LinearLayout folders=card("PROJECTS   ·   "+names.size());
            if(names.isEmpty()) note(folders,"Create a project above or copy a folder into the workspace and refresh.");
            for (String name:names) action(folders,name,false,()->open(name));
            note(page,"Standalone projects use working files. GitHub keeps commit history. Use the optional dashboard for local Git branches, terminals and Aider.");
        });
    }
    private void open(String name) {
        work("Reading "+name+"…",()->storage.read(name),values->{
            project=name; files=values; projectScreen();
        });
    }
    private void projectScreen() {
        screen("Repositories",this::list,project);
        LinearLayout top=card("WORKING FILES");
        note(top,storage.label()+"/"+project+"\n"+files.size()+" files · "+size(files.values()));
        String link=link("repo");
        if(!link.isEmpty()) note(top,link+"  ·  "+link("branch")+"\nLast reviewed "+shortHead(link("head")));
        action(top,link.isEmpty()?"Connect to GitHub":"Review GitHub changes",true,()->github(false));
        action(top,"Create private GitHub repository",false,()->github(true));
        action(top,"Import ZIP or folder changes",false,this::pickSource);
        action(top,"Export ZIP",false,()->{
            if(files.isEmpty()) { toast("This project has no files."); return; }
            confirm("Export "+project+"?","The ZIP includes every loaded file, including any private settings. Git metadata is excluded. Save it somewhere you trust.","Choose destination",()->pick(EXPORT));
        });
        action(top,"Refresh from disk",false,()->open(project));
        LinearLayout browser=card("BROWSE");
        action(browser,"New text file",false,()->edit(null));
        EditText filter=field(browser,"Filter by path","");
        LinearLayout results=column();
        action(browser,"Show matches",false,()->renderFiles(results,filter.getText().toString(),0));
        browser.addView(results,-1,-2);
        renderFiles(results,"",0);
    }
    private void renderFiles(LinearLayout into,String query,int offset) {
        into.removeAllViews();
        List<String> names=new ArrayList<>();
        for(String s:new TreeSet<>(files.keySet())) if(s.toLowerCase(Locale.ROOT).contains(query.trim().toLowerCase(Locale.ROOT))) names.add(s);
        note(into,names.size()+" matching files");
        int limit=Math.min(names.size(),offset+45);
        if(offset>0) action(into,"Previous files",false,()->renderFiles(into,query,Math.max(0,offset-45)));
        for(int i=offset;i<limit;i++){
            String path=names.get(i);
            action(into,path+"   ·   "+size(Collections.singleton(files.get(path))),false,()->edit(path));
        }
        if(names.size()>limit) action(into,"More files",false,()->renderFiles(into,query,limit));
    }
    private static String size(Collection<byte[]> values) {
        long sum=0; for(byte[] bytes:values) sum+=bytes.length;
        return sum<1024 ? sum+" B" : (sum+1023)/1024+" KiB";
    }
    private void edit(String path) {
        String initial;
        try { initial=path==null?"":WorkspaceFiles.text(files.get(path)); }
        catch(IOException e) { alert("Cannot edit",e.getMessage()); return; }
        Runnable exit=this::projectScreen;
        screen(project,exit,path==null?"New file":"Edit file");
        LinearLayout panel=card("UTF-8 TEXT");
        EditText name=field(panel,"Path in project",path==null?"":path);
        name.setEnabled(path==null);
        EditText text=new EditText(this);
        text.setInputType(InputType.TYPE_CLASS_TEXT | InputType.TYPE_TEXT_FLAG_MULTI_LINE | InputType.TYPE_TEXT_FLAG_NO_SUGGESTIONS);
        text.setTextColor(palette.colour("--code-text",INK)); text.setBackgroundColor(palette.colour("--code-bg",0xffeef3f7));
        text.setPadding(dp(8),dp(9),dp(8),dp(9)); text.setTextSize(14); text.setTypeface(Typeface.MONOSPACE);
        text.setGravity(Gravity.TOP|Gravity.START); text.setSaveEnabled(false);
        text.setText(initial); panel.addView(text,-1,dp(310));
        back=()->{ if(initial.contentEquals(text.getText())) exit.run();
            else confirm("Discard unsaved text?",path==null?"New file":path,"Discard",exit); };
        action(panel,"Save file",true,()->{
            String target=name.getText().toString().trim();
            byte[] value=text.getText().toString().getBytes(StandardCharsets.UTF_8);
            if(path==null && files.containsKey(target)) { name.setError("File already exists"); return; }
            if(value.length>256*1024) { text.setError("Maximum 256 KiB"); return; }
            saveChanges(Collections.singletonMap(target,value),"Saved "+target);
        });
    }
    private void pickSource() {
        new AlertDialog.Builder(this).setTitle("Import working files").setItems(
            new String[]{"Select ZIP","Select folder"},(d,i)->pick(i==0?ARCHIVE:FOLDER)).show();
    }
    private void importFiles(Map<String,byte[]> incoming,String prefix) {
        if(incoming.isEmpty()) { toast("No project files found."); return; }
        if(!prefix.isEmpty()) {
            new AlertDialog.Builder(this).setTitle("One top-level folder").setMessage(prefix)
                .setNegativeButton("Keep folder",(d,w)->importFiles(incoming,""))
                .setPositiveButton("Use contents",(d,w)->{
                    try {
                        Map<String,byte[]> contents=WorkspaceFiles.strip(incoming,prefix);
                        if(project==null) nameProject(contents,prefix.substring(0,prefix.length()-1),null);
                        else importFiles(contents,"");
                    } catch(IOException bad) { alert("Import failed",bad.getMessage()); }
                }).setNeutralButton("Cancel",null).show();
        } else if(project==null) nameProject(incoming,"",null);
        else review("Import into "+project,"Other local files stay in place.",WorkspaceFiles.overlay(files,incoming),
                files.keySet(),false,selected->saveChanges(selected,"Imported "+selected.size()+" files"));
    }
    private void nameProject(Map<String,byte[]> incoming,String suggestion,Hub.Snapshot remote) {
        EditText input=new EditText(this); input.setSingleLine(); input.setHint("Project name"); input.setText(suggestion);
        String origin=remote==null?"":remote.repo+" · "+remote.branch+"\n";
        AlertDialog dialog=new AlertDialog.Builder(this).setTitle("New project folder")
                .setMessage(origin+incoming.size()+" files · "+size(incoming.values())+"\n"+storage.label())
                .setView(input).setNegativeButton("Cancel",null).setPositiveButton("Create",null).show();
        dialog.getButton(AlertDialog.BUTTON_POSITIVE).setOnClickListener(v->{
            try {
                String name=WorkspaceFiles.projectName(input.getText().toString());
                dialog.dismiss();
                work("Creating "+name+"…",()->{storage.create(name,incoming); return name;},created->{
                    project=created; files=incoming; if(remote!=null) remember(remote,remote.head); else forget();
                    projectScreen();
                });
            } catch(IOException bad) { input.setError(bad.getMessage()); }
        });
    }
    private void saveChanges(Map<String,byte[]> changes,String message) {
        work("Saving files…",()->{storage.apply(project,files,changes); return changes;},saved->{
            Map<String,byte[]> updated=new TreeMap<>(files); updated.putAll(saved); files=updated;
            projectScreen(); toast(message);
        });
    }

    private String link(String key) {
        return project==null?"":prefs.getString(workspaceKey+project+"|"+key,"");
    }
    private void remember(Hub.Snapshot remote,String head) {
        String key=workspaceKey+project+"|";
        prefs.edit().putString(key+"account",reviewAccount).putString(key+"repo",remote.repo).putString(key+"branch",remote.branch)
                .putString(key+"head",head).apply();
    }
    private void forget() {
        String key=workspaceKey+project+"|";
        prefs.edit().remove(key+"account").remove(key+"repo").remove(key+"branch").remove(key+"head").apply();
    }
    private static String shortHead(String sha) { return sha.isEmpty()?"empty branch":sha.substring(0,Math.min(8,sha.length())); }
    private String target(Hub.Snapshot remote) {
        return remote.repo+"  ·  "+remote.branch+"  ·  "+shortHead(remote.head)
                +"\n"+(remote.user.isEmpty()?"Public read access":"Signed in as @"+remote.user);
    }
    private void github(boolean create) {
        Runnable exit=project==null ? this::list : this::projectScreen;
        screen(project==null?"Repositories":project,exit,create?"Create on GitHub":"GitHub sync");
        LinearLayout c=card(create?"NEW PRIVATE REPOSITORY":"CONNECTION");
        EditText repo=field(c,create?"Your login / repository":"Owner/repository or github.com URL",create?"":link("repo"));
        EditText branch=create?null:field(c,"Branch · blank uses GitHub’s default",link("branch"));
        ConnectionVault vault=new ConnectionVault(this);
        List<String> ids=new ArrayList<>(), labels=new ArrayList<>();
        ids.add(""); labels.add("Public read or save a new token");
        try {
            JSONArray profiles=vault.list();
            for(int i=0;i<profiles.length();i++){
                JSONObject entry=profiles.getJSONObject(i);
                ids.add(entry.getString("id"));
                labels.add(entry.getString("label")+" · @"+entry.getString("login"));
            }
        } catch(Exception error){alert("Check connection","Could not load saved accounts.");return;}
        Spinner choice=new Spinner(this);
        choice.setAdapter(new ArrayAdapter<String>(this,android.R.layout.simple_spinner_dropdown_item,labels));
        c.addView(choice);
        choice.setSelection(Math.max(0,ids.indexOf(link("account"))));
        EditText label=field(c,"New connection name (optional)","");
        EditText token=field(c,"Save a token or replace the selected one","");
        token.setInputType(InputType.TYPE_CLASS_TEXT|InputType.TYPE_TEXT_VARIATION_PASSWORD);
        token.setImportantForAutofill(View.IMPORTANT_FOR_AUTOFILL_NO_EXCLUDE_DESCENDANTS);
        token.setSaveEnabled(false);
        note(c,"Encrypted on this phone. Leave blank to reuse the selected account. Check the login before applying.");
        if(project!=null)action(c,"Use saved account for this folder",false,()->{
            String id=ids.get(choice.getSelectedItemPosition());
            if(id.isEmpty()||token.length()!=0){alert("Choose a saved account","Select a saved connection and leave the new token blank.");return;}
            try {
                String login=vault.profile(id).getString("login");
                if(!prefs.edit().putString(workspaceKey+project+"|account",id).commit())throw new IOException();
                toast("Selected @"+login+" for "+project);
            } catch(Exception error){alert("Check connection","Could not apply this connection. Select it again.");}
        });
        action(c,create?"Review creation":"Check repository",true,()->{
            String name=repo.getText().toString().trim(), secret=token.getText().toString().trim();
            String ref=branch==null?"":branch.getText().toString().trim();
            String account=ids.get(choice.getSelectedItemPosition()), title=label.getText().toString().trim();
            if(name.isEmpty()){repo.setError("Enter owner/repository");return;}
            if(create&&secret.isEmpty()&&account.isEmpty()){token.setError("Choose a connection or enter a token");return;}
            token.setText("");
            Runnable review=()->work("Verifying GitHub connection…",()->{
                JSONObject data=new JSONObject().put("remote",name).put("ref",ref).put("account",account);
                if(!secret.isEmpty()){
                    data.put("token",secret).put("label",title);
                    data.put("account",vault.save(data).getString("id"));
                }
                return new AbstractMap.SimpleEntry<String,Hub>(data.getString("account"),vault.connect(data));
            },pair->{
                reviewAccount=pair.getKey();
                Hub hub=pair.getValue();
                if(create){
                    confirm("Create private repository?",name+"\\n\\nCreates an empty personal repository. Files are sent only after a separate push review.","Create private",()->
                        work("Creating repository…",()->{hub.createPrivate();return hub.inspect();},remote->{
                            remember(remote,remote.head);compare(hub,remote);
                        }));
                } else work("Checking GitHub and branch…",hub::inspect,remote->compare(hub,remote));
            });
            if(!secret.isEmpty()&&!account.isEmpty())confirm("Replace saved token?",labels.get(choice.getSelectedItemPosition()),"Replace",review);
            else review.run();
        });
        action(c,"Remove selected token",false,()->{
            String account=ids.get(choice.getSelectedItemPosition());
            if(account.isEmpty()){toast("Select an account first.");return;}
            confirm("Forget saved token?","This removes the token from this phone for all linked projects.","Remove",
                ()->work("Removing connection…",()->vault.forget(account),done->github(create)));
        });
        if(!create&&project!=null&&!link("repo").isEmpty()){
            action(c,"Forget this connection",false,()->confirm("Forget GitHub connection?","Files on the phone and GitHub stay where they are.","Forget",()->{forget();projectScreen();}));
        }
        note(page,create?"Your token must allow creation for your personal account. For an organisation, create the repository on GitHub first."
                :"Sync compares working files to one branch. It preserves remote history and leaves files found on only one side in place. No force pushes or automatic deletions.");
    }
    private void compare(Hub hub,Hub.Snapshot remote) {
        screen("Connection",()->github(false),"Review GitHub");
        LinearLayout detail=card("DESTINATION");
        label(detail,target(remote),17,INK);
        note(detail,remote.blobs.size()+" files on GitHub");
        if(project==null) {
            note(detail,remote.head.isEmpty()?"The repository has no commits. Create a linked folder to add your first files."
                    :"Download this version into a new project folder. GitHub retains the branch history.");
            action(detail,remote.head.isEmpty()?"Create linked folder":"Download working files",true,()->
                work("Downloading and verifying files…",()->hub.pull(remote),
                    values->nameProject(values,remote.repo.substring(remote.repo.indexOf('/')+1),remote)));
            return;
        }
        String last=link("repo");
        if(!last.isEmpty()&&(!last.equalsIgnoreCase(remote.repo)||!link("branch").equals(remote.branch)))
            note(detail,"Changing the linked repository from "+last+" · "+link("branch")+".");
        else if(!last.isEmpty()&&!link("head").equals(remote.head))
            note(detail,"GitHub has moved since your last review. Check incoming changes before publishing.");
        action(detail,"Link only",false,()->{remember(remote,remote.head);projectScreen();});
        work("Comparing working files…",()->{
            Map<String,byte[]> send=new TreeMap<>();
            Set<String> receive=new TreeSet<>(remote.blobs.keySet());
            List<String> excluded=new ArrayList<>();
            PhoneIgnore rules=new PhoneIgnore(files);
            for (String path:files.keySet()) {
                if(Hub.blob(files.get(path)).equals(remote.blobs.get(path))) receive.remove(path);
                else if(!rules.reason(path,remote.blobs.keySet()).isEmpty()) excluded.add(path);
                else send.put(path,files.get(path));
            }
            return new Comparison(send,receive,excluded);
        },diff->{
            LinearLayout incoming=card("GITHUB → "+project);
            note(incoming,diff.receive.size()+" new or different files available to pull.");
            if(!diff.receive.isEmpty()) action(incoming,"Review pull",true,()->
                work("Verifying the GitHub snapshot…",()->{
                    Map<String,byte[]> downloaded=hub.pull(remote);
                    return WorkspaceFiles.overlay(files,downloaded);
                },diffs->review("Pull into "+project,target(remote),diffs,files.keySet(),false,selected->
                    work("Rechecking GitHub and local files…",()->{
                        Hub.Snapshot current=hub.inspect();
                        if(!remote.head.equals(current.head)||!remote.branch.equals(current.branch))
                            throw new IOException("GitHub changed. Check the repository again.");
                        storage.apply(project,files,selected); return selected;
                    },done->{Map<String,byte[]> updated=new TreeMap<>(files); updated.putAll(done); files=updated;
                        remember(remote,remote.head); projectScreen(); toast("Pulled "+done.size()+" files");}))));
            LinearLayout outgoing=card(project+" → GITHUB");
            note(outgoing,diff.send.size()+" new or different local files eligible to push.");
            if(diff.send.isEmpty()&&diff.excluded.isEmpty())return;
            if(remote.user.isEmpty()){
                note(outgoing,"Enter a token with Contents write access before publishing.");
                action(outgoing,"Change connection",false,()->github(false)); return;
            }
            EditText message=field(outgoing,"Commit message","Update "+project+" from Layaider");
            if(!diff.send.isEmpty())action(outgoing,"Review push",false,()->
                reviewOutgoing(remote,hub,diff.send,message,false));
            if(!diff.excluded.isEmpty()){
                Map<String,byte[]> ignored=new TreeMap<>();
                for(String path:diff.excluded)ignored.put(path,files.get(path));
                action(outgoing,"Ignored files · "+ignored.size(),false,()->
                    reviewOutgoing(remote,hub,ignored,message,true));
            }
        });
    }
    private void reviewOutgoing(Hub.Snapshot remote,Hub hub,Map<String,byte[]> options,EditText input,boolean override) {
        String message=input.getText().toString().trim();
        if(message.isEmpty()){input.setError("Add a commit message");return;}
        review(override?"Include ignored files":"Publish to GitHub",target(remote)+"\n"+message,options,remote.blobs.keySet(),true,selected->{
            Runnable publish=()->work("Rechecking and publishing to GitHub…",()->{
                if(!WorkspaceFiles.equal(files,storage.read(project)))throw new IOException("Files changed. Review again.");
                return hub.push(remote,selected,message,override?selected.keySet():Collections.emptySet());
            },sha->{remember(remote,sha);projectScreen();toast("Published "+shortHead(sha));});
            if(override)confirm("Publish ignored files?",target(remote)+"\n"+String.join("\n",selected.keySet()),"Confirm push",publish);
            else publish.run();
        });
    }
    private static final class Comparison {
        final Map<String,byte[]> send;
        final Set<String> receive;
        final List<String> excluded;
        Comparison(Map<String,byte[]> outgoing,Set<String> incoming,List<String> skipped){
            send=outgoing;receive=incoming;excluded=skipped;
        }
    }
    private void review(String title,String detail,Map<String,byte[]> options,Set<String> existing,
                        boolean push,Result<Map<String,byte[]>> apply) {
        if(options.isEmpty()) { alert("Up to date","No files to apply.");return; }
        final List<String> paths=new ArrayList<>(options.keySet());
        String[] labels=new String[paths.size()];
        boolean[] checked=new boolean[paths.size()];
        for(int i=0;i<paths.size();i++){
            String path=paths.get(i);
            labels[i]=(existing.contains(path)?"Replace   ":"Add   ")+path;
            checked[i]=!push && !existing.contains(path);
        }
        AlertDialog dialog=new AlertDialog.Builder(this).setTitle(title)
            .setMultiChoiceItems(labels,checked,(d,index,yes)->checked[index]=yes)
            .setNeutralButton(title.equals("Include ignored files")?null:"Select all",null).setNegativeButton("Cancel",null)
            .setPositiveButton("Review",null).show();
        if(!title.equals("Include ignored files"))dialog.getButton(AlertDialog.BUTTON_NEUTRAL).setOnClickListener(v->{
            boolean all=true;
            for(boolean b:checked) all &= b;
            for(int i=0;i<checked.length;i++) {checked[i]=!all;dialog.getListView().setItemChecked(i,!all);}
            ((Button)v).setText(all?"Select all":"Clear all");
        });
        dialog.getButton(AlertDialog.BUTTON_POSITIVE).setOnClickListener(v->{
            Map<String,byte[]> selected=new TreeMap<>();
            StringBuilder names=new StringBuilder();
            int replaced=0;
            for(int i=0;i<checked.length;i++) if(checked[i]){
                String path=paths.get(i); selected.put(path,options.get(path));
                if(existing.contains(path)) replaced++;
                names.append("\n").append(labels[i]);
            }
            if(selected.isEmpty()) {toast("Select at least one file.");return;}
            String details=detail+"\n\n"+selected.size()+" selected · "+replaced+" replacements · no deletions";
            if(push&&existing.isEmpty()&&selected.size()>1) details+="\nThe first push to an empty repository creates two commits.";
            confirm(title+"?",details+"\n"+names,(push?"Push":"Apply")+" files",()->{
                dialog.dismiss(); apply.show(selected);
            });
        });
    }
}
