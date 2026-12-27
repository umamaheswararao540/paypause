package in.paypause.app;

import android.app.Activity;
import android.content.Intent;
import android.net.Uri;
import android.net.http.SslError;
import android.os.Bundle;
import android.view.View;
import android.webkit.SslErrorHandler;
import android.webkit.WebResourceError;
import android.webkit.WebResourceRequest;
import android.webkit.WebResourceResponse;
import android.webkit.WebSettings;
import android.webkit.WebView;
import android.webkit.WebViewClient;
import android.widget.LinearLayout;
import org.json.JSONObject;

/**
 * SEBI's own UPI check page, with the steps drawn by verify.html. Neither view has a bridge to app code.
 * If the page cannot load on this phone, no error is shown: the steps and the open button simply stay.
 */
public class VerifyActivity extends Activity {
    private static final String PAGE = "https://www.sebi.gov.in/upi-verification.html";
    private static final int STRIP_DP = 134;
    private WebView guide, web;
    private String current = PAGE, mode = "loading";
    private boolean failed, loaded;

    @Override
    protected void onCreate(Bundle state) {
        super.onCreate(state);
        final String id = getIntent().getStringExtra("upi");

        guide = new WebView(this);
        guide.getSettings().setJavaScriptEnabled(true);
        guide.getSettings().setTextZoom(100);
        guide.setWebViewClient(new WebViewClient() {
            @Override
            @SuppressWarnings("deprecation")
            public boolean shouldOverrideUrlLoading(WebView view, String url) {
                if ("paypause:back".equals(url)) finish();
                else if ("paypause:open".equals(url)) chromeTab(Uri.parse(PAGE));
                else if ("paypause:steps".equals(url)) show("all");
                else if ("paypause:page".equals(url)) show("page");
                return true;
            }

            @Override
            public void onPageFinished(WebView view, String url) {
                view.evaluateJavascript("setId(" + JSONObject.quote(id == null ? "" : id) + ")", null);
                show(mode);
            }
        });

        web = new WebView(this);
        WebSettings s = web.getSettings();
        s.setJavaScriptEnabled(true);
        s.setDomStorageEnabled(true);
        s.setAllowFileAccess(false);
        s.setAllowContentAccess(false);
        web.setWebViewClient(new WebViewClient() {
            @Override
            @SuppressWarnings("deprecation")
            public boolean shouldOverrideUrlLoading(WebView view, String url) {
                Uri u = Uri.parse(url);
                String host = u.getHost();
                if ("https".equals(u.getScheme()) && host != null && (host.equals("sebi.gov.in") || host.endsWith(".sebi.gov.in"))) {
                    current = url;
                    return false;
                }
                if ("https".equals(u.getScheme())) outside(u);
                return true;
            }

            @Override
            public void onReceivedError(WebView view, WebResourceRequest request, WebResourceError error) {
                if (request.isForMainFrame()) fail();
            }

            @Override
            public void onReceivedHttpError(WebView view, WebResourceRequest request, WebResourceResponse response) {
                if (request.isForMainFrame()) fail();
            }

            @Override
            public void onReceivedSslError(WebView view, SslErrorHandler handler, SslError error) {
                handler.cancel();
                if (current.equals(error.getUrl())) fail();
            }

            @Override
            public void onPageFinished(WebView view, String url) {
                if (!failed && !loaded) {
                    loaded = true;
                    show("page");
                }
            }
        });

        LinearLayout root = new LinearLayout(this);
        root.setOrientation(LinearLayout.VERTICAL);
        root.setBackgroundColor(0xFFFFFFFF);
        root.addView(guide, new LinearLayout.LayoutParams(LinearLayout.LayoutParams.MATCH_PARENT, 0, 1));
        root.addView(web, new LinearLayout.LayoutParams(LinearLayout.LayoutParams.MATCH_PARENT, 0, 1));
        web.setVisibility(View.GONE);
        setContentView(root);
        getWindow().setStatusBarColor(0xFFFFFFFF);
        getWindow().getDecorView().setSystemUiVisibility(View.SYSTEM_UI_FLAG_LIGHT_STATUS_BAR);
        guide.loadUrl("file:///android_asset/verify.html");
        web.loadUrl(PAGE);
    }

    private void fail() {
        failed = true;
        loaded = false;
        show("failed");
    }

    /** "page" puts a short strip above SEBI's page; every other mode gives the steps the whole screen. */
    private void show(String next) {
        mode = next;
        boolean page = "page".equals(next);
        LinearLayout.LayoutParams p = (LinearLayout.LayoutParams) guide.getLayoutParams();
        p.height = page ? Math.round(STRIP_DP * getResources().getDisplayMetrics().density) : 0;
        p.weight = page ? 0 : 1;
        guide.setLayoutParams(p);
        web.setVisibility(page ? View.VISIBLE : View.GONE);
        guide.evaluateJavascript("window.setMode&&setMode('" + next + "')", null);
    }

    /** A Chrome tab on top of the app. It uses Chrome's engine instead of the phone's WebView. */
    private void chromeTab(Uri u) {
        Bundle extras = new Bundle();
        extras.putBinder("android.support.customtabs.extra.SESSION", null);
        try {
            startActivity(new Intent(Intent.ACTION_VIEW, u).putExtras(extras));
        } catch (android.content.ActivityNotFoundException ignored) { }
    }

    private void outside(Uri u) {
        try {
            startActivity(new Intent(Intent.ACTION_VIEW, u));
        } catch (android.content.ActivityNotFoundException ignored) { }
    }

    @Override
    public void onBackPressed() {
        if ("all".equals(mode)) show("page");
        else if (loaded && web.canGoBack()) web.goBack();
        else finish();
    }

    @Override
    protected void onDestroy() {
        web.destroy();
        guide.destroy();
        super.onDestroy();
    }
}
