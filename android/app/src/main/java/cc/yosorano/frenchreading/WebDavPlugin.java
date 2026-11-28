package cc.yosorano.frenchreading;

import java.io.IOException;
import java.util.concurrent.TimeUnit;
import java.util.regex.Pattern;

import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;

import okhttp3.Call;
import okhttp3.Callback;
import okhttp3.HttpUrl;
import okhttp3.OkHttpClient;
import okhttp3.Request;
import okhttp3.Response;

/** Sends MKCOL, which the Android connection used by CapacitorHttp does not support. */
@CapacitorPlugin(name = "WebDav")
public class WebDavPlugin extends Plugin {
    private static final Pattern BASIC_AUTH = Pattern.compile("Basic [A-Za-z0-9+/]+={0,2}");
    private static final OkHttpClient CLIENT = new OkHttpClient.Builder()
        .followRedirects(false)
        .retryOnConnectionFailure(false)
        .connectTimeout(15, TimeUnit.SECONDS)
        .callTimeout(30, TimeUnit.SECONDS)
        .build();

    @PluginMethod
    public void createDirectory(PluginCall call) {
        String url = call.getString("url");
        HttpUrl target = url == null ? null : HttpUrl.parse(url);
        String authorization = call.getString("authorization");
        if (
            target == null ||
            !target.username().isEmpty() || !target.password().isEmpty() ||
            target.query() != null || target.fragment() != null ||
            !target.encodedPath().endsWith("/french-reading/") ||
            authorization == null || !BASIC_AUTH.matcher(authorization).matches()
        ) {
            call.reject("Invalid WebDAV directory request.");
            return;
        }

        Request request = new Request.Builder()
            .url(target)
            .header("Authorization", authorization)
            .method("MKCOL", null)
            .build();
        CLIENT.newCall(request).enqueue(new Callback() {
            @Override
            public void onFailure(Call requestCall, IOException error) {
                call.reject("WebDAV directory request failed.");
            }

            @Override
            public void onResponse(Call requestCall, Response response) {
                try (response) {
                    JSObject result = new JSObject();
                    result.put("status", response.code());
                    call.resolve(result);
                }
            }
        });
    }
}
