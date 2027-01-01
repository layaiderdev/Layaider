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
import android.provider.Settings;
import android.text.InputType;
import android.view.Gravity;
import android.view.View;
import android.view.WindowInsets;
import android.widget.Button;
import android.widget.CheckBox;
import android.widget.EditText;
import android.widget.ImageView;
import android.widget.FrameLayout;
import android.widget.LinearLayout;
import android.widget.ScrollView;
import android.widget.TextView;
import android.widget.Toast;
import java.io.IOException;
import java.io.InputStream;
import java.io.OutputStream;
import java.net.HttpURLConnection;
import java.net.URL;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import org.json.JSONObject;

/** Open the installed interface immediately. Native recovery stays available without WebView. */
public final class MainActivity extends Activity {
    private static final int INK = 0xff15293c, SEA = 0xff056a68, SLATE = 0xff55697b;
    private static final int WHITE = 0xffffffff, PALE = 0xffdff3ef, WALL = 0xfff2f6fa;
    private static final int SAVE_SERVICE = 102, SERVICE_PANEL = 103;
    private static final long DAY = 86400000L;
    private static final ExecutorService updates = Executors.newSingleThreadExecutor();
    private final ExecutorService local = Executors.newSingleThreadExecutor();
    private SharedPreferences preferences;
    private TextView connection, updateMessage, serviceMessage, location;
    private Button address, check, fetch, install;
    private CheckBox auto;
    private LinearLayout container;
    private ReleaseClient client;
    private UpdatePolicy.Asset available;
    private boolean downloaded, busy, downloading, updateFailed;
    private String installPhase = "";
    private int port;
    private String namespace;
    private WorkspaceBridge bridge;
    private ShellHost shell;
    private ShellHost.Palette palette;
    private FrameLayout stage;
    private ScrollView recovery;
    private TextView recoveryMessage;
    private final java.util.List<Runnable> repaints = new java.util.ArrayList<>();

    @Override public void onCreate(Bundle state) {
        super.onCreate(state);
        preferences = getSharedPreferences("launcher", MODE_PRIVATE);
        port = preferences.getInt("port",7070);
        try {
            client = new ReleaseClient(this);
            namespace = client.repo + "/" + client.version + "/";
        } catch (Exception error) {
            Toast.makeText(this,"Release information is missing. Reinstall from GitHub.",Toast.LENGTH_LONG).show();
        }
        palette = ShellHost.Palette.read(this);
        stage = new FrameLayout(this);
        recovery = new ScrollView(this);
        recovery.setVisibility(View.GONE);
        recovery.setFillViewport(true);
        stage.addView(recovery,-1,-1);
        container = new LinearLayout(this);
        container.setOrientation(LinearLayout.VERTICAL);
        container.setPadding(dp(16),dp(24),dp(16),dp(20));
        recovery.addView(container,-1,-2);
        limitWidth();
        LinearLayout title = new LinearLayout(this);
        title.setGravity(Gravity.CENTER_VERTICAL);
        ImageView mark = new ImageView(this);
        mark.setImageDrawable(getApplicationInfo().loadIcon(getPackageManager()));
        title.addView(mark,dp(44),dp(44));
        TextView heading = text(title,"Layaider",28,INK,true);
        heading.setPadding(dp(12),0,0,0);
        container.addView(title,-1,-2);

        recoveryMessage = text(container,"Workspace recovery",16,SLATE,false);
        button(container,"Return to Layaider",true,v -> openShell());

        LinearLayout workspace = card();
        text(workspace,"ON THIS PHONE",12,SEA,true);
        text(workspace,"Repositories",22,INK,true);
        location = text(workspace,"",15,SLATE,false);
        button(workspace,"Open repositories",true,v -> startActivity(new Intent(this, WorkspaceActivity.class)));
        text(workspace,"Create, import and edit files or sync with GitHub. No server required.",14,SLATE,false);

        if (client != null) {
            LinearLayout android = card();
            text(android,"ANDROID APP",12,SEA,true);
            text(android,"Installed   v" + client.version,19,INK,true);
            text(android,"Stable releases from " + client.repo,14,SLATE,false);
            updateMessage = text(android,"",15,INK,false);
            check = button(android,"Check for updates",false,v -> checkUpdates(true));
            fetch = button(android,"Download release",true,v -> download());
            install = button(android,"Install update",true,v -> beginInstall());
            auto = new CheckBox(this);
            auto.setText("Check daily when I open Layaider");
            repaints.add(() -> auto.setTextColor(palette.colour("--text",INK)));
            auto.setTextSize(14);
            auto.setMinHeight(dp(48));
            auto.setChecked(preferences.getBoolean("automatic",true));
            auto.setOnCheckedChangeListener((b,on) -> {
                preferences.edit().putBoolean("automatic",on).apply();
                if (on) checkUpdates(false);
            });
            android.addView(auto,-1,-2);
            button(android,"GitHub releases ↗",false,v -> browser("https://github.com/"+client.repo+"/releases"));
            restoreCheck();
        }

        LinearLayout server = card();
        text(server,"OPTIONAL TOOLS",12,SEA,true);
        text(server,"Service dashboard",19,INK,true);
        connection = text(server,"Connect to an optional local service for additional development tools.",15,SLATE,false);
        address = button(server,"",false,v -> settings());
        address.setContentDescription("Change local service port");
        button(server,"Check service",false,v -> probe());
        button(server,"Open dashboard",false,v -> startActivity(new Intent(this, DashboardActivity.class).putExtra("port",port)));
        setAddress();
        if (client != null) {
            serviceMessage = text(server,"Optional service   v" + client.version,15,SLATE,false);
            button(server,"Save service ZIP",false,v -> saveService());
            button(server,"Setup and update help",false,v -> help());
        }
        setContentView(stage);
        if (Build.VERSION.SDK_INT >= 30) {
            getWindow().setDecorFitsSystemWindows(false);
            Modern.insets(stage);
        }
        if (Build.VERSION.SDK_INT >= 33) SystemBack.attach(this);
        paint();
        openShell();
    }

