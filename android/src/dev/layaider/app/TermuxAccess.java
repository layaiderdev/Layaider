package dev.layaider.app;

import android.app.Activity;
import android.app.PendingIntent;
import android.content.Intent;
import android.content.SharedPreferences;
import android.content.pm.PackageManager;
import android.content.pm.ProviderInfo;
import android.net.Uri;
import android.os.Bundle;
import android.os.Handler;
import android.os.Looper;
import android.provider.DocumentsContract;
import android.provider.Settings;
import android.util.Base64;
import java.io.*;
import java.nio.charset.StandardCharsets;
import java.util.Arrays;
import java.util.UUID;
import java.util.concurrent.ExecutorService;
import java.util.zip.ZipInputStream;
import java.util.zip.ZipEntry;
import org.json.JSONObject;

final class TermuxAccess {
    static final int PERMISSION_REQUEST=596, FILE_REQUEST=597;
    private static final String PERMISSION="com.termux.permission.RUN_COMMAND";
    private static final String DIR="/data/data/com.termux/files/";
    private static final String PREFIX="com.termux.RUN_COMMAND";
    private static final String AUTHORITY="com.termux.documents";
    private static final String CHECK=
        "cd \"$HOME\" || exit 1\n"+
        "printf 'LA2\\n'; for p in python3 git tmux; do if command -v \"$p\" >/dev/null; then echo yes; else echo no; fi; done\n"+
        "for p in .local/bin/layaider-start .local/bin/layaider-maintain; do "+
        "if [ -f \"$p\" ] && [ ! -L \"$p\" ] && [ -r \"$p\" ]; then "+
        "m=$(sed -n '2p' \"$p\"); case \"$m\" in '# Layaider '*) printf '%s\\n' \"$m\";; *) echo legacy;; esac; else echo missing; fi; done";
    private static TermuxAccess active;
    private final Activity app;
    private final Handler main=new Handler(Looper.getMainLooper());
    private final ExecutorService worker;
    private WorkspaceBridge.Reply pending;
    private String operation, edit, nonce;
    private boolean automatic;
    private PendingIntent result;
    private final Runnable timeout=()->fail("No command result. Open Termux, check external access and use a version with command callbacks (0.109+).");
    TermuxAccess(Activity app,ExecutorService worker){this.app=app;this.worker=worker;}
    private boolean installed(){return app.getPackageManager().getLaunchIntentForPackage("com.termux")!=null;}
    private boolean allowed(){return app.checkSelfPermission(PERMISSION)==PackageManager.PERMISSION_GRANTED;}
    private SharedPreferences prefs(){return app.getSharedPreferences("termux-file",0);}

