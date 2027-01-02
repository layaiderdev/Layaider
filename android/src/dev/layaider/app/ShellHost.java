package dev.layaider.app;

import android.app.Activity;
import android.content.Context;
import android.content.SharedPreferences;
import android.net.Uri;
import android.view.View;
import android.view.ViewGroup;
import android.webkit.CookieManager;
import android.webkit.RenderProcessGoneDetail;
import android.webkit.WebChromeClient;
import android.webkit.WebMessage;
import android.webkit.WebMessagePort;
import android.webkit.WebResourceError;
import android.webkit.WebResourceRequest;
import android.webkit.WebResourceResponse;
import android.webkit.WebSettings;
import android.webkit.WebView;
import android.webkit.WebViewClient;
import java.io.ByteArrayInputStream;
import java.io.IOException;
import java.io.InputStream;
import java.util.HashMap;
import java.util.Iterator;
import java.util.Map;
import org.json.JSONArray;
import org.json.JSONException;
import org.json.JSONObject;

/**
 * Only the signed, packaged Harbour shell receives a request port. No file
 * paths, server HTML or GitHub responses are served from this origin.
 */
final class ShellHost {
    private static final String ORIGIN = "https://appassets.androidplatform.net";
    private static final String START = ORIGIN + "/desk.html";
    private static final String CSP = "default-src 'none'; script-src 'self'; "
            + "style-src 'self' 'unsafe-inline'; img-src 'self' data:; font-src 'self' data:; "
            + "connect-src https://layaider.themaptable.com; frame-src 'none'; frame-ancestors 'none'; worker-src 'none'; "
            + "object-src 'none'; base-uri 'none'; form-action 'none'";
    private final MainActivity activity;
    private final ViewGroup stage;
    private WebView web;
    private WebMessagePort channel;
    private boolean ready;
    private String pendingRoute;

    ShellHost(MainActivity activity, ViewGroup stage) {
        this.activity = activity;
        this.stage = stage;
    }

    @android.annotation.SuppressLint("SetJavaScriptEnabled")
    void open(int background) {
        try {
            if (web != null) {
                web.setVisibility(View.VISIBLE);
                web.onResume();
                if (ready && trusted(web.getUrl())) web.evaluateJavascript("window.dispatchEvent(new Event('desk-resume'))",null);
                return;
            }
            web = new WebView(activity);
            final WebView created = web;
            web.setBackgroundColor(background);
            WebSettings settings = web.getSettings();
            settings.setAllowFileAccess(false);
            settings.setAllowContentAccess(false);
            settings.setMixedContentMode(WebSettings.MIXED_CONTENT_NEVER_ALLOW);
            settings.setGeolocationEnabled(false);
            settings.setJavaScriptCanOpenWindowsAutomatically(false);
            settings.setSupportMultipleWindows(false);
            settings.setDomStorageEnabled(true);
            settings.setCacheMode(WebSettings.LOAD_NO_CACHE);
            settings.setJavaScriptEnabled(true);
            CookieManager.getInstance().setAcceptThirdPartyCookies(web, false);
            web.setWebViewClient(new Assets());
            web.setWebChromeClient(new WebChromeClient());
            web.setDownloadListener((url,agent,disposition,mime,length) -> { });
            stage.addView(web, -1, -1);
            web.loadUrl(START);
            web.postDelayed(() -> {
                if (web == created && !ready) broken("The workspace did not start. Retry or use the recovery tools.");
            }, 15000);
        } catch (RuntimeException | LinkageError failure) {
            broken("Android System WebView is unavailable. Update it or use the recovery tools.");
        }
    }