    private void paint() {
        stage.setBackgroundColor(palette.colour("--bg",WALL));
        recovery.setBackgroundColor(palette.colour("--bg",WALL));
        palette.system(this);
        for (Runnable paint : repaints) paint.run();
    }

    private void openShell() {
        try {
            if (bridge == null) bridge = new WorkspaceBridge(this);
            if (shell == null) shell = new ShellHost(this,stage);
            recovery.setVisibility(View.GONE);
            shell.open(palette.colour("--bg",WALL));
        } catch (Exception | LinkageError failure) {
            showRecovery("Could not initialise the Android workspace. Retry or use the tools below.");
        }
    }
    void showRecovery(String message) {
        if (shell != null && shell.visible()) shell.hide();
        recoveryMessage.setText(message);
        recovery.setVisibility(View.VISIBLE);
        recovery.scrollTo(0,0);
    }

    private static final class SystemBack {
        static void attach(MainActivity a) {
            a.getOnBackInvokedDispatcher().registerOnBackInvokedCallback(
                    android.window.OnBackInvokedDispatcher.PRIORITY_DEFAULT,a::back);
        }
    }

    private void back() {
        if (shell != null && shell.visible()) shell.back();
        else finish();
    }
    @Override public void onBackPressed() { back(); }

    private JSONObject updateState() throws org.json.JSONException {
        if ("waiting".equals(installPhase) && System.currentTimeMillis()-preferences.getLong("installStarted",0)>900000L) {
            completeInstall("unknown","Installation unconfirmed. Check the installed version before retrying.");
        }
        return new JSONObject().put("installPhase",installPhase).put("version",client == null ? "" : client.version)
                .put("repo",client == null ? "" : client.repo)
                .put("status",client == null ? "Update information is missing." : updateMessage.getText().toString())
                .put("available",available == null ? "" : available.version)
                .put("downloaded",downloaded).put("busy",busy).put("failed",updateFailed)
                .put("received",downloading&&client!=null?client.received:0).put("total",downloading&&available!=null?available.size:0)
                .put("checkedAt",preferences.getLong(namespace+"checked",0))
                .put("automatic",preferences.getBoolean("automatic",true)).put("port",port)
                .put("serviceStatus",serviceMessage == null ? "" : serviceMessage.getText().toString());
    }

