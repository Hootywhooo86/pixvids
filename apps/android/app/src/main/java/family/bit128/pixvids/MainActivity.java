package family.bit128.pixvids;

import android.Manifest;
import android.app.Activity;
import android.app.AlertDialog;
import android.content.ActivityNotFoundException;
import android.content.ClipData;
import android.content.ContentValues;
import android.content.Intent;
import android.net.Uri;
import android.os.Build;
import android.os.Bundle;
import android.os.Environment;
import android.provider.MediaStore;
import android.util.Log;
import android.webkit.CookieManager;
import android.webkit.RenderProcessGoneDetail;
import android.webkit.URLUtil;
import android.webkit.ValueCallback;
import android.webkit.WebChromeClient;
import android.webkit.WebResourceRequest;
import android.webkit.WebSettings;
import android.webkit.WebView;
import android.webkit.WebViewClient;
import android.widget.Toast;
import java.io.InputStream;
import java.io.OutputStream;
import java.net.HttpURLConnection;
import java.net.URL;

/** Shows the studio that Engine serves on this phone. */
public class MainActivity extends Activity {
    private WebView web;
    private ValueCallback<Uri[]> picking;
    private int shown = -1;

    @Override protected void onCreate(Bundle state) {
        super.onCreate(state);
        if (Build.VERSION.SDK_INT >= 33 && state == null) requestPermissions(new String[] { Manifest.permission.POST_NOTIFICATIONS }, 2);
        openWeb();
    }

    private void openWeb() {
        web = new WebView(this);
        web.setBackgroundColor(getColor(R.color.night));
        setContentView(web);
        WebSettings s = web.getSettings();
        s.setJavaScriptEnabled(true);
        s.setDomStorageEnabled(true);
        s.setMediaPlaybackRequiresUserGesture(false);
        s.setAllowFileAccess(false);
        s.setAllowContentAccess(false);
        s.setTextZoom(100);
        web.setWebViewClient(new WebViewClient() {
            @Override public boolean shouldOverrideUrlLoading(WebView v, WebResourceRequest r) {
                Uri to = r.getUrl();
                if ("127.0.0.1".equals(to.getHost()) && to.getPort() == Engine.port) return false;
                if ("https".equals(to.getScheme())) try { startActivity(new Intent(Intent.ACTION_VIEW, to)); } catch (ActivityNotFoundException e) { say("There is no browser to open that."); }
                return true;
            }

            /** Android ends the page when memory runs out. Everything is saved in the engine, so open it again. */
            @Override public boolean onRenderProcessGone(WebView v, RenderProcessGoneDetail d) {
                Log.w("Pixvids", "The page was ended" + (d.didCrash() ? " by a crash" : " to free memory"));
                v.destroy();
                if (v == web && !isFinishing()) { picking = null; shown = -1; openWeb(); show(); }
                return true;
            }
        });
        web.setWebChromeClient(new WebChromeClient() {
            @Override public boolean onShowFileChooser(WebView v, ValueCallback<Uri[]> done, FileChooserParams p) {
                if (picking != null) picking.onReceiveValue(null);
                picking = done;
                boolean music = String.join(",", p.getAcceptTypes()).contains("audio");
                Intent i = new Intent(Intent.ACTION_GET_CONTENT).addCategory(Intent.CATEGORY_OPENABLE).setType(music ? "audio/*" : "video/*")
                    .putExtra(Intent.EXTRA_ALLOW_MULTIPLE, p.getMode() == FileChooserParams.MODE_OPEN_MULTIPLE);
                try { startActivityForResult(i, 1); } catch (ActivityNotFoundException e) { picking = null; say("There is no app to choose files with."); return false; }
                return true;
            }
        });
        web.setDownloadListener((url, agent, disposition, mime, size) -> save(url, URLUtil.guessFileName(url, disposition, mime), mime));
    }

    @Override protected void onStart() {
        super.onStart();
        Engine.watcher = this::show;
        if (Engine.error == null) startEngine();
        show();
    }

    @Override protected void onStop() { super.onStop(); Engine.watcher = null; }

    @Override protected void onDestroy() { web.destroy(); super.onDestroy(); }

