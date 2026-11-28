package app.spurwerk.editor;

import android.app.Activity;
import android.content.ActivityNotFoundException;
import android.content.Intent;
import android.net.Uri;
import android.os.Bundle;
import android.provider.DocumentsContract;
import android.webkit.ValueCallback;
import android.webkit.WebChromeClient;
import android.webkit.WebResourceRequest;
import android.webkit.WebResourceResponse;
import android.webkit.WebView;
import android.webkit.WebViewClient;
import android.widget.FrameLayout;

import java.io.IOException;
import java.util.ArrayList;
import java.util.Collections;

/** WebView shell: serves the UI from assets/ui under https://spurwerk.local and bridges the media picker. */
public final class MainActivity extends Activity {
    private static final String ASSET_HOST = "spurwerk.local";
    private static final String ENTRY = "https://" + ASSET_HOST + "/index.html";
    private static final int PICK_MEDIA = 1;
    private static final int BACKGROUND = 0xFF17181D;

    private ValueCallback<Uri[]> pendingMedia;
    private WebView view;

    @Override
    protected void onCreate(Bundle state) {
        super.onCreate(state);
        getWindow().setStatusBarColor(BACKGROUND);
        getWindow().setNavigationBarColor(BACKGROUND);
        view = new WebView(this);
        view.setBackgroundColor(BACKGROUND);
        view.getSettings().setJavaScriptEnabled(true);
        view.getSettings().setDomStorageEnabled(true);
        view.getSettings().setAllowFileAccess(false);
        view.getSettings().setAllowContentAccess(true);
        view.getSettings().setMediaPlaybackRequiresUserGesture(false);
        view.setWebChromeClient(new MediaPicker());
        view.setWebViewClient(new LocalAssets());
        setContentView(view);
        if (state == null || view.restoreState(state) == null) {
            view.loadUrl(ENTRY);
        }
    }

    @Override
    protected void onSaveInstanceState(Bundle state) {
        view.saveState(state);
        super.onSaveInstanceState(state);
    }

    @Override
    public void onBackPressed() {
        view.evaluateJavascript(
                "(() => { const dialog = document.querySelector('dialog[open]'); if (!dialog) return false; dialog.close(); return true; })()",
                closedDialog -> {
                    if (isFinishing() || "true".equals(closedDialog)) return;
                    if (view.canGoBack()) {
                        view.goBack();
                    } else {
                        super.onBackPressed();
                    }
                });
    }

    @Override
    protected void onActivityResult(int request, int result, Intent data) {
        super.onActivityResult(request, result, data);
        if (request != PICK_MEDIA) return;
        if (result != RESULT_OK || data == null) {
            deliverMedia(null);
            return;
        }
        ArrayList<Uri> documents = new ArrayList<>();
        if (data.getClipData() == null) {
            addDocument(documents, data.getData());
        } else {
            for (int i = 0; i < data.getClipData().getItemCount(); i++) {
                addDocument(documents, data.getClipData().getItemAt(i).getUri());
            }
        }
        deliverMedia(documents.isEmpty() ? null : documents.toArray(new Uri[0]));
    }

    @Override
    protected void onDestroy() {
        deliverMedia(null);
        setContentView(new FrameLayout(this));
        view.destroy();
        super.onDestroy();
    }

    private void addDocument(ArrayList<Uri> documents, Uri uri) {
        if (uri != null && "content".equals(uri.getScheme()) && DocumentsContract.isDocumentUri(this, uri)) {
            documents.add(uri);
        }
    }

    private void deliverMedia(Uri[] uris) {
        ValueCallback<Uri[]> callback = pendingMedia;
        pendingMedia = null;
        if (callback != null) callback.onReceiveValue(uris);
    }

    private final class LocalAssets extends WebViewClient {
        private String assetMimeType(String path) {
            if (path == null) return null;
            switch (path) {
                case "/index.html":
                    return "text/html";
                case "/styles.css":
                    return "text/css";
                case "/app.js":
                case "/timeline.js":
                case "/preview.js":
                case "/media.js":
                case "/composition.js":
                case "/effect-model.js":
                case "/effect-preview.js":
                case "/text-model.js":
                case "/text-preview.js":
                case "/state.js":
                    return "application/javascript";
                default:
                    return null;
            }
        }

        @Override
        public WebResourceResponse shouldInterceptRequest(WebView webView, WebResourceRequest request) {
            Uri url = request.getUrl();
            String path = url.getPath();
            String mime = assetMimeType(path);
            if ("https".equals(url.getScheme()) && ASSET_HOST.equals(url.getHost()) && mime != null) {
                try {
                    return new WebResourceResponse(mime, "UTF-8", getAssets().open("ui" + path));
                } catch (IOException ignored) {
                    // Fall through to 404.
                }
            }
            return new WebResourceResponse("text/plain", "UTF-8", 404, "Not found", Collections.emptyMap(), null);
        }

        @Override
        public boolean shouldOverrideUrlLoading(WebView webView, WebResourceRequest request) {
            String url = request.getUrl().toString();
            return !(url.startsWith(ENTRY + "#") || ENTRY.equals(url));
        }
    }

    private final class MediaPicker extends WebChromeClient {
        @Override
        public boolean onShowFileChooser(WebView webView, ValueCallback<Uri[]> callback, FileChooserParams params) {
            deliverMedia(null);
            pendingMedia = callback;
            String type = "video/*";
            boolean images = false;
            for (String accept : params.getAcceptTypes()) {
                if (accept.startsWith("image/")) images = true;
                if (accept.startsWith("audio/")) type = "audio/*";
                if (accept.equals("text/plain") || accept.equals("application/x-subrip") || accept.equals(".srt")) type = "*/*";
            }
            Intent intent = new Intent(Intent.ACTION_OPEN_DOCUMENT);
            intent.addCategory(Intent.CATEGORY_OPENABLE);
            intent.setType(images ? "*/*" : type);
            if (images) {
                intent.putExtra(Intent.EXTRA_MIME_TYPES, new String[] {"image/png", "image/jpeg", "video/*"});
            }
            intent.putExtra(Intent.EXTRA_ALLOW_MULTIPLE, params.getMode() == FileChooserParams.MODE_OPEN_MULTIPLE);
            try {
                startActivityForResult(intent, PICK_MEDIA);
            } catch (ActivityNotFoundException e) {
                deliverMedia(null);
            }
            return true;
        }
    }
}
