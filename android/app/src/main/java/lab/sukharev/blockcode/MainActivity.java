package lab.sukharev.blockcode;

import android.app.Activity;
import android.annotation.SuppressLint;
import android.app.AlertDialog;
import android.app.DownloadManager;
import android.content.ActivityNotFoundException;
import android.content.ContentValues;
import android.content.Intent;
import android.content.SharedPreferences;
import android.graphics.Bitmap;
import android.net.Uri;
import android.os.Build;
import android.os.Bundle;
import android.os.Environment;
import android.provider.MediaStore;
import android.util.Base64;
import android.webkit.CookieManager;
import android.webkit.JavascriptInterface;
import android.webkit.URLUtil;
import android.webkit.ValueCallback;
import android.webkit.WebChromeClient;
import android.webkit.WebResourceError;
import android.webkit.WebResourceRequest;
import android.webkit.WebSettings;
import android.webkit.WebView;
import android.webkit.WebViewClient;
import android.widget.Toast;
import android.window.OnBackInvokedDispatcher;

import org.json.JSONArray;
import org.json.JSONObject;

import java.io.File;
import java.io.FileOutputStream;
import java.io.InputStream;
import java.io.OutputStream;
import java.net.HttpURLConnection;
import java.net.URL;
import java.nio.charset.StandardCharsets;
import java.util.ArrayList;
import java.util.List;

/**
 * BlockCode AI для Android: мобильный интерфейс BlockCode, который работает с сервером BlockCode по его адресу
 * (серверная версия с аккаунтами или компьютер в той же сети). Первый экран — подключение к серверу
 * (assets/connect.html): адрес проверяется запросом /api/health и запоминается. Код пользователя исполняется
 * на сервере, в его изолированной песочнице; на телефоне хранится только адрес сервера и вход в аккаунт.
 */
public class MainActivity extends Activity {
    private static final String PREFS = "blockcode";
    private static final String KEY_SERVER = "server";
    private static final String KEY_RECENT = "recent";
    private static final String CONNECT_PAGE = "file:///android_asset/connect.html";
    private static final int FILE_CHOOSER = 1;
    /** Интерфейс BlockCode собирается для Chrome 107+ (Vite, baseline-widely-available). */
    static final int MIN_WEBVIEW = 107;

    private WebView web;
    private SharedPreferences prefs;
    private ValueCallback<Uri[]> fileCallback;
    /** Адрес открытой страницы: методы для экрана подключения работают только на нём. */
    private volatile String currentUrl = "";

    @Override
    protected void onCreate(Bundle state) {
        super.onCreate(state);
        prefs = getSharedPreferences(PREFS, MODE_PRIVATE);
        web = new WebView(this);
        setContentView(web);

        WebSettings s = web.getSettings();
        s.setJavaScriptEnabled(true);
        s.setDomStorageEnabled(true);
        s.setDatabaseEnabled(true);
        s.setAllowFileAccess(false);
        s.setAllowContentAccess(false);
        s.setMediaPlaybackRequiresUserGesture(true);
        s.setUserAgentString(s.getUserAgentString() + " BlockCodeAndroid/" + BuildConfigInfo.version(this));
        CookieManager.getInstance().setAcceptCookie(true);

        web.addJavascriptInterface(new Bridge(), "BlockCodeApp");
        web.setWebViewClient(new Client());
        web.setWebChromeClient(new Chrome());
        web.setDownloadListener((url, userAgent, disposition, mime, length) -> download(url, userAgent, disposition, mime));

        if (Build.VERSION.SDK_INT >= 33) {
            // Android 13+: жест «назад» приходит только через OnBackInvokedDispatcher
            getOnBackInvokedDispatcher().registerOnBackInvokedCallback(
                    OnBackInvokedDispatcher.PRIORITY_DEFAULT, this::handleBack);
        }

        int chrome = chromeMajor(s.getUserAgentString());
        if (chrome > 0 && chrome < MIN_WEBVIEW) {
            new AlertDialog.Builder(this)
                    .setTitle(R.string.webview_old_title)
                    .setMessage(getString(R.string.webview_old_message, chrome, MIN_WEBVIEW))
                    .setPositiveButton(R.string.webview_update, (d, w) -> openStore("com.google.android.webview"))
                    .setNegativeButton(R.string.cancel, null)
                    .show();
        }

        if (state != null) {
            web.restoreState(state);
        } else {
            String server = prefs.getString(KEY_SERVER, "");
            if (server.isEmpty()) web.loadUrl(CONNECT_PAGE);
            else web.loadUrl(server + "/");
        }
    }

