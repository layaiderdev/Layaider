package dev.layaider.app;

import android.app.Activity;
import android.content.ActivityNotFoundException;
import android.content.Intent;
import android.content.res.ColorStateList;
import android.graphics.drawable.ColorDrawable;
import android.graphics.drawable.RippleDrawable;
import android.net.Uri;
import android.os.Build;
import android.os.Bundle;
import android.provider.DocumentsContract;
import android.view.Gravity;
import android.view.View;
import android.view.ViewGroup;
import android.view.Window;
import android.view.WindowInsets;
import android.view.WindowManager;
import android.webkit.CookieManager;
import android.webkit.DownloadListener;
import android.webkit.RenderProcessGoneDetail;
import android.webkit.ValueCallback;
import android.webkit.WebChromeClient;
import android.webkit.WebResourceError;
import android.webkit.WebResourceRequest;
import android.webkit.WebResourceResponse;
import android.webkit.WebSettings;
import android.webkit.WebView;
import android.webkit.WebViewClient;
import android.widget.Button;
import android.widget.LinearLayout;
import android.widget.TextView;
import android.widget.Toast;

import org.json.JSONObject;
import org.json.JSONTokener;

import java.io.ByteArrayInputStream;
import java.io.IOException;
import java.io.OutputStream;
import java.nio.charset.StandardCharsets;
import java.util.Collections;
import java.util.UUID;

/** A separate, unprivileged view of the optional loopback dashboard. */
public final class DashboardActivity extends Activity {
    private static final int IMPORT = 61, EXPORT = 62;
    private static final int THEME_LIMIT = 256 * 1024;
    private static final int FILL = ViewGroup.LayoutParams.MATCH_PARENT;
    private static final int WRAP = ViewGroup.LayoutParams.WRAP_CONTENT;
    private String authority;
    private String base, start;
    private boolean panel;
    private LinearLayout bar;
    private LinearLayout root;
    private ShellHost.Palette palette;
    private WebView web;
    private TextView offline;
    private ValueCallback<Uri[]> importCallback;
    private byte[] exportBytes;
    private String exportKey;

    static boolean serverTab(String tab) {
        return tab != null && tab.matches("status|git|sync|repos|connections|files|aider|live|chathistory"
                + "|servers|security|system|bashrc|dev|settings");
    }

    static String origin(int port) {
        // Chromium omits the port suffix for the default HTTP port.
        return port == 80 ? "http://127.0.0.1/" : "http://127.0.0.1:" + port + "/";
    }

    @Override protected void onCreate(Bundle state) {
        super.onCreate(state);
        int port = getIntent().getIntExtra("port", 7070);
        String tab = getIntent().getStringExtra("tab");
        if (port < 1 || port > 65535 || (tab != null && !serverTab(tab))) {
            finish();
            return;
        }
        panel = getIntent().getBooleanExtra("panel",false);
        base = origin(port);
        authority = Uri.parse(base).getEncodedAuthority();
        start = base + (panel ? "?panel=1" : "") + (tab == null ? "" : "#" + tab);
        palette = ShellHost.Palette.read(this);
        root = new LinearLayout(this);
        root.setOrientation(LinearLayout.VERTICAL);
        root.setBackgroundColor(palette.colour("--bg",0xfff2f6fa));
        bar = new LinearLayout(this);
        bar.setGravity(Gravity.CENTER_VERTICAL);
        bar.setBackgroundColor(palette.colour("--header",0xffdff3ef));
        bar.addView(action("‹  Layaider", new View.OnClickListener() {
            @Override public void onClick(View v) { finish(); }
        }), new LinearLayout.LayoutParams(0, WRAP, 1.2f));
        bar.addView(action("Reload", new View.OnClickListener() {
            @Override public void onClick(View v) { loadDashboard(); }
        }), new LinearLayout.LayoutParams(0, WRAP, 0.9f));
        root.addView(bar, FILL, WRAP);

        offline = new TextView(this);
        offline.setTextColor(palette.colour("--text",0xff15293c));
        offline.setTextSize(17);
        offline.setPadding(dp(24), dp(24), dp(24), dp(24));
        offline.setGravity(Gravity.CENTER);
        offline.setVisibility(View.GONE);
        root.addView(offline, new LinearLayout.LayoutParams(FILL, 0, 1));

        // PhoneWindow installs its decor in setContentView. Set up insets only afterwards.
        setContentView(root);
        configureInsets(root);
        palette.system(this);
        if (Build.VERSION.SDK_INT >= 33) ModernBack.register(this);
        loadDashboard();
    }