    void request(String operation, JSONObject args, WorkspaceBridge.Reply reply) throws Exception {
        switch (operation) {
            case "theme":
                palette = new ShellHost.Palette(args);
                palette.save(this);
                paint();
                reply.ok(true);
                return;
            case "guideLink": {
                String target;
                switch (args.getString("link")) {
                    case "termux": target="https://github.com/termux/termux-app#installation"; break;
                    case "boot": target="https://github.com/termux/termux-boot"; break;
                    case "debian": target="https://github.com/termux/proot-distro"; break;
                    case "aider": target="https://aider.chat/docs/install.html"; break;
                    case "releases": target="https://github.com/layaiderdev/Layaider/releases/latest"; break;
                    case "github":
                        String slug=args.getString("slug"), part=args.getString("part");
                        if(!slug.matches("[a-zA-Z0-9-]+/[a-zA-Z0-9_.-]+")||slug.endsWith("/.")||slug.endsWith("/..")
                            || !part.matches("actions(/runs/[0-9]+)?|releases(/new)?")) {
                            reply.error("Check the GitHub destination.");return;
                        }
                        target="https://github.com/"+slug+"/"+part;break;
                    default: reply.error("Unknown guide.");return;
                }
                startActivity(new Intent(Intent.ACTION_VIEW,Uri.parse(target)));
                reply.ok(true);return;
            }
            case "openTermux": {
                Intent terminal=getPackageManager().getLaunchIntentForPackage("com.termux");
                if(terminal==null){reply.error("Install Termux first.");return;}
                startActivity(terminal);reply.ok(true);return;
            }
            case "maintainTermux":
            case "startTermuxService": {
                boolean maintenance="maintainTermux".equals(operation);
                String permission="com.termux.permission.RUN_COMMAND";
                if(getPackageManager().getLaunchIntentForPackage("com.termux")==null){
                    reply.error("Install and open Termux first.");return;
                }
                if(checkSelfPermission(permission)!=android.content.pm.PackageManager.PERMISSION_GRANTED){
                    requestPermissions(new String[]{permission},596);
                    reply.error("Allow Termux command access and tap Start again, or run the launch command in Termux.");return;
                }
                String prefix="/data/data/com.termux/files/";
                Intent start=new Intent("com.termux.RUN_COMMAND");
                start.setClassName("com.termux","com.termux.app.RunCommandService");
                start.putExtra("com.termux.RUN_COMMAND_PATH",prefix+"usr/bin/bash");
                start.putExtra("com.termux.RUN_COMMAND_ARGUMENTS",new String[]{prefix+"home/.local/bin/"+(maintenance?"layaider-maintain":"layaider-start")});
                start.putExtra("com.termux.RUN_COMMAND_WORKDIR",prefix+"home");
                start.putExtra("com.termux.RUN_COMMAND_BACKGROUND",!maintenance);
                if(maintenance)start.putExtra("com.termux.RUN_COMMAND_SESSION_ACTION","0");
                try {
                    if(startService(start)==null)throw new IllegalStateException();
                    reply.ok(true);
                } catch(RuntimeException e){reply.error("Open Termux, check command permission and run the saved launcher manually.");}
                return;
            }
            case "recovery":
                reply.ok(true);
                showRecovery("Recovery tools are available while the workspace is hidden.");
                return;
            case "advanced": case "browser":
                int requested = args.has("port") ? args.getInt("port") : port;
                if (requested < 1 || requested > 65535) {
                    reply.error("Use a port from 1 to 65535.");
                    return;
                }
                if ("browser".equals(operation)) {
                    // Home opens only the root of the local service. The shell
                    // cannot pass through a URL, path or external intent.
                    try {
                        startActivity(new Intent(Intent.ACTION_VIEW,Uri.parse(DashboardActivity.origin(requested)))
                                .addCategory(Intent.CATEGORY_BROWSABLE));
                        reply.ok(true);
                    } catch (RuntimeException missing) {
                        reply.error("No browser is available.");
                    }
                    return;
                }
                String tab = args.optString("tab", "status");
                if (!DashboardActivity.serverTab(tab)) {
                    reply.error("Unknown service screen.");
                    return;
                }
                port = requested;
                preferences.edit().putInt("port",port).apply();
                setAddress();
                startActivityForResult(new Intent(this,DashboardActivity.class)
                        .putExtra("port",port).putExtra("tab",tab)
                        .putExtra("panel",args.optBoolean("panel",false)), SERVICE_PANEL);
                reply.ok(true);
                return;
            case "updates": reply.ok(updateState()); return;
            case "automatic": case "check": case "download": case "install": case "serviceZip":
                if (client == null) { reply.error("Update information is missing."); return; }
                if ("automatic".equals(operation)) auto.setChecked(args.getBoolean("enabled"));
                if ("check".equals(operation)) checkUpdates(true);
                if ("download".equals(operation)) download();
                if ("install".equals(operation)) beginInstall();
                if ("serviceZip".equals(operation)) saveService();
                reply.ok(updateState());
                return;
            default: bridge.request(operation,args,reply);
        }
    }

