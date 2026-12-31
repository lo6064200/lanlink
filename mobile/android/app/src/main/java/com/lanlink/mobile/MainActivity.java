package com.lanlink.mobile;

import android.Manifest;
import android.app.Activity;
import android.app.DownloadManager;
import android.app.Notification;
import android.app.NotificationChannel;
import android.app.NotificationManager;
import android.app.PendingIntent;
import android.content.Context;
import android.content.Intent;
import android.content.SharedPreferences;
import android.content.pm.PackageManager;
import android.graphics.Color;
import android.graphics.drawable.GradientDrawable;
import android.net.Uri;
import android.os.Build;
import android.os.Bundle;
import android.os.Environment;
import android.provider.Settings;
import android.view.Gravity;
import android.view.View;
import android.view.ViewGroup;
import android.view.Window;
import android.webkit.CookieManager;
import android.webkit.JavascriptInterface;
import android.webkit.DownloadListener;
import android.webkit.PermissionRequest;
import android.webkit.URLUtil;
import android.webkit.ValueCallback;
import android.webkit.WebChromeClient;
import android.webkit.WebResourceError;
import android.webkit.WebResourceRequest;
import android.webkit.WebSettings;
import android.webkit.WebView;
import android.webkit.WebViewClient;
import android.widget.Button;
import android.widget.FrameLayout;
import android.widget.PopupMenu;
import android.widget.Toast;

import androidx.webkit.ScriptHandler;
import androidx.webkit.WebViewCompat;
import androidx.webkit.WebViewFeature;

import org.json.JSONObject;

import java.io.ByteArrayOutputStream;
import java.io.InputStream;
import java.net.HttpURLConnection;
import java.net.URI;
import java.net.URL;
import java.util.ArrayList;
import java.util.Collections;
import java.util.List;
import java.util.Locale;

public class MainActivity extends Activity {
    private static final String PREFS = "lanlink_mobile";
    private static final String PREF_SERVER = "server_url";
    private static final String CHANNEL_ID = "lanlink_messages";
    private static final int REQ_FILE_CHOOSER = 1001;
    private static final int REQ_MEDIA_PERMISSIONS = 1002;
    private static final int REQ_NOTIFICATION = 1003;

    private WebView webView;
    private Button menuButton;
    private ValueCallback<Uri[]> filePathCallback;
    private PermissionRequest pendingPermissionRequest;
    private ScriptHandler notificationScript;
    private String currentServer = "";
    private String connectPageError = "";
    private boolean connectPageAutoConnect = true;
    private boolean showingConnectPage = false;
    private boolean notificationPermissionRequested = false;
    private String[] pendingNotify = null;

    private static final String NOTIFICATION_SHIM = """
            (function () {
              if (window.__lanlinkNotificationShim) return;
              window.__lanlinkNotificationShim = true;
              var nativeBridge = window.LanLinkAndroid;
              if (!nativeBridge) return;
              function isGranted() {
                try { return !!nativeBridge.notificationPermissionGranted(); } catch (e) { return false; }
              }
              function ShimNotification(title, options) {
                options = options || {};
                this.title = String(title == null ? '' : title);
                this.body = String(options.body == null ? '' : options.body);
                this.tag = String(options.tag == null ? '' : options.tag);
                this.onclick = null;
                this.onclose = null;
                this.onerror = null;
                try { nativeBridge.notifyMessage(this.title, this.body, this.tag); } catch (e) {}
              }
              ShimNotification.prototype.close = function () {};
              Object.defineProperty(ShimNotification, 'permission', {
                get: function () { return isGranted() ? 'granted' : 'default'; }
              });
              ShimNotification.requestPermission = function (callback) {
                try { nativeBridge.requestNotificationPermission(); } catch (e) {}
                var p = Promise.resolve('granted');
                if (typeof callback === 'function') { p.then(callback); }
                return p;
              };
              try {
                Object.defineProperty(window, 'Notification', { configurable: true, writable: true, value: ShimNotification });
              } catch (e) {
                window.Notification = ShimNotification;
              }
            })();
            """;