    private int dp(int n) {
        return Math.round(n * getResources().getDisplayMetrics().density);
    }

    private Button action(String title, View.OnClickListener click) {
        Button button = new Button(this);
        button.setBackground(new RippleDrawable(ColorStateList.valueOf(palette.colour("--header-text",0xff056a68) & 0x00ffffff | 0x28000000),
                null, new ColorDrawable(0xffffffff)));
        button.setStateListAnimator(null);
        button.setText(title);
        button.setAllCaps(false);
        button.setTextColor(palette.colour("--header-text",0xff056a68));
        button.setTextSize(14);
        button.setMinWidth(dp(44));
        button.setMinHeight(dp(44));
        button.setPadding(dp(4), dp(5), dp(4), dp(5));
        button.setOnClickListener(click);
        return button;
    }

    @SuppressWarnings("deprecation")
    private void configureInsets(View root) {
        Window window = getWindow();
        window.setSoftInputMode(WindowManager.LayoutParams.SOFT_INPUT_ADJUST_RESIZE);
        if (Build.VERSION.SDK_INT >= 30) {
            ModernInsets.apply(window, root);
        }
    }

    private static final class ModernInsets {
        static void apply(Window window, View root) {
            window.setDecorFitsSystemWindows(false);
            // The Harbour theme already sets the appearance of both system bars.
            root.setOnApplyWindowInsetsListener(new View.OnApplyWindowInsetsListener() {
                @Override public WindowInsets onApplyWindowInsets(View v, WindowInsets insets) {
                    android.graphics.Insets i = insets.getInsets(WindowInsets.Type.systemBars()
                            | WindowInsets.Type.displayCutout() | WindowInsets.Type.ime());
                    v.setPadding(i.left, i.top, i.right, i.bottom);
                    return WindowInsets.CONSUMED;
                }
            });
        }
    }

    private static final class ModernBack {
        static void register(final DashboardActivity activity) {
            activity.getOnBackInvokedDispatcher().registerOnBackInvokedCallback(
                    android.window.OnBackInvokedDispatcher.PRIORITY_DEFAULT,
                    new android.window.OnBackInvokedCallback() {
                        @Override public void onBackInvoked() { activity.handleBack(); }
                    });
        }
    }

    @Override public void onBackPressed() { handleBack(); }

    private void handleBack() {
        if (web == null || web.getVisibility() != View.VISIBLE || !dashboardPage(web.getUrl())) {
            finish();
            return;
        }
        // Delegate overlay dismissal to Layaider's own Escape handlers before
        // leaving the panel. Never activate a confirmation.
        final WebView current = web;
        current.evaluateJavascript("(function(){"
                + "var d=document.querySelector('dialog[open]');if(d){d.close();return true;}"
                + "if(!document.querySelector('#hcPickShield,.lk-confirm-ov,#repoList:not([hidden]),"
                + "#qsOverlay:not([hidden]),body.live-zen,#docsOverlay:not([hidden]),"
                + "#gitBackdrop:not([hidden]),#notifPanel:not([hidden]),.layer:not([hidden]),"
                + "#drawer.open'))return false;"
                + "(document.activeElement||document).dispatchEvent(new KeyboardEvent('keydown',"
                + "{key:'Escape',bubbles:true,cancelable:true}));return true;})()",
                new ValueCallback<String>() {
                    @Override public void onReceiveValue(String result) {
                        if (web != current || "true".equals(result)) return;
                        if (!panel && web.canGoBack()) web.goBack();
                        else finish();
                    }
                });
    }