    private void setAddress() { address.setText("127.0.0.1:" + port + "    ·    Change port"); }
    private void settings() {
        EditText input = new EditText(this);
        input.setInputType(InputType.TYPE_CLASS_NUMBER);
        input.setText(String.valueOf(port));
        input.setSelectAllOnFocus(true);
        AlertDialog dialog = new AlertDialog.Builder(this).setTitle("Local service port")
                .setMessage("Use the port shown when the service starts. The default is 7070.")
                .setView(input).setNegativeButton("Cancel",null).setPositiveButton("Save",null).show();
        dialog.getButton(AlertDialog.BUTTON_POSITIVE).setOnClickListener(v -> {
            try {
                int value = Integer.parseInt(input.getText().toString().trim());
                if (value < 1 || value > 65535) throw new NumberFormatException();
                preferences.edit().putInt("port",value).apply();
                port = value; setAddress(); dialog.dismiss(); probe();
            } catch (NumberFormatException invalid) { input.setError("Use a port from 1 to 65535."); }
        });
    }

    @Override public void onResume() {
        super.onResume();
        location.setText(getSharedPreferences("workspace", MODE_PRIVATE).getString("label","Choose a folder to get started"));
        if (shell != null) shell.resume();
        InstallResult.resume(this);
        if (client == null) return;
        controls();
        if (auto.isChecked() && !downloaded && installPhase.isEmpty()) checkUpdates(false);
    }
    @Override public void onPause() {
        InstallResult.pause(this);
        if (shell != null) shell.pause();
        super.onPause();
    }
    @Override protected void onDestroy() {
        if (shell != null) shell.close();
        if (bridge != null) bridge.close();
        local.shutdownNow();
        super.onDestroy();
    }

    private void probe() {
        final int target = port;
        local.execute(() -> {
            HttpURLConnection c = null;
            String status = "No service at this port. Repositories work independently.";
            runOnUiThread(() -> connection.setText("Checking optional service…"));
            try {
                c = (HttpURLConnection)new URL("http://127.0.0.1:" + target + "/api/ping").openConnection();
                c.setConnectTimeout(1800); c.setReadTimeout(2500);
                c.setInstanceFollowRedirects(false);
                c.setUseCaches(false);
                try (InputStream in = c.getInputStream()) {
                    JSONObject info = new JSONObject(ReleaseClient.readText(in,4096));
                    if (info.getBoolean("ok") && info.has("pid") && info.has("boot")) {
                        String build = info.optString("version","");
                        status = "Service online" + (build.matches("[0-9.]{1,22}") ? "   ·   v"+build : "");
                    } else status = "Check the service port";
                }
            } catch (Exception ignored) { /* Independent of the Android updater. */ }
            finally { if (c != null) c.disconnect(); }
            final String label = status;
            runOnUiThread(() -> {
                if (!isDestroyed() && target == port) connection.setText(label);
            });
        });
    }