    /** startForegroundService crashes the app if a slow phone takes too long. With the app on screen the plain call will do. */
    private void startEngine() {
        Intent engine = new Intent(this, Engine.class);
        try { startService(engine); } catch (IllegalStateException e) { startForegroundService(engine); }
    }

    private void show() {
        if (Engine.error != null) {
            String why = Engine.error;
            Engine.error = null;
            new AlertDialog.Builder(this).setTitle("Pixvids stopped").setMessage(why).setCancelable(false)
                .setPositiveButton("Start again", (d, w) -> startEngine()).setNegativeButton("Close", (d, w) -> finish()).show();
        }
        if (shown == Engine.port) return;
        shown = Engine.port;
        if (shown == 0) { web.loadUrl("file:///android_asset/loading.html"); return; }
        String url = "http://127.0.0.1:" + shown + "/";
        CookieManager.getInstance().setCookie(url, "pixvids_key=" + Engine.TOKEN + "; Path=/; HttpOnly; SameSite=Strict", ok -> {
            web.loadUrl(url);
            web.postDelayed(() -> web.clearHistory(), 1500);
        });
    }

    @Override protected void onActivityResult(int code, int result, Intent data) {
        if (code != 1 || picking == null) return;
        Uri[] files = null;
        if (result == RESULT_OK && data != null) {
            ClipData many = data.getClipData();
            if (many != null) { files = new Uri[many.getItemCount()]; for (int i = 0; i < files.length; i++) files[i] = many.getItemAt(i).getUri(); }
            else if (data.getData() != null) files = new Uri[] { data.getData() };
        }
        picking.onReceiveValue(files);
        picking = null;
    }

    /** Clips go to Movies/Pixvids, where the gallery and other apps find them. Anything else goes to Downloads. */
    private void save(String url, String name, String mime) {
        if (!url.startsWith("http://127.0.0.1:" + Engine.port + "/")) return;
        boolean video = mime != null && mime.startsWith("video/");
        say("Saving…");
        new Thread(() -> {
            Uri to = null;
            try {
                HttpURLConnection c = (HttpURLConnection) new URL(url).openConnection();
                c.setRequestProperty("Cookie", "pixvids_key=" + Engine.TOKEN);
                if (c.getResponseCode() != 200) throw new Exception("answer " + c.getResponseCode());
                ContentValues v = new ContentValues();
                v.put(MediaStore.MediaColumns.DISPLAY_NAME, name);
                v.put(MediaStore.MediaColumns.MIME_TYPE, video ? "video/mp4" : "application/json");
                v.put(MediaStore.MediaColumns.RELATIVE_PATH, (video ? Environment.DIRECTORY_MOVIES : Environment.DIRECTORY_DOWNLOADS) + "/Pixvids");
                v.put(MediaStore.MediaColumns.IS_PENDING, 1);
                to = getContentResolver().insert(video ? MediaStore.Video.Media.EXTERNAL_CONTENT_URI : MediaStore.Downloads.EXTERNAL_CONTENT_URI, v);
                try (InputStream in = c.getInputStream(); OutputStream out = getContentResolver().openOutputStream(to)) {
                    byte[] part = new byte[1 << 16];
                    for (int n; (n = in.read(part)) > 0; ) out.write(part, 0, n);
                }
                v.clear();
                v.put(MediaStore.MediaColumns.IS_PENDING, 0);
                getContentResolver().update(to, v, null, null);
                Uri saved = to;
                runOnUiThread(() -> {
                    if (isFinishing()) return;
                    if (!video) { say("Saved in Download/Pixvids"); return; }
                    new AlertDialog.Builder(this).setTitle("Saved").setMessage("Your clip is in Movies/Pixvids.").setNegativeButton("Done", null)
                        .setPositiveButton("Share", (d, w) -> startActivity(Intent.createChooser(new Intent(Intent.ACTION_SEND).setType("video/mp4").putExtra(Intent.EXTRA_STREAM, saved).addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION), null))).show();
                });
            } catch (Exception e) {
                if (to != null) getContentResolver().delete(to, null, null);
                runOnUiThread(() -> say("That couldn't be saved: " + e.getMessage()));
            }
        }, "save").start();
    }

    private void say(String text) { Toast.makeText(this, text, Toast.LENGTH_LONG).show(); }

    @Override public void onBackPressed() { if (web.canGoBack()) web.goBack(); else moveTaskToBack(true); }
}