    void request(String op,JSONObject args,WorkspaceBridge.Reply reply)throws Exception{
        if(op.equals("termuxState")){
            reply.ok(new JSONObject().put("installed",installed()).put("granted",allowed())
                .put("backup",prefs().contains("before")));return;
        }
        if(op.equals("termuxSettings")){
            app.startActivity(new Intent(Settings.ACTION_APPLICATION_DETAILS_SETTINGS,Uri.parse("package:"+app.getPackageName())));
            reply.ok(true);return;
        }
        if(op.equals("termuxHelper")){
            worker.execute(()->{
                try(ZipInputStream in=new ZipInputStream(app.getAssets().open("service.zip"))){
                    for(ZipEntry z;(z=in.getNextEntry())!=null;){
                        if("Layaider/src/termux_setup.py".equals(z.getName())){
                            reply.ok(new String(bytes(in),StandardCharsets.UTF_8));return;
                        }
                    }
                }catch(Exception ignored){}
                reply.error("Setup component unavailable. Reinstall the signed APK.");
            });return;
        }
        if(!installed()){reply.error("Install and open Termux first.");return;}
        if(pending!=null||active!=null){reply.error("Finish the current Termux check first.");return;}
        operation=op;pending=reply;automatic=args.optBoolean("automatic",false);
        if(args.has("expected"))expected=args.optString("expected","");
        try{
            if(op.equals("termuxFile")){
                edit=args.optString("action","");
                if(!edit.matches("enable|disable|restore")){fail("Unknown file action.");return;}
                Intent i=new Intent(Intent.ACTION_OPEN_DOCUMENT).addCategory(Intent.CATEGORY_OPENABLE).setType("*/*");
                i.addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION|Intent.FLAG_GRANT_WRITE_URI_PERMISSION);
                i.putExtra(DocumentsContract.EXTRA_INITIAL_URI,DocumentsContract.buildDocumentUri(AUTHORITY,DIR+"home/.termux"));
                app.startActivityForResult(i,FILE_REQUEST);return;
            }
            if(!allowed()){
                if(op.equals("termuxTest")||args.optBoolean("automatic",false)){
                    fail("Android command permission required. Open Server setup to allow access.");return;
                }
                app.requestPermissions(new String[]{PERMISSION},PERMISSION_REQUEST);return;
            }
            permitted();
        }catch(RuntimeException e){fail("Could not open Termux or the requested permission. Check Android settings.");}
    }
    void permissionResult(int[] results){
        if(pending==null||"termuxFile".equals(operation))return;
        if(results.length!=1||results[0]!=PackageManager.PERMISSION_GRANTED||!allowed()){
            fail("Android permission declined. Allow command access in Android settings or start manually.");return;
        }
        permitted();
    }
    private Intent command(String[] args,boolean background){
        Intent i=new Intent(PREFIX).setClassName("com.termux","com.termux.app.RunCommandService");
        i.putExtra(PREFIX+"_PATH",DIR+"usr/bin/bash");
        i.putExtra(PREFIX+"_ARGUMENTS",args);
        i.putExtra(PREFIX+"_WORKDIR",DIR+"home");
        i.putExtra(PREFIX+"_BACKGROUND",background);
        if(!background)i.putExtra(PREFIX+"_SESSION_ACTION","0");
        return i;
    }
    private void permitted(){
        if("termuxAllow".equals(operation)){success(true);return;}
        try{
            if(active!=null){fail("Another check is in progress.");return;}
            active=this;nonce=UUID.randomUUID().toString();
            Intent receive=new Intent(app,TermuxResult.class).setAction(nonce);
            int flags=PendingIntent.FLAG_ONE_SHOT|(android.os.Build.VERSION.SDK_INT>=31?PendingIntent.FLAG_MUTABLE:0);
            result=PendingIntent.getBroadcast(app,0,receive,flags);
            Intent i=command(new String[]{"--noprofile","--norc","-c",CHECK},true);
            i.putExtra(PREFIX+"_PENDING_INTENT",result);
            main.postDelayed(timeout,15000);
            if(app.startService(i)==null)fail("Termux command service unavailable. Open Termux first.");
        }catch(RuntimeException e){fail("Cannot run the check. Open Termux and allow Android command access.");}
    }
    static void receive(Intent data){
        TermuxAccess t=active;
        if(t==null||data==null||!t.nonce.equals(data.getAction()))return;
        try{t.readResult(data.getBundleExtra("result"));}
        catch(Exception e){t.fail("Unexpected Termux result. Test command access again.");}
    }
    private void readResult(Bundle b)throws Exception{
        if(b==null||b.getInt("err",0)>0||b.getInt("exitCode",-1)!=0){
            String message=b==null?"":b.getString("errmsg","");
            fail(message!=null&&message.contains("allow-external-app")?"Termux blocked external apps. Enable access in Server setup.":
                 "Termux rejected the test. Check command access and open Termux once.");return;
        }
        String[] lines=b.getString("stdout","").trim().split("\\r?\\n");
        if(lines.length!=6||!lines[0].equals("LA2")){fail("Unrecognised command response. Review Termux setup.");return;}
        for(int i=4;i<6;i++)if(!lines[i].matches("missing|legacy|# Layaider (termux|debian) [a-zA-Z0-9._/-]{1,160} [0-9]{1,5}")){
            fail("Launcher profile unreadable. Repair setup.");return;
        }
        if(operation.equals("termuxTest")){
            success(new JSONObject().put("python",lines[1].equals("yes")).put("git",lines[2].equals("yes"))
                .put("tmux",lines[3].equals("yes")).put("start",lines[4]).put("maintain",lines[5]));return;
        }
        boolean maintain="maintainTermux".equals(operation);
        if(!maintain&&!"startTermuxService".equals(operation)){fail("Unknown launcher.");return;}
        if(lines[maintain?5:4].equals("missing")){fail("Missing "+(maintain?"maintenance":"startup")+" launcher. Repair setup.");return;}
        String marker=lines[maintain?5:4];
        if(expected!=null&&!expected.equals(marker)&&(automatic||!"legacy".equals(marker))){
            fail("Launcher differs from the selected profile. Match or repair it in Server setup.");return;
        }
        Intent launch=command(new String[]{DIR+"home/.local/bin/"+(maintain?"layaider-maintain":"layaider-start")},!maintain);
        if(app.startService(launch)==null){fail("Termux could not start the launcher.");return;}
        success(new JSONObject().put("marker",marker));
    }
    private String expected;
    private void success(Object value){WorkspaceBridge.Reply r=pending;close();if(r!=null)r.ok(value);}
    private void fail(String message){WorkspaceBridge.Reply r=pending;close();if(r!=null)r.error(message);}
    void close(){
        main.removeCallbacks(timeout);if(result!=null)result.cancel();
        result=null;pending=null;expected=null;
        if(active==this)active=null;
    }
    private static byte[] bytes(InputStream input)throws IOException{
        if(input==null)throw new IOException("Document unavailable.");
        ByteArrayOutputStream out=new ByteArrayOutputStream();
        byte[] block=new byte[4096];
        for(int n;(n=input.read(block))!=-1;){
            if(out.size()+n>TermuxProperties.LIMIT)throw new IOException("Document too large.");
            out.write(block,0,n);
        }
        return out.toByteArray();
    }
    void fileResult(int code,Intent data){
        if(pending==null||!"termuxFile".equals(operation))return;
        Uri uri=data==null?null:data.getData();
        if(code!=Activity.RESULT_OK||uri==null){fail("No file selected. Use Copy and open Termux if the folder is hidden.");return;}
        final String action=edit;
        worker.execute(()->{
            try{
                String status=editFile(uri,action);
                main.post(()->success(status));
            }catch(Exception e){main.post(()->fail(e instanceof IOException?e.getMessage():"File access denied. Use Copy and open Termux."));}
        });
    }
    private byte[] read(Uri uri)throws IOException{
        try(InputStream f=app.getContentResolver().openInputStream(uri)){return bytes(f);}
    }
    private void write(Uri uri,byte[] data)throws IOException{
        try(OutputStream out=app.getContentResolver().openOutputStream(uri,"wt")){
            if(out==null)throw new IOException("No write access.");
            out.write(data);out.flush();
        }
        if(!Arrays.equals(read(uri),data))throw new IOException("Write verification failed.");
    }
    private String encode(byte[] data){return Base64.encodeToString(data,Base64.NO_WRAP);}
    private String editFile(Uri uri,String action)throws Exception{
        ProviderInfo provider=app.getPackageManager().resolveContentProvider(AUTHORITY,0);
        if(!"content".equals(uri.getScheme())||!AUTHORITY.equals(uri.getAuthority())||
            provider==null||!"com.termux".equals(provider.packageName)||
            !DocumentsContract.isDocumentUri(app,uri)||!TermuxProperties.validPath(DocumentsContract.getDocumentId(uri)))
            throw new IOException("Choose .termux/termux.properties in Termux only. If hidden, use Copy and open Termux.");
        byte[] before=read(uri);
        boolean restore=action.equals("restore");
        if(restore&&!encode(before).equals(prefs().getString("after",null)))
            throw new IOException("File changed or no matching picker backup. Restore stopped.");
        byte[] next=restore?Base64.decode(prefs().getString("before",""),Base64.NO_WRAP):
            TermuxProperties.change(before,action.equals("enable"));
        if(Arrays.equals(before,next))return "Already configured. Test command access.";
        if(!Arrays.equals(before,read(uri)))throw new IOException("File changed. Choose it again.");
        if(!restore&&!prefs().edit().putString("before",encode(before)).putString("after",encode(next)).commit())
            throw new IOException("Could not save backup. File unchanged.");
        try{write(uri,next);}
        catch(Exception failure){
            try{write(uri,before);}catch(Exception rollback){
                throw new IOException("Write and rollback failed. Inspect termux.properties before continuing.");
            }
            throw new IOException("Write failed. The original file was restored.");
        }
        if(restore)prefs().edit().clear().commit();
        return "Settings saved. Run termux-reload-settings in Termux if needed, then test access.";
    }
}