    private void restoreCheck() {
        try {
            String previous = preferences.getString(namespace+"version","");
            if (!previous.isEmpty() && UpdatePolicy.code(previous) > UpdatePolicy.code(client.version)) {
                available = new UpdatePolicy.Asset(client.repo,previous,UpdatePolicy.download(client.repo,previous),
                        "uploaded",preferences.getString(namespace+"hash",""),preferences.getLong(namespace+"size",0));
            }
        } catch (Exception invalid) { available = null; }
        updateMessage.setText(available == null ? preferences.getString(namespace+"status","Check for a newer release.") : "Available   v"+available.version);
        String target = preferences.getString("installVersion","");
        if (!target.isEmpty()) {
            String outcome=preferences.getString("installOutcome","unknown");
            if (target.equals(client.version)) {
                completeInstall("installed","Installed v"+target+" verified on launch.");
                preferences.edit().remove("installVersion").apply();
                return;
            }
            if ("waiting".equals(outcome) || "installed".equals(outcome)) {
                completeInstall("unknown","Update not yet confirmed. Check Android and the installed version before retrying.");
            } else completeInstall(outcome, preferences.getString("installNote","Installation unconfirmed."));
            return;
        }
        if (available != null) {
            final UpdatePolicy.Asset asset = available;
            busy = true;
            updates.execute(() -> {
                boolean valid = client.cached(asset);
                runOnUiThread(() -> {
                    if (isDestroyed()) return;
                    downloaded = valid;
                    complete((valid ? "Verified download   v" : "Available   v") + asset.version);
                    if (auto.isChecked()) checkUpdates(false);
                });
            });
        }
        controls();
    }

    private void controls() {
        check.setEnabled(!busy);
        fetch.setEnabled(!busy);
        install.setEnabled(!busy);
        fetch.setVisibility(available != null && !downloaded ? View.VISIBLE : View.GONE);
        install.setVisibility(downloaded ? View.VISIBLE : View.GONE);
        if (downloaded) install.setText(getPackageManager().canRequestPackageInstalls() ? "Install verified update" : "Allow installs from Layaider");
    }

    private void checkUpdates(boolean manual) {
        if (busy) return;
        long now = System.currentTimeMillis(), last = preferences.getLong(namespace+"checked",0);
        long elapsed = now - last;
        long backoff = preferences.getBoolean(namespace+"failed",false) ? 15 * 60 * 1000L : DAY;
        if (elapsed >= 0 && elapsed < (manual ? 60000L : backoff)) {
            if (manual) toast("Recently checked. Allow one minute between release checks.");
            return;
        }
        preferences.edit().putLong(namespace+"checked",now).putBoolean(namespace+"failed",true).apply();
        installPhase="";
        preferences.edit().remove("installVersion").apply();
        updateMessage.setText("Checking GitHub…");
        updateFailed=false; busy = true; controls();
        updates.execute(() -> {
            try {
                UpdatePolicy.Asset result = client.check();
                String status = result == null ? "Up to date at last check." : "Available   v"+result.version;
                boolean cached = result != null && client.cached(result);
                preferences.edit().putBoolean(namespace+"failed",false).putString(namespace+"version",result==null?"":result.version)
                        .putString(namespace+"hash",result==null?"":"sha256:"+result.digest)
                        .putLong(namespace+"size",result==null?0:result.size).putString(namespace+"status",status).apply();
                runOnUiThread(() -> {
                    if (isDestroyed()) return;
                    available = result;
                    downloaded = cached;
                    complete(cached ? "Verified download   v"+result.version : status);
                });
            } catch (Exception error) {
                String status = failure(error);
                preferences.edit().putString(namespace+"status",status).apply();
                runOnUiThread(() -> {updateFailed=true;complete(status);});
            }
        });
    }