    @Override
    protected void onSaveInstanceState(Bundle out) {
        super.onSaveInstanceState(out);
        web.saveState(out);
    }

    @Override
    protected void onPause() {
        super.onPause();
        CookieManager.getInstance().flush();
    }

    /** Android 12 и старше; на 13+ действует обработчик из onCreate. */
    @SuppressLint("GestureBackNavigation")
    @Override
    @SuppressWarnings("deprecation")
    public void onBackPressed() {
        handleBack();
    }

    private void handleBack() {
        if (web.canGoBack() && !currentUrl.startsWith(CONNECT_PAGE)) {
            web.goBack();
            return;
        }
        if (currentUrl.startsWith(CONNECT_PAGE)) {
            finish();
            return;
        }
        new AlertDialog.Builder(this)
                .setTitle(R.string.exit_title)
                .setMessage(R.string.exit_message)
                .setPositiveButton(R.string.exit, (d, w) -> finish())
                .setNeutralButton(R.string.change_server, (d, w) -> openConnect(""))
                .setNegativeButton(R.string.cancel, null)
                .show();
    }

    /** Основная версия Chrome из строки User-Agent WebView; 0 — не удалось определить. */
    static int chromeMajor(String ua) {
        java.util.regex.Matcher m = java.util.regex.Pattern.compile("Chrome/(\\d+)").matcher(ua == null ? "" : ua);
        return m.find() ? Integer.parseInt(m.group(1)) : 0;
    }

    private void openStore(String pkg) {
        try {
            startActivity(new Intent(Intent.ACTION_VIEW, Uri.parse("market://details?id=" + pkg)));
        } catch (ActivityNotFoundException e) {
            startActivity(new Intent(Intent.ACTION_VIEW, Uri.parse("https://play.google.com/store/apps/details?id=" + pkg)));
        }
    }

    private void openConnect(String error) {
        String server = prefs.getString(KEY_SERVER, "");
        String url = CONNECT_PAGE + "?server=" + Uri.encode(server) + (error.isEmpty() ? "" : "&error=" + Uri.encode(error));
        web.loadUrl(url);
    }

    private static String normalize(String raw) {
        String u = raw == null ? "" : raw.trim();
        if (u.isEmpty()) return "";
        if (!u.startsWith("http://") && !u.startsWith("https://")) u = "http://" + u;
        while (u.endsWith("/")) u = u.substring(0, u.length() - 1);
        // Адрес IDE на сервере (…/app) тоже подходит: API — на том же сервере
        if (u.endsWith("/app")) u = u.substring(0, u.length() - 4);
        return u;
    }

    /** Проверка сервера: GET /api/health → service = blockcode-backend. Возвращает JSON для страницы. */
    private static JSONObject checkServer(String server) {
        JSONObject out = new JSONObject();
        try {
            out.put("server", server);
            HttpURLConnection c = (HttpURLConnection) new URL(server + "/api/health").openConnection();
            c.setConnectTimeout(6000);
            c.setReadTimeout(6000);
            c.setRequestProperty("Accept", "application/json");
            int code = c.getResponseCode();
            if (code != 200) {
                String body = "";
                try (InputStream err = c.getErrorStream()) {
                    if (err != null) {
                        byte[] b = new byte[4096];
                        int n = err.read(b);
                        body = new String(b, 0, Math.max(n, 0), StandardCharsets.UTF_8);
                    }
                } catch (Exception ignored) {
                    // тело ответа необязательно
                }
                // Сервер не знает этого имени (защита от подмены DNS): адрес нужно добавить в его настройки
                out.put("ok", false).put("error", body.contains("forbidden_host") ? "forbidden_host" : "HTTP " + code);
                return out;
            }
            try (InputStream in = c.getInputStream()) {
                byte[] buf = new byte[16384];
                int n = in.read(buf);
                JSONObject h = new JSONObject(new String(buf, 0, Math.max(n, 0), StandardCharsets.UTF_8));
                boolean ok = "blockcode-backend".equals(h.optString("service"));
                out.put("ok", ok).put("version", h.optString("version"));
                if (!ok) out.put("error", "not_blockcode");
            }
        } catch (Exception e) {
            try {
                out.put("ok", false).put("error", e.getClass().getSimpleName() + ": " + e.getMessage());
            } catch (Exception ignored) {
                // JSON без поля ошибки
            }
        }
        return out;
    }

