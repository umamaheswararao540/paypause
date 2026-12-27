package in.paypause.app;

import android.app.Activity;
import android.content.Intent;
import android.net.Uri;
import android.os.Bundle;
import android.webkit.JavascriptInterface;
import android.webkit.ValueCallback;
import android.webkit.WebChromeClient;
import android.webkit.WebResourceRequest;
import android.webkit.WebResourceResponse;
import android.webkit.WebSettings;
import android.webkit.WebView;
import android.webkit.WebViewClient;
import org.json.JSONObject;
import java.io.ByteArrayOutputStream;
import java.io.IOException;
import java.io.InputStream;
import java.io.OutputStream;
import java.net.HttpURLConnection;
import java.net.URL;

/** Shows the bundled web app. Assets are served from a private https origin. */
public class MainActivity extends Activity {
    private static final String HOST = "appassets.androidplatform.net";
    private static final int PICK = 1;
    private WebView web;
    private ValueCallback<Uri[]> picker;
    private String sharedText = "";
    private volatile Uri sharedFile;
    private volatile boolean pageReady;

    @Override
    protected void onCreate(Bundle state) {
        super.onCreate(state);
        web = new WebView(this);
        setContentView(web);
        getWindow().setStatusBarColor(0xFFFFFFFF);
        getWindow().getDecorView().setSystemUiVisibility(android.view.View.SYSTEM_UI_FLAG_LIGHT_STATUS_BAR);
        getWindow().setNavigationBarColor(0xFF000000);
        WebSettings s = web.getSettings();
        s.setJavaScriptEnabled(true);
        s.setDomStorageEnabled(true);
        s.setAllowFileAccess(false);
        web.addJavascriptInterface(new Bridge(), "Android");

        web.setWebViewClient(new WebViewClient() {
            @Override
            public WebResourceResponse shouldInterceptRequest(WebView view, WebResourceRequest request) {
                Uri u = request.getUrl();
                if (!HOST.equals(u.getHost())) return null;
                String path = u.getPath().substring(1);
                if (path.isEmpty()) path = "index.html";
                try {
                    if (path.equals("shared-file") && sharedFile != null) {
                        return new WebResourceResponse(getContentResolver().getType(sharedFile), null,
                                getContentResolver().openInputStream(sharedFile));
                    }
                    return new WebResourceResponse(mime(path), "utf-8", getAssets().open(path));
                } catch (IOException | SecurityException e) {
                    return new WebResourceResponse("text/plain", "utf-8", 404, "Not found", null,
                            new java.io.ByteArrayInputStream(new byte[0]));
                }
            }

            @Override
            @SuppressWarnings("deprecation")
            public boolean shouldOverrideUrlLoading(WebView view, String url) {
                Uri u = Uri.parse(url);
                if (HOST.equals(u.getHost())) return false;
                String scheme = u.getScheme();
                // Only web links and the dialer leave the app. UPI links are never opened.
                if ("https".equals(scheme) || "tel".equals(scheme)) {
                    Intent i = new Intent("tel".equals(scheme) ? Intent.ACTION_DIAL : Intent.ACTION_VIEW, u);
                    try { startActivity(i); } catch (android.content.ActivityNotFoundException ignored) { }
                }
                return true;
            }
        });

        web.setWebChromeClient(new WebChromeClient() {
            @Override
            public boolean onShowFileChooser(WebView view, ValueCallback<Uri[]> callback, FileChooserParams params) {
                if (picker != null) picker.onReceiveValue(null);
                picker = callback;
                Intent i = new Intent(Intent.ACTION_GET_CONTENT);
                i.addCategory(Intent.CATEGORY_OPENABLE);
                i.setType("video/*");
                try {
                    startActivityForResult(i, PICK);
                } catch (android.content.ActivityNotFoundException e) {
                    picker = null;
                    return false;
                }
                return true;
            }
        });

        read(getIntent());
        web.loadUrl("https://" + HOST + "/index.html");
    }

    private static String mime(String path) {
        if (path.endsWith(".html")) return "text/html";
        if (path.endsWith(".js")) return "text/javascript";
        if (path.endsWith(".css")) return "text/css";
        if (path.endsWith(".json") || path.endsWith(".webmanifest")) return "application/json";
        if (path.endsWith(".png")) return "image/png";
        if (path.endsWith(".woff2")) return "font/woff2";
        if (path.endsWith(".wasm")) return "application/wasm";
        return "application/octet-stream";
    }

    private void read(Intent intent) {
        if (intent == null || !Intent.ACTION_SEND.equals(intent.getAction())) return;
        CharSequence t = intent.getCharSequenceExtra(Intent.EXTRA_TEXT);
        Object stream = intent.getParcelableExtra(Intent.EXTRA_STREAM);
        sharedText = t == null ? "" : t.toString();
        Uri uri = stream instanceof Uri ? (Uri) stream : null;
        // Accept content URIs only, so another app cannot make us read our own private files.
        sharedFile = uri != null && "content".equals(uri.getScheme()) ? uri : null;
    }