    private void download() {
        final UpdatePolicy.Asset asset = available;
        if (busy || asset == null) return;
        updateFailed=false; busy = true; controls();
        installPhase="";
        preferences.edit().remove("installVersion").apply();
        client.received=0;downloading=true;
        updateMessage.setText("Downloading and checking v" + asset.version + "…");
        updates.execute(() -> {
            try {
                client.download(asset);
                runOnUiThread(() -> {
                    downloaded = true;
                    complete("Verified v" + asset.version + " against GitHub and this app’s signing certificate.");
                });
            } catch (Exception error) { runOnUiThread(() -> {updateFailed=true;complete(failure(error));}); }
        });
    }

    private void beginInstall() {
        if (busy || !downloaded) return;
        if (!getPackageManager().canRequestPackageInstalls()) {
            try {
                startActivity(new Intent(Settings.ACTION_MANAGE_UNKNOWN_APP_SOURCES, Uri.parse("package:"+getPackageName())));
            } catch (RuntimeException missing) { toast("Allow Layaider under Install unknown apps in Android settings."); }
            return;
        }
        final UpdatePolicy.Asset asset = available;
        updateFailed=false; busy = true; controls();
        installPhase="waiting";
        preferences.edit().putString("installVersion",asset.version).putString("installOutcome","waiting")
                .putLong("installStarted",System.currentTimeMillis()).apply();
        updateMessage.setText("Sending the verified APK to Android…");
        updates.execute(() -> {
            try {
                client.install(asset);
                runOnUiThread(() -> {
                    if (busy && "waiting".equals(installPhase)) {
                        downloaded = false;
                        completeInstall("waiting","Waiting for Android to confirm installation.");
                    }
                });
            } catch (Exception error) {
                runOnUiThread(() -> { downloaded = false; completeInstall("failed",failure(error)); });
            }
        });
    }
    private void completeInstall(String phase,String text) {
        installPhase=phase;
        updateFailed="failed".equals(phase);
        preferences.edit().putString("installOutcome",phase).putString("installNote",text).apply();
        complete(text);
        if ("waiting".equals(phase)) {
            busy=true;
            controls();
        }
    }
    void installResult(Intent prompt,String status,String outcome) {
        downloaded = false;
        if (client != null) completeInstall(outcome,status);
        if (prompt != null) {
            try { startActivity(prompt); }
            catch (RuntimeException blocked) { completeInstall("failed","Android could not open the installer. Try again."); }
        }
    }
    private String failure(Exception problem) {
        if (problem.getClass() == IOException.class && problem.getMessage() != null) return problem.getMessage();
        return "Could not verify this update. Check connectivity and storage, then try again.";
    }
    private void complete(String text) {
        if (isDestroyed()) return;
        busy = false;downloading=false;
        updateMessage.setText(text);
        controls();
    }

    private void saveService() {
        try {
            startActivityForResult(new Intent(Intent.ACTION_CREATE_DOCUMENT).addCategory(Intent.CATEGORY_OPENABLE)
                    .setType("application/zip").putExtra(Intent.EXTRA_TITLE,"Layaider-Service-v"+client.version+".zip"),SAVE_SERVICE);
        } catch (RuntimeException missing) { toast("Open GitHub releases to download the service ZIP."); }
    }
    @Override protected void onActivityResult(int request,int result,Intent data) {
        super.onActivityResult(request,result,data);
        if (request == SERVICE_PANEL) {
            if (result == RESULT_OK && data != null && shell != null)
                shell.panelResult(data.getStringExtra("route"));
            return;
        }
        if (request != SAVE_SERVICE) {
            if (bridge != null) bridge.activityResult(request,result,data);
            return;
        }
        if (client == null || result != RESULT_OK || data == null || data.getData() == null) return;
        final Uri target = data.getData();
        if (!"content".equals(target.getScheme())) return;
        serviceMessage.setText("Saving service ZIP…");
        local.execute(() -> {
            try {
                try (InputStream in = getAssets().open("service.zip");
                     OutputStream out = getContentResolver().openOutputStream(target,"wt")) {
                    if (out == null) throw new IOException();
                    byte[] block = new byte[32768]; int n;
                    while ((n=in.read(block)) != -1) out.write(block,0,n);
                    out.flush();
                }
                runOnUiThread(() -> serviceMessage.setText("ZIP saved. Use the service’s local path in Settings → Layaider updates."));
            } catch (Exception failed) {
                runOnUiThread(() -> serviceMessage.setText("The ZIP could not be saved. Try another folder."));
            }
        });
    }
    private void help() {
        new AlertDialog.Builder(this).setTitle("Layaider service")
                .setMessage("Open repositories works on its own. Use the dashboard only for the optional Python service.\n\nFor an existing installation, start Layaider in Termux or Debian and use its port. For a new installation see docs/SETUP.md in the service ZIP.\n\nThe service has its own workspace. Copy working files to the Android repository folder or sync using GitHub. Back up local commits separately.")
                .setPositiveButton("Done",null).show();
    }
    private void browser(String url) {
        try { startActivity(new Intent(Intent.ACTION_VIEW,Uri.parse(url))); }
        catch (RuntimeException absent) { toast("No browser is available."); }
    }
    private void toast(String message) { Toast.makeText(this,message,Toast.LENGTH_LONG).show(); }