    private List<String> recent() {
        List<String> list = new ArrayList<>();
        try {
            JSONArray a = new JSONArray(prefs.getString(KEY_RECENT, "[]"));
            for (int i = 0; i < a.length(); i++) list.add(a.getString(i));
        } catch (Exception ignored) {
            // пустой список
        }
        return list;
    }

    private void remember(String server) {
        List<String> list = recent();
        list.remove(server);
        list.add(0, server);
        while (list.size() > 5) list.remove(list.size() - 1);
        prefs.edit().putString(KEY_SERVER, server).putString(KEY_RECENT, new JSONArray(list).toString()).apply();
    }

    private boolean onServer(Uri uri) {
        String server = prefs.getString(KEY_SERVER, "");
        if (server.isEmpty()) return false;
        Uri s = Uri.parse(server);
        return s.getHost() != null && s.getHost().equalsIgnoreCase(uri.getHost()) && s.getPort() == uri.getPort()
                && s.getScheme() != null && s.getScheme().equalsIgnoreCase(uri.getScheme());
    }

    /* ----------------------------------------------------------------------------- загрузки */

    private void download(String url, String userAgent, String disposition, String mime) {
        if (url.startsWith("blob:") || url.startsWith("data:")) return; // перехватываются скриптом страницы
        try {
            DownloadManager.Request r = new DownloadManager.Request(Uri.parse(url));
            String name = URLUtil.guessFileName(url, disposition, mime);
            r.setMimeType(mime);
            r.addRequestHeader("Cookie", CookieManager.getInstance().getCookie(url));
            r.addRequestHeader("User-Agent", userAgent);
            r.setTitle(name);
            r.setNotificationVisibility(DownloadManager.Request.VISIBILITY_VISIBLE_NOTIFY_COMPLETED);
            r.setDestinationInExternalPublicDir(Environment.DIRECTORY_DOWNLOADS, name);
            ((DownloadManager) getSystemService(DOWNLOAD_SERVICE)).enqueue(r);
            Toast.makeText(this, R.string.download_started, Toast.LENGTH_SHORT).show();
        } catch (Exception e) {
            Toast.makeText(this, e.getMessage(), Toast.LENGTH_LONG).show();
        }
    }

    /** Файл, созданный страницей (экспорт проекта, схема агента): сохраняется в «Загрузки». */
    private String saveBytes(String name, String mime, byte[] data) throws Exception {
        String safe = name.replaceAll("[\\\\/:*?\"<>|]", "_");
        if (Build.VERSION.SDK_INT >= 29) {
            ContentValues v = new ContentValues();
            v.put(MediaStore.Downloads.DISPLAY_NAME, safe);
            v.put(MediaStore.Downloads.MIME_TYPE, mime.isEmpty() ? "application/octet-stream" : mime);
            Uri uri = getContentResolver().insert(MediaStore.Downloads.EXTERNAL_CONTENT_URI, v);
            if (uri == null) throw new IllegalStateException("MediaStore");
            try (OutputStream o = getContentResolver().openOutputStream(uri)) {
                if (o == null) throw new IllegalStateException("MediaStore");
                o.write(data);
            }
            return Environment.DIRECTORY_DOWNLOADS + "/" + safe;
        }
        File dir = getExternalFilesDir(Environment.DIRECTORY_DOWNLOADS);
        File f = new File(dir, safe);
        try (FileOutputStream o = new FileOutputStream(f)) {
            o.write(data);
        }
        return f.getAbsolutePath();
    }

    private static final String DOWNLOAD_HOOK =
            "(function(){if(window.__bcDl)return;window.__bcDl=1;"
            + "document.addEventListener('click',function(e){var a=e.target&&e.target.closest?e.target.closest('a[download]'):null;"
            + "if(!a||!/^(blob|data):/.test(a.href))return;e.preventDefault();var n=a.getAttribute('download')||'file';"
            + "fetch(a.href).then(function(r){return r.blob()}).then(function(b){var fr=new FileReader();"
            + "fr.onload=function(){var s=String(fr.result);BlockCodeApp.saveFile(n,b.type||'',s.substring(s.indexOf(',')+1))};"
            + "fr.readAsDataURL(b)})},true)})();";

    /* ----------------------------------------------------------------------------- WebView */