    private static final String ANDROID_BRIDGE_SHIM = """
            (function () {
              if (window.lanlinkDesktop) return;
              var bridge = window.LanLinkAndroid;
              if (!bridge) return;
              function parse(text, fallback) {
                try { return JSON.parse(text); } catch (e) { return fallback; }
              }
              window.lanlinkDesktop = {
                isDesktop: true,
                platform: 'android',
                getConnectState: async function () {
                  var state = parse(bridge.getConnectStateJson(), { savedServer: '', defaultServer: 'http://127.0.0.1:3210', pendingError: '', appVersion: '1.11.0', autoConnect: true });
                  window.__lanlinkSkipAutoConnect = !state.autoConnect;
                  return state;
                },
                probeServer: async function (url) {
                  return parse(bridge.probeServerJson(String(url || '')), { ok: false, error: '无法连接到服务器' });
                },
                connect: async function (url) {
                  return parse(bridge.connectJson(String(url || '')), { ok: false, error: '无法连接到服务器' });
                },
                openExternal: function (url) { bridge.openExternal(String(url || '')); }
              };
            })();
            """;

    @Override
    protected void onCreate(Bundle savedInstanceState) {
        super.onCreate(savedInstanceState);
        createNotificationChannel();

        FrameLayout root = new FrameLayout(this);
        webView = new WebView(this);
        webView.setBackgroundColor(Color.parseColor("#F7F8FA"));
        webView.setOverScrollMode(View.OVER_SCROLL_NEVER);
        root.addView(webView, new FrameLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.MATCH_PARENT));

        menuButton = createMenuButton();
        FrameLayout.LayoutParams menuParams = new FrameLayout.LayoutParams(dp(40), dp(40), Gravity.TOP | Gravity.END);
        menuParams.setMargins(0, dp(6), dp(6), 0);
        root.addView(menuButton, menuParams);
        setContentView(root);

        configureWebView();
        webView.setWebViewClient(createWebViewClient());
        webView.setWebChromeClient(createWebChromeClient());
        webView.addJavascriptInterface(new NativeBridge(), "LanLinkAndroid");
        webView.setDownloadListener(createDownloadListener());