    boolean visible() { return web != null && web.getVisibility() == View.VISIBLE; }
    void hide() {
        if (web != null) {
            web.setVisibility(View.GONE);
            pause();
        }
    }
    void resume() {
        try {
            if (visible()) {
                web.onResume();
                deliverRoute();
            }
        }
        catch (RuntimeException | LinkageError failure) { broken("Unable to resume the workspace."); }
    }
    static boolean workspaceRoute(String route) {
        return route != null && route.matches("home|repos|files|git|sync|tools|services|inbox|settings|updates|devices"
                + "|aider|live|chathistory|servers|security|system|bashrc|dev|accounts|serviceSettings"
                + "|serverGit|serverSync|serverFiles|serverRepos"
                + "|guide-[a-z]{1,16}-(?:[0-9a-f]{1,8}|none)");
    }
    void panelResult(String route) {
        // A result can arrive before onResume or before the new shell has
        // established its port after Android reclaimed the previous activity.
        if (workspaceRoute(route)) pendingRoute = route;
    }
    private void deliverRoute() {
        if (pendingRoute == null || !ready || !visible() || !trusted(web.getUrl())) return;
        String route = pendingRoute;
        pendingRoute = null;
        web.evaluateJavascript("if(window.deskReturn)window.deskReturn(" + JSONObject.quote(route) + ")", null);
    }
    void pause() {
        try { if (web != null) web.onPause(); }
        catch (RuntimeException | LinkageError failure) { broken("Unable to pause the workspace."); }
    }
    void back() {
        final WebView current = web;
        if (!visible() || !ready) { activity.finish(); return; }
        current.evaluateJavascript("!!(window.deskBack && window.deskBack())", result -> {
            if (web == current && visible() && !"true".equals(result)) activity.finish();
        });
    }
    private void broken(String message) {
        close();
        if (!activity.isFinishing() && !activity.isDestroyed()) activity.showRecovery(message);
    }
    private void disconnect() {
        ready = false;
        WebMessagePort port = channel;
        channel = null;
        if (port != null) {
            try { port.close(); } catch (RuntimeException | LinkageError ignored) { }
        }
    }
    void close() {
        WebView old = web;
        web = null;
        pendingRoute = null;
        disconnect();
        if (old == null) return;
        try {
            if (old.getParent() instanceof ViewGroup) ((ViewGroup) old.getParent()).removeView(old);
            old.destroy();
        } catch (RuntimeException | LinkageError ignored) {
            // Recovery remains native even when the WebView provider is broken.
        }
    }
    static boolean trusted(String url) {
        return START.equals(url) || (url != null && url.startsWith(START + "#"));
    }

    private final class Assets extends WebViewClient {
        @Override public boolean shouldOverrideUrlLoading(WebView view, WebResourceRequest request) {
            return view != web || !request.isForMainFrame() || !trusted(request.getUrl().toString());
        }
        @Override public WebResourceResponse shouldInterceptRequest(WebView view, WebResourceRequest request) {
            if(!request.isForMainFrame() && "https://layaider.themaptable.com/api".equals(request.getUrl().toString())
               && ("OPTIONS".equals(request.getMethod()) || "POST".equals(request.getMethod()))) return null;
            return asset(request.getUrl(),request.getMethod(),request.isForMainFrame());
        }
        @Override public void onPageStarted(WebView view, String url, android.graphics.Bitmap icon) {
            if (view != web) return;
            disconnect();
            if (!trusted(url)) {
                view.stopLoading();
                broken("Navigation outside the installed app was blocked.");
            }
        }
        @Override public void onPageFinished(WebView view, String url) {
            if (view != web || !trusted(url) || !trusted(view.getUrl()) || channel != null) return;
            try {
                WebMessagePort[] ports = view.createWebMessageChannel();
                final WebMessagePort local = ports[0];
                channel = local;
                channel.setWebMessageCallback(new WebMessagePort.WebMessageCallback() {
                    @Override public void onMessage(WebMessagePort port, WebMessage request) {
                        if (local == channel && web == view && trusted(view.getUrl())) {
                            receive(local,request.getData());
                        }
                    }
                });
                view.postWebMessage(new WebMessage("layaider-port", new WebMessagePort[]{ports[1]}),Uri.parse(ORIGIN));
            } catch (RuntimeException | LinkageError failure) { broken("Cannot connect to the installed workspace."); }
        }
        @Override public void onReceivedError(WebView view, WebResourceRequest request, WebResourceError error) {
            if (view == web && request.isForMainFrame()) broken("Cannot open the installed workspace.");
        }
        @Override public void onReceivedHttpError(WebView view, WebResourceRequest request, WebResourceResponse error) {
            if (view == web && request.isForMainFrame()) broken("The workspace could not be found in this app.");
        }
        @Override public boolean onRenderProcessGone(WebView view, RenderProcessGoneDetail detail) {
            if (view == web) broken("Android closed the workspace. Reopen it below.");
            return true;
        }
    }