    private class Client extends WebViewClient {
        @Override
        public boolean shouldOverrideUrlLoading(WebView view, WebResourceRequest req) {
            Uri uri = req.getUrl();
            String scheme = uri.getScheme() == null ? "" : uri.getScheme();
            if (scheme.equals("file") || onServer(uri)) return false;
            // Остальные ссылки (документация провайдеров ИИ, внешние сайты) — в браузере телефона
            try {
                startActivity(new Intent(Intent.ACTION_VIEW, uri));
            } catch (ActivityNotFoundException ignored) {
                // нет приложения для ссылки
            }
            return true;
        }

        @Override
        public void onPageStarted(WebView view, String url, Bitmap favicon) {
            currentUrl = url == null ? "" : url;
        }

        @Override
        public void onPageFinished(WebView view, String url) {
            currentUrl = url == null ? "" : url;
            if (!currentUrl.startsWith(CONNECT_PAGE)) view.evaluateJavascript(DOWNLOAD_HOOK, null);
        }

        @Override
        public void onReceivedError(WebView view, WebResourceRequest req, WebResourceError err) {
            if (req.isForMainFrame() && !req.getUrl().toString().startsWith(CONNECT_PAGE)) {
                openConnect(String.valueOf(err.getDescription()));
            }
        }
    }

    private class Chrome extends WebChromeClient {
        @Override
        public boolean onShowFileChooser(WebView view, ValueCallback<Uri[]> callback, FileChooserParams params) {
            if (fileCallback != null) fileCallback.onReceiveValue(null);
            fileCallback = callback;
            try {
                startActivityForResult(params.createIntent(), FILE_CHOOSER);
            } catch (ActivityNotFoundException e) {
                fileCallback = null;
                Toast.makeText(MainActivity.this, R.string.no_file_picker, Toast.LENGTH_SHORT).show();
                return false;
            }
            return true;
        }
    }

    @Override
    protected void onActivityResult(int requestCode, int resultCode, Intent data) {
        if (requestCode == FILE_CHOOSER && fileCallback != null) {
            fileCallback.onReceiveValue(WebChromeClient.FileChooserParams.parseResult(resultCode, data));
            fileCallback = null;
            return;
        }
        super.onActivityResult(requestCode, resultCode, data);
    }

    /* ----------------------------------------------------------------------------- мост для страниц */

    private class Bridge {
        private boolean onConnectPage() {
            return currentUrl.startsWith(CONNECT_PAGE);
        }

        /** Последние серверы и текущий (только экран подключения). */
        @JavascriptInterface
        public String state() {
            if (!onConnectPage()) return "{}";
            try {
                return new JSONObject()
                        .put("server", prefs.getString(KEY_SERVER, ""))
                        .put("recent", new JSONArray(recent()))
                        .put("version", BuildConfigInfo.version(MainActivity.this))
                        .toString();
            } catch (Exception e) {
                return "{}";
            }
        }

        /** Проверить адрес; результат — window.bcChecked(json). Удачная проверка с connect=true открывает сервер. */
        @JavascriptInterface
        public void check(String raw, boolean connect) {
            if (!onConnectPage()) return;
            final String server = normalize(raw);
            new Thread(() -> {
                final JSONObject res = checkServer(server);
                web.post(() -> {
                    if (connect && res.optBoolean("ok")) {
                        remember(server);
                        web.clearHistory();
                        web.loadUrl(server + "/");
                    } else {
                        web.evaluateJavascript("window.bcChecked && window.bcChecked(" + JSONObject.quote(res.toString()) + ")", null);
                    }
                });
            }, "bc-check").start();
        }

        @JavascriptInterface
        public void forget(String server) {
            if (!onConnectPage()) return;
            List<String> list = recent();
            list.remove(server);
            SharedPreferences.Editor e = prefs.edit().putString(KEY_RECENT, new JSONArray(list).toString());
            if (server.equals(prefs.getString(KEY_SERVER, ""))) e.remove(KEY_SERVER);
            e.apply();
        }

        /** Сохранить файл, созданный страницей сервера (base64), в «Загрузки». */
        @JavascriptInterface
        public void saveFile(String name, String mime, String base64) {
            try {
                String where = saveBytes(name, mime, Base64.decode(base64, Base64.DEFAULT));
                runOnUiThread(() -> Toast.makeText(MainActivity.this, where, Toast.LENGTH_LONG).show());
            } catch (Exception e) {
                runOnUiThread(() -> Toast.makeText(MainActivity.this, e.getMessage(), Toast.LENGTH_LONG).show());
            }
        }
    }
}