        SharedPreferences prefs = getSharedPreferences(PREFS, MODE_PRIVATE);
        currentServer = normalizeServerUrl(prefs.getString(PREF_SERVER, ""));
        if (currentServer == null) currentServer = "";
        if (!currentServer.isEmpty()) {
            installNotificationScript();
            webView.loadUrl(currentServer + "/");
        } else {
            showConnectPage("", true);
        }
    }

    private void configureWebView() {
        WebSettings settings = webView.getSettings();
        settings.setJavaScriptEnabled(true);
        settings.setDomStorageEnabled(true);
        settings.setDatabaseEnabled(true);
        settings.setMediaPlaybackRequiresUserGesture(false);
        settings.setAllowFileAccess(false);
        settings.setAllowContentAccess(true);
        settings.setLoadWithOverviewMode(true);
        settings.setUseWideViewPort(true);
        settings.setSupportMultipleWindows(false);
        settings.setJavaScriptCanOpenWindowsAutomatically(false);
        settings.setBuiltInZoomControls(false);
        settings.setDisplayZoomControls(false);
        settings.setMixedContentMode(WebSettings.MIXED_CONTENT_COMPATIBILITY_MODE);
        settings.setUserAgentString(settings.getUserAgentString() + " LANLinkMobile/1.11.0 Android");
        CookieManager.getInstance().setAcceptCookie(true);
        CookieManager.getInstance().setAcceptThirdPartyCookies(webView, true);
    }

    private WebViewClient createWebViewClient() {
        return new WebViewClient() {
            @Override
            public void onPageStarted(WebView view, String url, android.graphics.Bitmap favicon) {
                super.onPageStarted(view, url, favicon);
                if (isCurrentServerUrl(url)) {
                    showingConnectPage = false;
                    if (menuButton != null) menuButton.setVisibility(View.VISIBLE);
                    injectNotificationShim(view);
                }
            }

            @Override
            public void onPageFinished(WebView view, String url) {
                super.onPageFinished(view, url);
                if (isCurrentServerUrl(url)) {
                    showingConnectPage = false;
                    if (menuButton != null) menuButton.setVisibility(View.VISIBLE);
                    injectNotificationShim(view);
                    requestNotificationPermissionIfNeeded();
                }
            }

            @Override
            public boolean shouldOverrideUrlLoading(WebView view, WebResourceRequest request) {
                String url = request.getUrl().toString();
                if (url.startsWith("http://") || url.startsWith("https://")) {
                    if (isCurrentServerUrl(url)) return false;
                    openExternal(url);
                    return true;
                }
                if (url.startsWith("about:") || url.startsWith("blob:") || url.startsWith("data:")) return false;
                openExternal(url);
                return true;
            }

            @Override
            public void onReceivedError(WebView view, WebResourceRequest request, WebResourceError error) {
                super.onReceivedError(view, request, error);
                if (!request.isForMainFrame()) return;
                String url = request.getUrl().toString();
                if (!isCurrentServerUrl(url)) return;
                String description = error.getDescription() == null ? "" : String.valueOf(error.getDescription());
                final String message = "无法加载服务器页面：" + description;
                view.post(() -> {
                    if (!showingConnectPage) showConnectPage(message, true);
                });
            }
        };
    }

    private WebChromeClient createWebChromeClient() {
        return new WebChromeClient() {
            @Override
            public void onPermissionRequest(final PermissionRequest request) {
                String[] resources = request.getResources();
                boolean needsCamera = false;
                boolean needsAudio = false;
                for (String resource : resources) {
                    if (PermissionRequest.RESOURCE_VIDEO_CAPTURE.equals(resource)) needsCamera = true;
                    if (PermissionRequest.RESOURCE_AUDIO_CAPTURE.equals(resource)) needsAudio = true;
                }
                if (!needsCamera && !needsAudio) {
                    request.deny();
                    return;
                }
                List<String> missing = new ArrayList<>();
                if (needsCamera && checkSelfPermission(Manifest.permission.CAMERA) != PackageManager.PERMISSION_GRANTED) {
                    missing.add(Manifest.permission.CAMERA);
                }
                if (needsAudio && checkSelfPermission(Manifest.permission.RECORD_AUDIO) != PackageManager.PERMISSION_GRANTED) {
                    missing.add(Manifest.permission.RECORD_AUDIO);
                }
                if (!missing.isEmpty()) {
                    if (pendingPermissionRequest != null) pendingPermissionRequest.deny();
                    pendingPermissionRequest = request;
                    requestPermissions(missing.toArray(new String[0]), REQ_MEDIA_PERMISSIONS);
                    return;
                }
                request.grant(resources);
            }

            @Override
            public boolean onShowFileChooser(WebView view, ValueCallback<Uri[]> callback, FileChooserParams params) {
                if (filePathCallback != null) filePathCallback.onReceiveValue(null);
                filePathCallback = callback;
                try {
                    startActivityForResult(params.createIntent(), REQ_FILE_CHOOSER);
                    return true;
                } catch (Exception e) {
                    filePathCallback = null;
                    return false;
                }
            }
        };
    }

    private DownloadListener createDownloadListener() {
        return (url, userAgent, contentDisposition, mimetype, contentLength) -> {
            try {
                if (!url.startsWith("http://") && !url.startsWith("https://")) {
                    Toast.makeText(this, "无法下载此链接", Toast.LENGTH_SHORT).show();
                    return;
                }
                DownloadManager.Request request = new DownloadManager.Request(Uri.parse(url));
                request.addRequestHeader("User-Agent", userAgent);
                if (mimetype != null && !mimetype.isEmpty()) request.setMimeType(mimetype);
                String filename = URLUtil.guessFileName(url, contentDisposition, mimetype);
                if (Build.VERSION.SDK_INT >= 29) {
                    request.setDestinationInExternalPublicDir(Environment.DIRECTORY_DOWNLOADS, filename);
                } else {
                    request.setDestinationInExternalFilesDir(this, Environment.DIRECTORY_DOWNLOADS, filename);
                }
                request.setNotificationVisibility(DownloadManager.Request.VISIBILITY_VISIBLE_NOTIFY_COMPLETED);
                DownloadManager manager = (DownloadManager) getSystemService(DOWNLOAD_SERVICE);
                if (manager == null) {
                    Toast.makeText(this, "系统下载服务不可用", Toast.LENGTH_SHORT).show();
                    return;
                }
                manager.enqueue(request);
                Toast.makeText(this, "开始下载：" + filename, Toast.LENGTH_SHORT).show();
            } catch (Exception e) {
                Toast.makeText(this, "下载失败，可在浏览器中打开链接", Toast.LENGTH_LONG).show();
            }
        };
    }

    private Button createMenuButton() {
        Button button = new Button(this);
        button.setText("⋮");
        button.setTextSize(22);
        button.setTextColor(Color.WHITE);
        button.setPadding(0, 0, 0, 0);
        button.setMinWidth(0);
        button.setMinHeight(0);
        button.setContentDescription("客户端菜单");
        GradientDrawable background = new GradientDrawable();
        background.setShape(GradientDrawable.OVAL);
        background.setColor(0x99000000);
        button.setBackground(background);
        button.setStateListAnimator(null);
        button.setOnClickListener(this::showAppMenu);
        return button;
    }

    private void showAppMenu(View anchor) {
        PopupMenu popup = new PopupMenu(this, anchor);
        popup.getMenu().add(0, 1, 0, "重新连接当前服务器");
        popup.getMenu().add(0, 2, 1, "更换服务器地址");
        popup.getMenu().add(0, 3, 2, "刷新页面");
        popup.getMenu().add(0, 4, 3, "在浏览器中打开");
        popup.getMenu().add(0, 5, 4, "通知权限设置");
        popup.setOnMenuItemClickListener(item -> {
            int id = item.getItemId();
            if (id == 1) {
                if (currentServer.isEmpty()) {
                    showConnectPage("", true);
                } else {
                    showingConnectPage = false;
                    if (menuButton != null) menuButton.setVisibility(View.VISIBLE);
                    webView.loadUrl(currentServer + "/");
                }
                return true;
            }
            if (id == 2) {
                showConnectPage("", false);
                return true;
            }
            if (id == 3) {
                if (showingConnectPage) showConnectPage(connectPageError, connectPageAutoConnect);
                else webView.reload();
                return true;
            }
            if (id == 4) {
                String url = webView.getUrl();
                if (url != null && (url.startsWith("http://") || url.startsWith("https://"))) openExternal(url);
                else Toast.makeText(this, "当前没有可打开的网页", Toast.LENGTH_SHORT).show();
                return true;
            }
            if (id == 5) {
                openNotificationSettings();
                return true;
            }
            return false;
        });
        popup.show();
    }

    private void showConnectPage(String error, boolean autoConnect) {
        showingConnectPage = true;
        connectPageAutoConnect = autoConnect;
        connectPageError = error == null ? "" : error;
        if (menuButton != null) menuButton.setVisibility(View.GONE);
        String html = readAsset("connect.html");
        if (html == null) {
            Toast.makeText(this, "无法读取连接页面", Toast.LENGTH_LONG).show();
            return;
        }
        html = html.replace("<head>", "<head><style>#quick-local{display:none!important}</style><script>" + ANDROID_BRIDGE_SHIM + "</script>");
        html = html.replace("DESKTOP CLIENT", "ANDROID CLIENT");
        html = html.replace("邻语 LANLink Desktop · 本地优先的团队通讯", "邻语 LANLink Android · 局域网 / 公网均可连接");
        html = html.replace("if (state.savedServer && !state.pendingError) {", "if (state.savedServer && !state.pendingError && !window.__lanlinkSkipAutoConnect) {");
        webView.stopLoading();
        webView.clearHistory();
        webView.loadDataWithBaseURL("https://lanlink.local/", html, "text/html", "utf-8", null);
    }

    private void installNotificationScript() {
        if (currentServer.isEmpty()) return;
        if (notificationScript != null) {
            try { notificationScript.remove(); } catch (Exception ignored) {}
            notificationScript = null;
        }
        if (!WebViewFeature.isFeatureSupported(WebViewFeature.DOCUMENT_START_SCRIPT)) return;
        try {
            notificationScript = WebViewCompat.addDocumentStartJavaScript(webView, NOTIFICATION_SHIM, Collections.singleton(currentServer));
        } catch (Exception ignored) {
            notificationScript = null;
        }
    }

    private void injectNotificationShim(WebView view) {
        view.evaluateJavascript(NOTIFICATION_SHIM, null);
    }

    private boolean isCurrentServerUrl(String url) {
        if (url == null || currentServer.isEmpty()) return false;
        try {
            URI uri = new URI(url);
            if (uri.getScheme() == null || uri.getRawAuthority() == null) return false;
            String origin = normalizeServerUrl(uri.getScheme() + "://" + uri.getRawAuthority());
            return origin != null && origin.equalsIgnoreCase(currentServer);
        } catch (Exception e) {
            return false;
        }
    }

    private void openExternal(String url) {
        if (url == null) return;
        String lower = url.toLowerCase(Locale.ROOT);
        if (!(lower.startsWith("http://") || lower.startsWith("https://") || lower.startsWith("mailto:") || lower.startsWith("tel:"))) {
            Toast.makeText(this, "不支持的链接", Toast.LENGTH_SHORT).show();
            return;
        }
        try {
            Intent intent = new Intent(Intent.ACTION_VIEW, Uri.parse(url));
            intent.addCategory(Intent.CATEGORY_BROWSABLE);
            startActivity(intent);
        } catch (Exception e) {
            Toast.makeText(this, "无法在浏览器中打开", Toast.LENGTH_SHORT).show();
        }
    }

    private void openNotificationSettings() {
        try {
            Intent intent = new Intent();
            if (Build.VERSION.SDK_INT >= 26) {
                intent.setAction(Settings.ACTION_APP_NOTIFICATION_SETTINGS);
                intent.putExtra(Settings.EXTRA_APP_PACKAGE, getPackageName());
            } else {
                intent.setAction(Settings.ACTION_APPLICATION_DETAILS_SETTINGS);
                intent.setData(Uri.parse("package:" + getPackageName()));
            }
            startActivity(intent);
        } catch (Exception e) {
            Toast.makeText(this, "无法打开通知设置", Toast.LENGTH_SHORT).show();
        }
    }

    private void createNotificationChannel() {
        if (Build.VERSION.SDK_INT < 26) return;
        NotificationManager manager = (NotificationManager) getSystemService(Context.NOTIFICATION_SERVICE);
        if (manager == null) return;
        NotificationChannel channel = new NotificationChannel(CHANNEL_ID, "LANLink 消息", NotificationManager.IMPORTANCE_HIGH);
        channel.setDescription("新消息通知");
        manager.createNotificationChannel(channel);
    }

    private boolean notificationPermissionGranted() {
        if (Build.VERSION.SDK_INT < 33) return true;
        return checkSelfPermission(Manifest.permission.POST_NOTIFICATIONS) == PackageManager.PERMISSION_GRANTED;
    }

    private void requestNotificationPermissionIfNeeded() {
        if (Build.VERSION.SDK_INT < 33) return;
        if (notificationPermissionGranted()) return;
        if (notificationPermissionRequested) return;
        notificationPermissionRequested = true;
        requestPermissions(new String[]{Manifest.permission.POST_NOTIFICATIONS}, REQ_NOTIFICATION);
    }

    private void requestOrShowNotification(String title, String body, String tag) {
        if (!notificationPermissionGranted()) {
            pendingNotify = new String[]{title, body, tag};
            requestNotificationPermissionIfNeeded();
            return;
        }
        showNotification(title, body, tag);
    }

    private void showNotification(String title, String body, String tag) {
        String safeTitle = title == null ? "LANLink" : title;
        String safeBody = body == null ? "" : body;
        if (safeTitle.length() > 120) safeTitle = safeTitle.substring(0, 120);
        if (safeBody.length() > 1200) safeBody = safeBody.substring(0, 1200);
        NotificationManager manager = (NotificationManager) getSystemService(Context.NOTIFICATION_SERVICE);
        if (manager == null) return;
        Intent intent = new Intent(this, MainActivity.class);
        intent.setFlags(Intent.FLAG_ACTIVITY_SINGLE_TOP | Intent.FLAG_ACTIVITY_CLEAR_TOP);
        PendingIntent pendingIntent = PendingIntent.getActivity(this, 0, intent, PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE);
        Notification.Builder builder = Build.VERSION.SDK_INT >= 26 ? new Notification.Builder(this, CHANNEL_ID) : new Notification.Builder(this);
        builder.setSmallIcon(R.drawable.ic_stat_message)
                .setContentTitle(safeTitle)
                .setContentText(safeBody)
                .setStyle(new Notification.BigTextStyle().bigText(safeBody))
                .setAutoCancel(true)
                .setContentIntent(pendingIntent)
                .setWhen(System.currentTimeMillis());
        if (Build.VERSION.SDK_INT < 26) builder.setPriority(Notification.PRIORITY_HIGH);
        String safeTag = (tag == null || tag.trim().isEmpty()) ? "lanlink" : tag;
        if (safeTag.length() > 100) safeTag = safeTag.substring(0, 100);
        int id = (int) (System.currentTimeMillis() & 0x7fffffff);
        manager.notify(safeTag, id, builder.build());
    }

    @Override
    public void onRequestPermissionsResult(int requestCode, String[] permissions, int[] grantResults) {
        super.onRequestPermissionsResult(requestCode, permissions, grantResults);
        if (requestCode == REQ_MEDIA_PERMISSIONS) {
            if (pendingPermissionRequest != null) {
                boolean granted = grantResults.length > 0;
                for (int result : grantResults) if (result != PackageManager.PERMISSION_GRANTED) granted = false;
                if (granted) pendingPermissionRequest.grant(pendingPermissionRequest.getResources());
                else pendingPermissionRequest.deny();
                pendingPermissionRequest = null;
            }
            return;
        }
        if (requestCode == REQ_NOTIFICATION) {
            boolean granted = grantResults.length > 0 && grantResults[0] == PackageManager.PERMISSION_GRANTED;
            if (granted) {
                if (pendingNotify != null) {
                    showNotification(pendingNotify[0], pendingNotify[1], pendingNotify[2]);
                    pendingNotify = null;
                }
            } else {
                pendingNotify = null;
                Toast.makeText(this, "未获得通知权限，可在「通知权限设置」中开启", Toast.LENGTH_LONG).show();
            }
        }
    }

    @Override
    protected void onActivityResult(int requestCode, int resultCode, Intent data) {
        super.onActivityResult(requestCode, resultCode, data);
        if (requestCode == REQ_FILE_CHOOSER && filePathCallback != null) {
            Uri[] result = WebChromeClient.FileChooserParams.parseResult(resultCode, data);
            filePathCallback.onReceiveValue(result);
            filePathCallback = null;
        }
    }

    @Override
    public void onBackPressed() {
        if (!showingConnectPage && webView != null && webView.canGoBack()) {
            webView.goBack();
            return;
        }
        super.onBackPressed();
    }

    @Override
    protected void onDestroy() {
        if (filePathCallback != null) {
            filePathCallback.onReceiveValue(null);
            filePathCallback = null;
        }
        if (pendingPermissionRequest != null) {
            pendingPermissionRequest.deny();
            pendingPermissionRequest = null;
        }
        if (notificationScript != null) {
            try { notificationScript.remove(); } catch (Exception ignored) {}
            notificationScript = null;
        }
        if (webView != null) {
            webView.loadUrl("about:blank");
            webView.destroy();
            webView = null;
        }
        super.onDestroy();
    }

    private static String normalizeServerUrl(String raw) {
        String value = raw == null ? "" : raw.trim();
        if (value.isEmpty()) return null;
        if (!value.matches("^[a-zA-Z][a-zA-Z0-9+.-]*://.*$")) value = "http://" + value;
        try {
            URI uri = new URI(value);
            String scheme = uri.getScheme();
            if (scheme == null) return null;
            scheme = scheme.toLowerCase(Locale.ROOT);
            if (!scheme.equals("http") && !scheme.equals("https")) return null;
            if (uri.getRawUserInfo() != null) return null;
            String host = uri.getHost();
            if (host == null || host.isEmpty()) return null;
            String path = uri.getRawPath();
            if (path != null && !path.isEmpty() && !path.equals("/")) return null;
            if (uri.getRawQuery() != null || uri.getRawFragment() != null) return null;
            int port = uri.getPort();
            if (port == -1) port = scheme.equals("https") ? 443 : 80;
            if (port < 1 || port > 65535) return null;
            String hostPart;
            if (host.startsWith("[") && host.endsWith("]")) hostPart = host;
            else if (host.contains(":")) hostPart = "[" + host + "]";
            else hostPart = host;
            return scheme + "://" + hostPart + ":" + port;
        } catch (Exception e) {
            return null;
        }
    }

    private ProbeResult probeServer(String normalized) {
        HttpURLConnection connection = null;
        try {
            URL url = new URL(normalized + "/api/health");
            connection = (HttpURLConnection) url.openConnection();
            connection.setConnectTimeout(4000);
            connection.setReadTimeout(4000);
            connection.setRequestMethod("GET");
            connection.setRequestProperty("Accept", "application/json");
            int code = connection.getResponseCode();
            if (code != 200) return new ProbeResult(false, "服务器返回 HTTP " + code, "");
            String text = readText(connection.getInputStream());
            JSONObject obj = new JSONObject(text);
            if (!obj.optBoolean("ok", false) || !"LANLink".equals(obj.optString("name", ""))) {
                return new ProbeResult(false, "这不是 LANLink 服务器", "");
            }
            return new ProbeResult(true, "", obj.optString("version", ""));
        } catch (Exception e) {
            return new ProbeResult(false, "无法连接到服务器，请确认地址和端口正确、服务端已启动", "");
        } finally {
            if (connection != null) connection.disconnect();
        }
    }

    private static String readText(InputStream input) throws Exception {
        try (InputStream in = input; ByteArrayOutputStream out = new ByteArrayOutputStream()) {
            byte[] buffer = new byte[8192];
            int count;
            while ((count = in.read(buffer)) != -1) out.write(buffer, 0, count);
            return out.toString("UTF-8");
        }
    }

    private String readAsset(String name) {
        try (InputStream in = getAssets().open(name)) {
            return readText(in);
        } catch (Exception e) {
            return null;
        }
    }

    private String appVersion() {
        try {
            String version = getPackageManager().getPackageInfo(getPackageName(), 0).versionName;
            return version == null ? "1.11.0" : version;
        } catch (Exception e) {
            return "1.11.0";
        }
    }

    private int dp(int value) {
        return Math.round(value * getResources().getDisplayMetrics().density);
    }

    private static final class ProbeResult {
        final boolean ok;
        final String error;
        final String version;

        ProbeResult(boolean ok, String error, String version) {
            this.ok = ok;
            this.error = error == null ? "" : error;
            this.version = version == null ? "" : version;
        }
    }

    private final class NativeBridge {
        @JavascriptInterface
        public String getConnectStateJson() {
            try {
                JSONObject state = new JSONObject();
                state.put("savedServer", currentServer);
                state.put("defaultServer", "http://127.0.0.1:3210");
                state.put("pendingError", connectPageError);
                state.put("appVersion", appVersion());
                state.put("autoConnect", connectPageAutoConnect);
                return state.toString();
            } catch (Exception e) {
                return "{\"savedServer\":\"\",\"defaultServer\":\"http://127.0.0.1:3210\",\"pendingError\":\"\",\"appVersion\":\"1.11.0\",\"autoConnect\":true}";
            }
        }

        @JavascriptInterface
        public String probeServerJson(String raw) {
            String normalized = normalizeServerUrl(raw);
            if (normalized == null) return errorJson("请输入有效的 http(s) 服务器地址");
            ProbeResult result = probeServer(normalized);
            try {
                JSONObject obj = new JSONObject();
                obj.put("ok", result.ok);
                if (!result.ok) obj.put("error", result.error);
                if (result.ok) obj.put("version", result.version);
                return obj.toString();
            } catch (Exception e) {
                return "{\"ok\":false,\"error\":\"无法连接到服务器\"}";
            }
        }

        @JavascriptInterface
        public String connectJson(String raw) {
            String normalized = normalizeServerUrl(raw);
            if (normalized == null) return errorJson("请输入有效的 http(s) 服务器地址（可省略 http://）");
            ProbeResult result = probeServer(normalized);
            if (!result.ok) return errorJson(result.error);
            currentServer = normalized;
            connectPageError = "";
            connectPageAutoConnect = true;
            getSharedPreferences(PREFS, MODE_PRIVATE).edit().putString(PREF_SERVER, normalized).apply();
            runOnUiThread(() -> {
                showingConnectPage = false;
                if (menuButton != null) menuButton.setVisibility(View.VISIBLE);
                installNotificationScript();
                webView.clearHistory();
                webView.loadUrl(normalized + "/");
            });
            try {
                JSONObject obj = new JSONObject();
                obj.put("ok", true);
                obj.put("version", result.version);
                return obj.toString();
            } catch (Exception e) {
                return "{\"ok\":true}";
            }
        }

        @JavascriptInterface
        public void notifyMessage(String title, String body, String tag) {
            runOnUiThread(() -> requestOrShowNotification(title, body, tag));
        }

        @JavascriptInterface
        public boolean notificationPermissionGranted() {
            return MainActivity.this.notificationPermissionGranted();
        }

        @JavascriptInterface
        public void requestNotificationPermission() {
            runOnUiThread(() -> {
                notificationPermissionRequested = false;
                requestNotificationPermissionIfNeeded();
            });
        }

        @JavascriptInterface
        public void openExternal(String url) {
            runOnUiThread(() -> MainActivity.this.openExternal(url));
        }

        @JavascriptInterface
        public String getPlatform() {
            return "android";
        }

        private String errorJson(String message) {
            try {
                JSONObject obj = new JSONObject();
                obj.put("ok", false);
                obj.put("error", message);
                return obj.toString();
            } catch (Exception e) {
                return "{\"ok\":false,\"error\":\"无法连接到服务器\"}";
            }
        }
    }
}