    private static WebResourceResponse blocked() {
        return new WebResourceResponse("text/plain","UTF-8",403,"Blocked",new HashMap<String,String>(),
                new ByteArrayInputStream(new byte[0]));
    }

    WebResourceResponse asset(Uri url, String method, boolean main) {
        if (!"GET".equals(method) || !"https".equals(url.getScheme())
                || !"appassets.androidplatform.net".equals(url.getEncodedAuthority())) return blocked();
        String path = url.getEncodedPath();
        if (path == null || (main && !trusted(url.toString()))) return blocked();
        final String mime;
        if (main) mime = "text/html";
        else if (path.matches("/[A-Za-z0-9_-]+[.]js")) mime = "application/javascript";
        else if (path.matches("/[A-Za-z0-9_-]+[.]css")) mime = "text/css";
        else if (path.matches("/[A-Za-z0-9_-]+[.]png")) mime = "image/png";
        else if (path.matches("/[A-Za-z0-9_-]+[.]svg")) mime = "image/svg+xml";
        else if (path.matches("/[A-Za-z0-9_-]+[.]woff2?")) mime = path.endsWith("2") ? "font/woff2" : "font/woff";
        else return blocked();
        try {
            InputStream input = activity.getAssets().open("harbour" + path);
            Map<String,String> headers = new HashMap<>();
            headers.put("Content-Security-Policy", CSP);
            headers.put("Cache-Control", "no-store");
            headers.put("X-Content-Type-Options", "nosniff");
            return new WebResourceResponse(mime,"UTF-8",200,"OK",headers,input);
        } catch (IOException unavailable) { return blocked(); }
    }

    private void receive(final WebMessagePort sender, String raw) {
        final int id;
        final String operation;
        final JSONObject args;
        if (raw == null) return;
        try {
            JSONObject json = new JSONObject(raw);
            id = json.getInt("id");
            operation = json.getString("op");
            JSONObject payload = json.optJSONObject("args");
            args = payload == null ? new JSONObject() : payload;
        } catch (JSONException invalid) { return; }
        ready = true;
        WorkspaceBridge.Reply reply = new WorkspaceBridge.Reply() {
            @Override public void ok(Object value) { answer("result",value); }
            @Override public void error(String problem) { answer("error",problem == null ? "Cannot complete request." : problem); }
            private void answer(String key,Object value) {
                activity.runOnUiThread(() -> {
                    if (sender != channel || activity.isDestroyed() || activity.isFinishing()) return;
                    try {
                        JSONObject json = new JSONObject().put("id",id).put(key,value == null ? JSONObject.NULL : value);
                        sender.postMessage(new WebMessage(json.toString()));
                    } catch (JSONException | RuntimeException | LinkageError failure) {
                        broken("The workspace connection was interrupted. Review any unfinished changes.");
                    }
                });
            }
        };
        try {
            if (!visible()) { reply.error("Return to the workspace to continue."); return; }
            activity.request(operation,args,reply);
            deliverRoute();
        } catch (Exception invalid) { reply.error("This action is unavailable. Please try again."); }
    }