    private static final class Modern {
        static void insets(View root) {
            root.setOnApplyWindowInsetsListener((view,w) -> {
                android.graphics.Insets i = w.getInsets(WindowInsets.Type.systemBars() | WindowInsets.Type.displayCutout() | WindowInsets.Type.ime());
                view.setPadding(i.left,i.top,i.right,i.bottom);
                return WindowInsets.CONSUMED;
            });
        }
    }
    @Override public void onConfigurationChanged(android.content.res.Configuration c) {
        super.onConfigurationChanged(c);
        limitWidth();
    }
    private void limitWidth() {
        int space = dp(Math.max(16,(getResources().getConfiguration().screenWidthDp - 560)/2));
        container.setPadding(space,dp(24),space,dp(24));
    }
    private int dp(int n) { return Math.round(n * getResources().getDisplayMetrics().density); }
    private GradientDrawable rounded(int colour,int radius) {
        GradientDrawable shape = new GradientDrawable();
        shape.setCornerRadius(dp(radius)); shape.setColor(colour);
        return shape;
    }
    private LinearLayout card() {
        LinearLayout box = new LinearLayout(this);
        box.setOrientation(LinearLayout.VERTICAL); box.setPadding(dp(18),dp(14),dp(18),dp(18));
        repaints.add(() -> {
            GradientDrawable surface = rounded(palette.colour("--card",palette.colour("--surface",WHITE)),18);
            surface.setStroke(dp(1),palette.colour("--card-edge",0xffdde5ed));
            box.setBackground(surface);
        });
        LinearLayout.LayoutParams params = new LinearLayout.LayoutParams(-1,-2);
        params.topMargin = dp(16); container.addView(box,params);
        return box;
    }
    private TextView text(LinearLayout parent,String value,int size,int colour,boolean bold) {
        TextView label = new TextView(this);
        label.setTextSize(size); label.setText(value);
        String role = colour == SLATE ? "--muted" : colour == SEA ? "--accent" : "--text";
        repaints.add(() -> label.setTextColor(palette.colour(role,colour)));
        label.setTypeface(Typeface.create(bold ? "sans-serif-medium" : "sans-serif",Typeface.NORMAL));
        label.setPadding(0,dp(4),0,dp(4));
        parent.addView(label,-1,-2);
        return label;
    }
    private Button button(LinearLayout box,String title,boolean primary,View.OnClickListener onClick) {
        Button button = new Button(this);
        button.setAllCaps(false); button.setText(title); button.setTextSize(15);
        repaints.add(() -> {
            button.setTextColor(palette.colour(primary ? "--primary-text" : "--secondary-text",primary ? WHITE : SEA));
            button.setBackground(rounded(palette.colour(primary ? "--primary" : "--secondary",primary ? SEA : PALE),11));
        });
        button.setMinHeight(dp(48)); button.setPadding(dp(10),dp(9),dp(10),dp(9));
        button.setOnClickListener(onClick);
        LinearLayout.LayoutParams params = new LinearLayout.LayoutParams(-1,-2);
        params.topMargin = dp(9);
        box.addView(button,params);
        return button;
    }
}