    private void deliver() {
        if (!pageReady || (sharedText.isEmpty() && sharedFile == null)) return;
        web.evaluateJavascript("window.receiveShare(" + JSONObject.quote(sharedText) + "," + (sharedFile != null) + ")", null);
        sharedText = "";
    }

    private class Bridge {
        /** "on", "needs-access" or "off". */
        @JavascriptInterface
        public String watchState() {
            try {
                getPackageManager().getServiceInfo(new android.content.ComponentName(MainActivity.this, WatchService.class), 0);
            } catch (android.content.pm.PackageManager.NameNotFoundException e) {
                return "unsupported";
            }
            if (!WatchService.on(MainActivity.this)) return "off";
            String allowed = android.provider.Settings.Secure.getString(getContentResolver(), "enabled_notification_listeners");
            return allowed != null && allowed.contains(getPackageName() + "/") ? "on" : "needs-access";
        }

        @JavascriptInterface
        public void setWatch(boolean on) {
            getSharedPreferences("watch", MODE_PRIVATE).edit().putBoolean("on", on).apply();
            if (!on) return;
            runOnUiThread(new Runnable() {
                public void run() {
                    if (android.os.Build.VERSION.SDK_INT >= 33) {
                        requestPermissions(new String[] {"android.permission.POST_NOTIFICATIONS"}, 2);
                    }
                }
            });
        }

        @JavascriptInterface
        public void openNotificationAccess() {
            try {
                startActivity(new Intent("android.settings.ACTION_NOTIFICATION_LISTENER_SETTINGS"));
            } catch (android.content.ActivityNotFoundException ignored) { }
        }

        @JavascriptInterface
        public void openAppInfo() {
            startActivity(new Intent(android.provider.Settings.ACTION_APPLICATION_DETAILS_SETTINGS,
                    Uri.parse("package:" + getPackageName())));
        }

        @JavascriptInterface
        public void openSebi(String upiId) {
            startActivity(new Intent(MainActivity.this, VerifyActivity.class).putExtra("upi", upiId));
        }

        @JavascriptInterface
        public void copy(String text) {
            ((android.content.ClipboardManager) getSystemService(CLIPBOARD_SERVICE))
                    .setPrimaryClip(android.content.ClipData.newPlainText("PayPause", text));
        }

        @JavascriptInterface
        public boolean saveKey(String key) { return KeyVault.save(MainActivity.this, key); }

        @JavascriptInterface
        public boolean hasKey() { return KeyVault.load(MainActivity.this) != null; }

        @JavascriptInterface
        public void deleteKey() { KeyVault.delete(MainActivity.this); }

        /** The key is added here and is never handed to the page. */
        @JavascriptInterface
        public void gemini(final int id, final String body) {
            new Thread(new Runnable() {
                public void run() {
                    int status = 0;
                    String reply = "";
                    HttpURLConnection c = null;
                    try {
                        c = (HttpURLConnection) new URL("https://generativelanguage.googleapis.com/v1beta/interactions").openConnection();
                        c.setInstanceFollowRedirects(false);
                        c.setConnectTimeout(20000);
                        c.setReadTimeout(120000);
                        c.setDoOutput(true);
                        c.setRequestProperty("Content-Type", "application/json");
                        c.setRequestProperty("x-goog-api-key", KeyVault.load(MainActivity.this));
                        OutputStream o = c.getOutputStream();
                        o.write(body.getBytes("UTF-8"));
                        o.close();
                        status = c.getResponseCode();
                        InputStream in = status < 400 ? c.getInputStream() : c.getErrorStream();
                        ByteArrayOutputStream out = new ByteArrayOutputStream();
                        byte[] buf = new byte[8192];
                        for (int n; in != null && (n = in.read(buf)) > 0; ) out.write(buf, 0, n);
                        reply = out.toString("UTF-8");
                    } catch (Exception e) {
                        status = 0;
                    } finally {
                        if (c != null) c.disconnect();
                    }
                    final String js = "window.nativeReply(" + id + "," + status + "," + JSONObject.quote(reply) + ")";
                    runOnUiThread(new Runnable() {
                        public void run() { web.evaluateJavascript(js, null); }
                    });
                }
            }).start();
        }

        @JavascriptInterface
        public void ready() {
            pageReady = true;
            runOnUiThread(new Runnable() {
                public void run() { deliver(); }
            });
        }
    }

    @Override
    protected void onNewIntent(Intent intent) {
        super.onNewIntent(intent);
        read(intent);
        deliver();
    }

    @Override
    protected void onActivityResult(int request, int result, Intent data) {
        if (request != PICK || picker == null) return;
        picker.onReceiveValue(result == RESULT_OK && data != null && data.getData() != null ? new Uri[] {data.getData()} : null);
        picker = null;
    }

    @Override
    public void onBackPressed() {
        if (web.canGoBack()) web.goBack(); else moveTaskToBack(true);
    }
}