    /** Only resolved hex colours and short role names leave the signed UI. */
    static final class Palette {
        private static final String KEY = "harbour-native-v2";
        private final JSONObject values = new JSONObject();
        private final String preset;
        private final JSONArray overrides;
        Palette(JSONObject input) {
            String pick = input.optString("preset","harbour");
            preset = ("dark".equals(pick) || "paper".equals(pick) || "midnight".equals(pick) || "ember".equals(pick) || "meadow".equals(pick)) ? pick : "harbour";
            JSONObject source = input.optJSONObject("colours");
            if (source != null && source.length() <= 512) {
                for (Iterator<String> names = source.keys(); names.hasNext(); ) {
                    String key = names.next(), value = source.optString(key,"");
                    if (key.matches("--[a-z0-9_-]{1,64}") && value.matches("#[a-fA-F0-9]{6}([a-fA-F0-9]{2})?")) {
                        try { values.put(key,value); } catch (JSONException ignored) { }
                    }
                }
            }
            JSONArray keys = input.optJSONArray("overrides");
            overrides = new JSONArray();
            if (keys == null) {
                for (Iterator<String> names = values.keys(); names.hasNext();) overrides.put(names.next());
            } else {
                for (int i = 0; i < Math.min(keys.length(),512); i++) {
                    String key = keys.optString(i,"");
                    if (values.has(key)) overrides.put(key);
                }
            }
        }
        private static SharedPreferences settings(Context app) { return app.getSharedPreferences("launcher", Context.MODE_PRIVATE); }
        static Palette read(Context app) {
            try { return new Palette(new JSONObject(settings(app).getString(KEY,"{}"))); }
            catch (JSONException invalid) { return new Palette(new JSONObject()); }
        }
        void save(Context app) throws JSONException {
            String current = new JSONObject().put("colours",values).put("overrides",overrides).put("preset",preset).toString();
            SharedPreferences prefs = settings(app);
            if (!current.equals(prefs.getString(KEY,""))) prefs.edit().putString(KEY,current).apply();
        }
        int colour(String key, int fallback) {
            String css = values.optString(key,"");
            if (css.isEmpty()) return fallback;
            int value = (int)Long.parseLong(css.substring(1),16);
            return css.length() == 7 ? (0xff000000 | value) : Integer.rotateRight(value,8);
        }
        @SuppressWarnings("deprecation")
        void system(Activity a) {
            int background = colour("--bg",0xfff2f6fa);
            int weight = 299*((background>>16)&255)+587*((background>>8)&255)+114*(background&255);
            View decor = a.getWindow().getDecorView();
            int flags = View.SYSTEM_UI_FLAG_LIGHT_STATUS_BAR | View.SYSTEM_UI_FLAG_LIGHT_NAVIGATION_BAR;
            int old = decor.getSystemUiVisibility();
            int next = (old & ~flags) | (weight >= 155000 ? flags : 0);
            if (old != next) decor.setSystemUiVisibility(next);
            if (android.os.Build.VERSION.SDK_INT < 35) {
                a.getWindow().setStatusBarColor(background);
                a.getWindow().setNavigationBarColor(background);
            }
        }
        // The optional dashboard never receives a message port. Apply only colour
        // data to its current page, without changing the server's saved preference.
        void applyDashboard(WebView page) {
            if (values.length() == 0) return;
            page.evaluateJavascript("(function(){const colours="+values+",names="+overrides+",preset='"+preset+"';"
                    +"const d=document.documentElement;d.dataset.palette=preset;d.style.colorScheme=['dark','midnight','ember'].includes(preset)?'dark':'light';"
                    +"for(const [k,v] of Object.entries(colours))d.style.setProperty(k,v);"
                    +"const keys=window.HARBOUR_PALETTE||{},overrides={};"
                    +"for(const k of names)if(Object.prototype.hasOwnProperty.call(keys,k))overrides[k]=colours[k];"
                    +"dispatchEvent(new StorageEvent('storage',{key:'layaider_theme_v2',newValue:JSON.stringify({preset,overrides})}));"
                    +"})()",null);
        }
    }
}