    private boolean local(Uri uri) {
        // Check the full encoded authority, including the literal port.
        return "http".equals(uri.getScheme()) && authority.equals(uri.getEncodedAuthority());
    }

    private boolean dashboardPage(String url) {
        if (url == null) return false;
        Uri uri = Uri.parse(url);
        return local(uri) && ("/".equals(uri.getEncodedPath()) || "/index.html".equals(uri.getEncodedPath()));
    }

    private void loadDashboard() {
        if (isFinishing() || isDestroyed()) return;
        try {
            if (web == null) {
                web = new WebView(this);
                web.setBackgroundColor(palette.colour("--bg",0xfff2f6fa));
                configureWebView();
                root.addView(web, new LinearLayout.LayoutParams(FILL, 0, 1));
            }
            offline.setVisibility(View.GONE);
            bar.setVisibility(panel ? View.GONE : View.VISIBLE);
            web.setVisibility(View.VISIBLE);
            web.loadUrl(start);
        } catch (RuntimeException | LinkageError failure) {
            showWebViewFailure("Android System WebView could not open the dashboard ("
                    + failure.getClass().getSimpleName() + ").");
        }
    }

    private void showWebViewFailure(String reason) {
        releaseWebView();
        bar.setVisibility(View.VISIBLE);
        offline.setText(reason + "\n\nTap Reload to try again, or return to Home for the browser option.");
        offline.setVisibility(View.VISIBLE);
    }

    private void openBrowser(Uri uri) {
        try {
            startActivity(new Intent(Intent.ACTION_VIEW, uri).addCategory(Intent.CATEGORY_BROWSABLE));
        } catch (ActivityNotFoundException noBrowser) {
            message("No browser is available.");
        }
    }

    @android.annotation.SuppressLint("SetJavaScriptEnabled")
    private void configureWebView() {
        final WebSettings settings = web.getSettings();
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
        web.setWebViewClient(new LocalClient());
        web.setWebChromeClient(new WebChromeClient() {
            @Override public boolean onShowFileChooser(WebView view, ValueCallback<Uri[]> callback,
                                                      FileChooserParams params) {
                if (!dashboardPage(view.getUrl()) || params.getMode() != FileChooserParams.MODE_OPEN
                        || importCallback != null || exportBytes != null) {
                    callback.onReceiveValue(null);
                    return true;
                }
                importCallback = callback;
                Intent picker = new Intent(Intent.ACTION_OPEN_DOCUMENT).addCategory(Intent.CATEGORY_OPENABLE)
                        .setType("application/json");
                try { startActivityForResult(picker, IMPORT); }
                catch (ActivityNotFoundException e) {
                    finishImport(null);
                    message("Open the dashboard in Browser to import a theme.");
                }
                return true;
            }
        });
        web.setDownloadListener(new DownloadListener() {
            @Override public void onDownloadStart(String url, String agent, String disposition,
                                                   String type, long length) {
                exportTheme(url);
            }
        });
    }

    private final class LocalClient extends WebViewClient {
        @Override public boolean shouldOverrideUrlLoading(WebView view, WebResourceRequest request) {
            Uri url = request.getUrl();
            if (view != web || view.getVisibility() != View.VISIBLE
                    || !request.isForMainFrame() || isFinishing() || isDestroyed()) return true;
            // This unprivileged surface can return only a known screen name
            // following a tap. No URL, parameters or JavaScript cross over.
            String prefix = base + "desk.html#";
            if (panel && url.toString().startsWith(prefix)) {
                String route = url.toString().substring(prefix.length());
                if (request.hasGesture() && "GET".equals(request.getMethod()) && dashboardPage(view.getUrl())
                        && ShellHost.workspaceRoute(route)) {
                    setResult(RESULT_OK, new Intent().putExtra("route", route));
                    finish();
                }
                return true;
            }
            if (dashboardPage(url.toString())) return false;
            if (request.hasGesture() && !local(url)
                    && "https".equals(url.getScheme()) && url.getHost() != null
                    && url.getEncodedUserInfo() == null) openBrowser(url);
            return true;
        }

        @Override public WebResourceResponse shouldInterceptRequest(WebView view, WebResourceRequest request) {
            Uri url = request.getUrl();
            if (request.isForMainFrame()) {
                if ("GET".equals(request.getMethod()) && dashboardPage(url.toString())) return null;
            } else if (local(url) || url.toString().startsWith("data:font/woff;base64,")) return null;
            return new WebResourceResponse("text/plain", "UTF-8", 403, "Blocked",
                    Collections.<String,String>emptyMap(), new ByteArrayInputStream(new byte[0]));
        }

        @Override public void onPageStarted(WebView view, String url, android.graphics.Bitmap icon) {
            if (view != web) return;
            finishImport(null);
            exportKey = null;
            if (!dashboardPage(url)) {
                view.stopLoading();
                showOffline();
            }
        }

        @Override public void onPageFinished(WebView view, String url) {
            if (view == web && dashboardPage(url) && dashboardPage(view.getUrl())) palette.applyDashboard(view);
        }

        @Override public void onReceivedError(WebView view, WebResourceRequest request,
                                              WebResourceError error) {
            if (view == web && request.isForMainFrame()) showOffline();
        }

        @Override public void onReceivedHttpError(WebView view, WebResourceRequest request,
                                                  WebResourceResponse error) {
            if (view == web && request.isForMainFrame()) showOffline();
        }

        @Override public boolean onRenderProcessGone(WebView view, RenderProcessGoneDetail detail) {
            // A dead renderer cannot be reused. Keep the native controls for a manual retry.
            if (view == web) showWebViewFailure("Android closed the dashboard's web page.");
            return true;
        }
    }

    private void showOffline() {
        if (web != null) web.setVisibility(View.GONE);
        bar.setVisibility(View.VISIBLE);
        offline.setText("Cannot reach Layaider at " + authority
                + ".\n\nStart the optional service in Termux or Debian and tap Reload, or return to Layaider to check the port.");
        offline.setVisibility(View.VISIBLE);
    }

    private void message(String text) {
        if (!isFinishing() && !isDestroyed()) Toast.makeText(this, text, Toast.LENGTH_LONG).show();
    }

    private void finishImport(Uri uri) {
        ValueCallback<Uri[]> callback = importCallback;
        importCallback = null;
        if (callback != null) callback.onReceiveValue(uri == null ? null : new Uri[]{uri});
    }

    // A blob URL only exists inside its WebView. Read just the current page's
    // bounded theme JSON as a value, without exposing an Android JS interface.
    private void exportTheme(String url) {
        String prefix = "blob:" + base;
        if (url == null || !url.startsWith(prefix) || !url.substring(prefix.length()).matches("[0-9a-fA-F-]{36}")
                || web == null || !dashboardPage(web.getUrl()) || importCallback != null
                || exportKey != null || exportBytes != null) {
            message("Use Browser for this download.");
            return;
        }
        final String key = "__theme_" + UUID.randomUUID().toString().replace("-", "");
        exportKey = key;
        web.evaluateJavascript("(function(){var k='" + key + "';window[k]=null;"
                + "fetch(" + JSONObject.quote(url) + ").then(function(r){return r.blob()})"
                + ".then(function(b){if(b.type!=='application/json'||b.size>" + THEME_LIMIT
                + ")throw Error();return b.text()})"
                + ".then(function(t){window[k]=t}).catch(function(){window[k]=false})})()", null);
        readExport(key, 40);
    }

    private void readExport(final String key, final int attempts) {
        if (web == null || !key.equals(exportKey)) return;
        web.postDelayed(new Runnable() {
            @Override public void run() {
                if (web == null || !key.equals(exportKey)) return;
                web.evaluateJavascript("(function(){var v=window." + key + ";if(v!==null)delete window."
                        + key + ";return v})()", new ValueCallback<String>() {
                    @Override public void onReceiveValue(String value) {
                        if (web == null || !key.equals(exportKey)) return;
                        if ("null".equals(value) && attempts > 1) {
                            readExport(key, attempts - 1);
                            return;
                        }
                        exportKey = null;
                        try {
                            Object text = new JSONTokener(value).nextValue();
                            if (!(text instanceof String) || !dashboardPage(web.getUrl())) throw new IOException();
                            byte[] bytes = ((String)text).getBytes(StandardCharsets.UTF_8);
                            if (bytes.length > THEME_LIMIT) throw new IOException();
                            JSONObject theme = new JSONObject((String)text);
                            if (theme.getInt("version") != 2 || theme.optJSONObject("tokens") == null)
                                throw new IOException();
                            String name = theme.getString("name");
                            if (!name.matches("[a-zA-Z0-9 _-]{1,60}")) name = "Theme";
                            exportBytes = bytes;
                            startActivityForResult(new Intent(Intent.ACTION_CREATE_DOCUMENT)
                                    .addCategory(Intent.CATEGORY_OPENABLE).setType("application/json")
                                    .putExtra(Intent.EXTRA_TITLE, "Layaider-" + name + ".json"), EXPORT);
                        } catch (Exception invalid) {
                            exportBytes = null;
                            message("Open the dashboard in Browser to export a theme.");
                        }
                    }
                });
            }
        }, 75);
    }

    @Override protected void onActivityResult(int requestCode, int resultCode, Intent data) {
        super.onActivityResult(requestCode, resultCode, data);
        Uri picked = resultCode == RESULT_OK && data != null ? data.getData() : null;
        if (picked != null && (!"content".equals(picked.getScheme()) || picked.getAuthority() == null
                || !DocumentsContract.isDocumentUri(this, picked))) picked = null;
        if (requestCode == IMPORT) {
            finishImport(web != null && dashboardPage(web.getUrl()) ? picked : null);
        } else if (requestCode == EXPORT) {
            final byte[] bytes = exportBytes;
            exportBytes = null;
            if (picked == null || bytes == null) return;
            final Uri destination = picked;
            new Thread(new Runnable() {
                @Override public void run() {
                    boolean saved;
                    try (OutputStream out = getContentResolver().openOutputStream(destination, "wt")) {
                        if (out == null) throw new IOException();
                        out.write(bytes);
                        saved = true;
                    } catch (IOException | RuntimeException e) { saved = false; }
                    final boolean done = saved;
                    runOnUiThread(new Runnable() {
                        @Override public void run() {
                            message(done ? "Theme exported." : "Could not save this theme. Try another folder.");
                        }
                    });
                }
            }, "Layaider theme export").start();
        }
    }

    @Override protected void onPause() {
        if (web != null) web.onPause();
        super.onPause();
    }

    @Override protected void onResume() {
        super.onResume();
        if (web != null) web.onResume();
    }

    private void releaseWebView() {
        WebView old = web;
        web = null;
        exportKey = null;
        if (old == null) return;
        try {
            finishImport(null);
        } catch (RuntimeException | LinkageError ignored) {
            // A renderer that has already exited can no longer accept a file result.
        }
        if (old.getParent() instanceof ViewGroup) ((ViewGroup) old.getParent()).removeView(old);
        try {
            old.destroy();
        } catch (RuntimeException | LinkageError ignored) {
            // A broken WebView provider must not take down the native retry controls.
        }
    }

    @Override protected void onDestroy() {
        releaseWebView();
        super.onDestroy();
    }
}
