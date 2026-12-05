package dev.scopelace.burp;

import burp.api.montoya.BurpExtension;
import burp.api.montoya.MontoyaApi;
import burp.api.montoya.core.ToolType;
import burp.api.montoya.http.handler.HttpHandler;
import burp.api.montoya.http.handler.HttpRequestToBeSent;
import burp.api.montoya.http.handler.HttpResponseReceived;
import burp.api.montoya.http.handler.RequestToBeSentAction;
import burp.api.montoya.http.handler.ResponseReceivedAction;
import burp.api.montoya.http.message.HttpHeader;
import burp.api.montoya.http.message.HttpRequestResponse;
import burp.api.montoya.ui.contextmenu.ContextMenuEvent;
import burp.api.montoya.ui.contextmenu.ContextMenuItemsProvider;
import burp.api.montoya.http.message.requests.HttpRequest;
import burp.api.montoya.persistence.Preferences;
import burp.api.montoya.proxy.websocket.BinaryMessageReceivedAction;
import burp.api.montoya.proxy.websocket.BinaryMessageToBeSentAction;
import burp.api.montoya.proxy.websocket.InterceptedBinaryMessage;
import burp.api.montoya.proxy.websocket.InterceptedTextMessage;
import burp.api.montoya.proxy.websocket.ProxyMessageHandler;
import burp.api.montoya.proxy.websocket.TextMessageReceivedAction;
import burp.api.montoya.proxy.websocket.TextMessageToBeSentAction;
import burp.api.montoya.websocket.Direction;

import javax.swing.*;
import java.awt.*;
import java.net.URI;
import java.net.http.HttpClient;
import java.net.http.HttpResponse;
import java.time.Duration;
import java.time.Instant;
import java.util.ArrayList;
import java.util.Base64;
import java.util.concurrent.CopyOnWriteArrayList;
import java.util.regex.Matcher;
import java.util.regex.Pattern;
import burp.api.montoya.http.HttpService;
import java.util.List;
import java.util.Set;
import java.util.concurrent.ConcurrentLinkedQueue;
import java.util.concurrent.Executors;
import java.util.concurrent.ScheduledExecutorService;
import java.util.concurrent.TimeUnit;

/**
 * ScopeLace sync for Burp Suite: copies the traffic Burp's Proxy and
 * Repeater see to a ScopeLace running on this machine, in small HAR batches.
 *
 * It only reads: it never changes, drops or sends a request. ScopeLace
 * applies the program's scope and redaction on arrival, exactly as for a
 * dropped file; "Only Burp's target scope" filters before anything leaves
 * Burp. The ScopeLace address must be loopback.
 */
public final class ScopeLaceExtension implements BurpExtension {
    private static final int BATCH = 50;
    private static final int MAX_QUEUE = 5_000;
    private static final int MAX_BODY = 1_000_000;
    private static final Set<String> LOOPBACK = Set.of("127.0.0.1", "localhost", "::1", "[::1]");

    private final ConcurrentLinkedQueue<Item> queue = new ConcurrentLinkedQueue<>();
    private final HttpClient http = HttpClient.newBuilder().connectTimeout(Duration.ofSeconds(5)).build();
    private ScheduledExecutorService timer;
    private MontoyaApi api;
    private Preferences prefs;
    private JLabel status;
    private JTextField analysis;

    private record Item(String json, boolean repeater) {}

    /** One proxied WebSocket: its upgrade request and the frames not sent to ScopeLace yet. */
    private static final class Socket {
        final HttpRequest upgrade;
        final List<String> frames = new ArrayList<>();
        volatile long lastFrame = System.currentTimeMillis();
        volatile boolean closed;
        Socket(HttpRequest upgrade) { this.upgrade = upgrade; }
    }
    private final List<Socket> sockets = new CopyOnWriteArrayList<>();
    private static final int WS_BATCH = 200;
    private static final long WS_IDLE_MS = 10_000;

    @Override
    public void initialize(MontoyaApi api) {
        this.api = api;
        this.prefs = api.persistence().preferences();
        api.extension().setName("ScopeLace sync");
        api.http().registerHttpHandler(new Handler());
        api.proxy().registerWebSocketCreationHandler(creation -> {
            if (!flag("on", false) || !flag("websockets", true) || pref("key", "").isEmpty()) return;
            HttpRequest up = creation.upgradeRequest();
            if (flag("burpScope", true) && !api.scope().isInScope(up.url())) return;
            Socket sock = new Socket(up);
            sockets.add(sock);
            creation.proxyWebSocket().registerProxyMessageHandler(new Frames(sock));
        });
        api.userInterface().registerSuiteTab("ScopeLace", panel());
        api.userInterface().registerContextMenuItemsProvider(new ContextMenuItemsProvider() {
            @Override
            public List<Component> provideMenuItems(ContextMenuEvent event) {
                List<HttpRequestResponse> chosen = new ArrayList<>(event.selectedRequestResponses());
                if (chosen.isEmpty()) event.messageEditorRequestResponse().ifPresent(editor -> chosen.add(editor.requestResponse()));
                if (chosen.isEmpty()) return List.of();
                JMenuItem item = new JMenuItem("Send to ScopeLace");
                item.addActionListener(e -> {
                    if (!timer.isShutdown()) timer.execute(() -> sendChosen(chosen));
                });
                return List.of(item);
            }
        });
        timer = Executors.newSingleThreadScheduledExecutor(r -> {
            Thread t = new Thread(r, "scopelace-sync");
            t.setDaemon(true);
            return t;
        });
        timer.scheduleWithFixedDelay(this::flush, 3, 3, TimeUnit.SECONDS);
        api.extension().registerUnloadingHandler(() -> timer.shutdownNow());
        api.logging().logToOutput("ScopeLace sync loaded. Paste an ingest key in the ScopeLace tab to start.");
    }

    private String pref(String key, String fallback) {
        String v = prefs.getString(key);
        return v == null || v.isBlank() ? fallback : v;
    }

    private boolean flag(String key, boolean fallback) {
        Boolean v = prefs.getBoolean(key);
        return v == null ? fallback : v;
    }

    private final class Handler implements HttpHandler {
        @Override
        public RequestToBeSentAction handleHttpRequestToBeSent(HttpRequestToBeSent request) {
            return RequestToBeSentAction.continueWith(request);
        }

        @Override
        public ResponseReceivedAction handleHttpResponseReceived(HttpResponseReceived response) {
            try {
                boolean proxy = response.toolSource().isFromTool(ToolType.PROXY);
                boolean repeater = response.toolSource().isFromTool(ToolType.REPEATER);
                if (!flag("on", false) || pref("key", "").isEmpty()) return ResponseReceivedAction.continueWith(response);
                if (!((proxy && flag("proxy", true)) || (repeater && flag("repeater", true)))) return ResponseReceivedAction.continueWith(response);
                HttpRequest req = response.initiatingRequest();
                if (flag("burpScope", true) && !api.scope().isInScope(req.url())) return ResponseReceivedAction.continueWith(response);
                if (queue.size() < MAX_QUEUE) queue.add(new Item(Har.entry(req, response, Instant.now()), repeater));
            } catch (RuntimeException e) {
                api.logging().logToError("ScopeLace sync: " + e.getMessage());
            }
            return ResponseReceivedAction.continueWith(response);
        }
    }

    /** Records each frame as it passes; never changes or drops one. */
    private final class Frames implements ProxyMessageHandler {
        private final Socket sock;
        Frames(Socket sock) { this.sock = sock; }

        private void add(String type, int opcode, String data) {
            synchronized (sock) {
                if (sock.frames.size() < 5_000) sock.frames.add(Har.frame(type, opcode, data));
                sock.lastFrame = System.currentTimeMillis();
            }
        }

        @Override
        public TextMessageReceivedAction handleTextMessageReceived(InterceptedTextMessage m) {
            add(m.direction() == Direction.CLIENT_TO_SERVER ? "send" : "receive", 1, m.payload());
            return TextMessageReceivedAction.continueWith(m);
        }

        @Override
        public TextMessageToBeSentAction handleTextMessageToBeSent(InterceptedTextMessage m) {
            return TextMessageToBeSentAction.continueWith(m);
        }

        @Override
        public BinaryMessageReceivedAction handleBinaryMessageReceived(InterceptedBinaryMessage m) {
            add(m.direction() == Direction.CLIENT_TO_SERVER ? "send" : "receive", 2, Base64.getEncoder().encodeToString(m.payload().getBytes()));
            return BinaryMessageReceivedAction.continueWith(m);
        }

        @Override
        public BinaryMessageToBeSentAction handleBinaryMessageToBeSent(InterceptedBinaryMessage m) {
            return BinaryMessageToBeSentAction.continueWith(m);
        }

        @Override
        public void onClose() {
            sock.closed = true;
        }
    }

    /** Frames go out per socket: when it closes, after 10 s of quiet, or every 200 frames. */
    private void flushSockets() {
        long now = System.currentTimeMillis();
        for (Socket sock : sockets) {
            List<String> batch;
            synchronized (sock) {
                boolean due = sock.closed || sock.frames.size() >= WS_BATCH || (!sock.frames.isEmpty() && now - sock.lastFrame > WS_IDLE_MS);
                if (!due) continue;
                batch = new ArrayList<>(sock.frames.subList(0, Math.min(sock.frames.size(), 1000)));
            }
            if (!batch.isEmpty() && !send(List.of(Har.wsEntry(sock.upgrade, batch, Instant.now())), "burp")) continue;
            synchronized (sock) {
                sock.frames.subList(0, batch.size()).clear();
                if (sock.closed && sock.frames.isEmpty()) sockets.remove(sock);
            }
        }
    }

    private static final Pattern OUTBOX_ITEM = Pattern.compile("\\{\"id\":\"([^\"]*)\",\"name\":\"((?:[^\"\\\\]|\\\\.)*)\",\"host\":\"([^\"]*)\",\"port\":(\\d+),\"secure\":(true|false),\"raw\":\"([A-Za-z0-9+/=]*)\"\\}");

    /**
     * Requests you chose in ScopeLace ("Open in Burp Repeater") become Repeater
     * tabs. Nothing is sent: you review the tab and press Send yourself.
     */
    private void pollOutbox() {
        if (!flag("on", false) || !flag("outbox", true) || pref("key", "").isEmpty()) return;
        String base = pref("url", "http://127.0.0.1:8765");
        URI uri;
        try {
            uri = URI.create(base.replaceAll("/+$", "") + "/api/ingest/outbox");
            if (!LOOPBACK.contains(uri.getHost())) return;
        } catch (IllegalArgumentException e) {
            return;
        }
        try {
            var req = java.net.http.HttpRequest.newBuilder(uri).timeout(Duration.ofSeconds(10)).header("Authorization", "Bearer " + pref("key", "")).GET().build();
            HttpResponse<String> res = http.send(req, HttpResponse.BodyHandlers.ofString());
            if (res.statusCode() != 200) return;
            Matcher m = OUTBOX_ITEM.matcher(res.body());
            int n = 0;
            while (m.find()) {
                String name = m.group(2).replace("\\\"", "\"").replace("\\\\", "\\");
                HttpService service = HttpService.httpService(m.group(3), Integer.parseInt(m.group(4)), Boolean.parseBoolean(m.group(5)));
                String raw = new String(Base64.getDecoder().decode(m.group(6)), java.nio.charset.StandardCharsets.UTF_8);
                api.repeater().sendToRepeater(burp.api.montoya.http.message.requests.HttpRequest.httpRequest(service, raw), name);
                n++;
            }
            if (n > 0) setStatus("Opened " + n + " request" + (n == 1 ? "" : "s") + " from ScopeLace in Repeater (not sent)");
        } catch (Exception e) {
            // ScopeLace not running: try again later.
        }
    }

    private static final Pattern ANALYZE = Pattern.compile("\"(/p/[A-Za-z0-9_-]+/analyze/[A-Za-z0-9_-]+)\"");

    /**
     * Copies the requests picked from the right-click menu, with their responses.
     * Works with "Send traffic to ScopeLace" off too. Nothing is sent to a target.
     */
    private void sendChosen(List<HttpRequestResponse> chosen) {
        if (pref("key", "").isEmpty()) {
            setStatus("Add your ScopeLace key in this tab and press Save first.");
            return;
        }
        List<String> entries = new ArrayList<>();
        int skipped = 0;
        for (HttpRequestResponse pair : chosen) {
            if (entries.size() >= BATCH) break;
            if (!pair.hasResponse() || (flag("burpScope", true) && !api.scope().isInScope(pair.request().url()))) {
                skipped++;
                continue;
            }
            // Burp does not always know when it was sent; the epoch tells ScopeLace "no capture time".
            Instant at = pair.timingData().map(t -> t.timeRequestSent().toInstant()).orElse(Instant.EPOCH);
            entries.add(Har.entry(pair.request(), pair.response(), at));
        }
        if (entries.isEmpty()) {
            setStatus("Nothing sent: no response yet, or outside Burp's target scope.");
            return;
        }
        String answer = post(entries, "burp-send");
        if (answer == null) return;
        Matcher m = ANALYZE.matcher(answer);
        String link = m.find() ? pref("url", "http://127.0.0.1:8765").replaceAll("/+$", "") + m.group(1) : "";
        SwingUtilities.invokeLater(() -> {
            if (analysis != null) analysis.setText(link);
        });
        if (skipped > 0) setStatus("Sent " + entries.size() + ", skipped " + skipped + " · " + answer);
    }

    /** Sends what is queued, Proxy and Repeater apart so ScopeLace can tell resends from browsing. */
    private void flush() {
        pollOutbox();
        flushSockets();
        for (boolean repeater : new boolean[] {false, true}) {
            List<String> batch = new ArrayList<>();
            for (Item it : queue) {
                if (it.repeater() == repeater && batch.size() < BATCH) batch.add(it.json());
            }
            if (batch.isEmpty()) continue;
            if (send(batch, repeater ? "burp-repeater" : "burp")) {
                int left = batch.size();
                var iter = queue.iterator();
                while (iter.hasNext() && left > 0) {
                    if (iter.next().repeater() == repeater) {
                        iter.remove();
                        left--;
                    }
                }
            }
        }
    }

    private boolean send(List<String> entries, String source) {
        return post(entries, source) != null || dropped;
    }

    /** True after ScopeLace refused a batch for good. Used only on the timer thread. */
    private boolean dropped;

    /** ScopeLace's answer, or null when the batch was not accepted. */
    private String post(List<String> entries, String source) {
        dropped = false;
        String base = pref("url", "http://127.0.0.1:8765");
        URI uri;
        try {
            uri = URI.create(base.replaceAll("/+$", "") + "/api/ingest/har");
            if (!LOOPBACK.contains(uri.getHost())) {
                setStatus("Refusing " + uri.getHost() + ": ScopeLace must be on this machine");
                return null;
            }
        } catch (IllegalArgumentException e) {
            setStatus("Bad ScopeLace address");
            return null;
        }
        String body = "{\"log\":{\"version\":\"1.2\",\"creator\":{\"name\":\"scopelace-burp\",\"version\":\"1\"},\"entries\":[" + String.join(",", entries) + "]}}";
        var request = java.net.http.HttpRequest.newBuilder(uri)
                .timeout(Duration.ofSeconds(20))
                .header("Authorization", "Bearer " + pref("key", ""))
                .header("Content-Type", "application/x-har+json")
                .header("X-ScopeLace-Client", "1")
                .header("X-ScopeLace-Source", source)
                .POST(java.net.http.HttpRequest.BodyPublishers.ofString(body))
                .build();
        try {
            HttpResponse<String> res = http.send(request, HttpResponse.BodyHandlers.ofString());
            if (res.statusCode() == 200) {
                setStatus("Sent " + entries.size() + " from " + source + " · " + res.body());
                return res.body();
            }
            setStatus("ScopeLace answered " + res.statusCode() + ": " + res.body());
            // A wrong key or a refused batch will not get better by retrying: drop it.
            dropped = res.statusCode() >= 400 && res.statusCode() < 500;
            return null;
        } catch (Exception e) {
            setStatus("ScopeLace not reachable at " + base + " (will retry)");
            return null;
        }
    }

    private void setStatus(String s) {
        SwingUtilities.invokeLater(() -> {
            if (status != null) status.setText(s.length() > 200 ? s.substring(0, 200) : s);
        });
    }

    private JComponent panel() {
        JPanel p = new JPanel(new GridBagLayout());
        GridBagConstraints c = new GridBagConstraints();
        c.insets = new Insets(6, 8, 6, 8);
        c.anchor = GridBagConstraints.WEST;
        c.fill = GridBagConstraints.HORIZONTAL;

        JTextField url = new JTextField(pref("url", "http://127.0.0.1:8765"), 30);
        JPasswordField key = new JPasswordField(pref("key", ""), 30);
        JCheckBox on = new JCheckBox("Send traffic to ScopeLace", flag("on", false));
        JCheckBox proxy = new JCheckBox("Proxy", flag("proxy", true));
        JCheckBox repeater = new JCheckBox("Repeater (shows in Back from Proxy)", flag("repeater", true));
        JCheckBox burpScope = new JCheckBox("Only Burp's target scope", flag("burpScope", true));
        JCheckBox websockets = new JCheckBox("WebSocket frames (Proxy)", flag("websockets", true));
        JCheckBox outbox = new JCheckBox("Accept \"Open in Burp Repeater\" from ScopeLace (opens a tab, never sends)", flag("outbox", true));
        JButton save = new JButton("Save");
        status = new JLabel("Not sending yet.");
        analysis = new JTextField("", 30);
        analysis.setEditable(false);

        save.addActionListener(e -> {
            prefs.setString("url", url.getText().trim());
            prefs.setString("key", new String(key.getPassword()).trim());
            prefs.setBoolean("on", on.isSelected());
            prefs.setBoolean("proxy", proxy.isSelected());
            prefs.setBoolean("repeater", repeater.isSelected());
            prefs.setBoolean("burpScope", burpScope.isSelected());
            prefs.setBoolean("websockets", websockets.isSelected());
            prefs.setBoolean("outbox", outbox.isSelected());
            setStatus(on.isSelected() ? "Saved: sending every 3 s." : "Saved: not sending.");
        });

        int y = 0;
        c.gridx = 0; c.gridy = y; p.add(new JLabel("<html><b>ScopeLace sync</b> &nbsp; copies Proxy and Repeater traffic to ScopeLace on this machine, and opens requests you choose in ScopeLace as Repeater tabs. It never changes, drops or sends requests.</html>"), c);
        c.gridy = ++y; p.add(new JLabel("ScopeLace address (loopback only)"), c);
        c.gridy = ++y; p.add(url, c);
        c.gridy = ++y; p.add(new JLabel("Ingest key (ScopeLace → program → Capture → Browser extension keys)"), c);
        c.gridy = ++y; p.add(key, c);
        c.gridy = ++y; p.add(on, c);
        c.gridy = ++y; p.add(proxy, c);
        c.gridy = ++y; p.add(repeater, c);
        c.gridy = ++y; p.add(websockets, c);
        c.gridy = ++y; p.add(outbox, c);
        c.gridy = ++y; p.add(burpScope, c);
        c.gridy = ++y; p.add(save, c);
        c.gridy = ++y; p.add(status, c);
        c.gridy = ++y; p.add(new JLabel("Right-click a request and choose Send to ScopeLace. Link to its analysis:"), c);
        c.gridy = ++y; p.add(analysis, c);
        c.gridy = ++y; c.weighty = 1; p.add(new JPanel(), c);
        JPanel outer = new JPanel(new BorderLayout());
        outer.add(p, BorderLayout.NORTH);
        return new JScrollPane(outer);
    }

    /** HAR 1.2 entries as JSON text, without a JSON library (Burp extensions ship as one jar). */
    static final class Har {
        private Har() {}

        static String entry(HttpRequest req, burp.api.montoya.http.message.responses.HttpResponse res, Instant at) {
            StringBuilder b = new StringBuilder(1024);
            b.append("{\"startedDateTime\":").append(str(at.toString()))
             .append(",\"time\":0,\"request\":{\"method\":").append(str(req.method()))
             .append(",\"url\":").append(str(req.url()))
             .append(",\"httpVersion\":").append(str(req.httpVersion() == null ? "HTTP/1.1" : req.httpVersion()))
             .append(",\"headers\":").append(headers(req.headers()))
             .append(",\"queryString\":[],\"cookies\":[],\"headersSize\":-1,\"bodySize\":").append(req.body().length());
            if (req.body().length() > 0) {
                String mime = req.headerValue("Content-Type");
                b.append(",\"postData\":{\"mimeType\":").append(str(mime == null ? "" : mime))
                 .append(",\"text\":").append(str(cap(req.bodyToString()))).append('}');
            }
            String mime = res.headerValue("Content-Type");
            b.append("},\"response\":{\"status\":").append(res.statusCode())
             .append(",\"statusText\":").append(str(res.reasonPhrase() == null ? "" : res.reasonPhrase()))
             .append(",\"httpVersion\":").append(str(res.httpVersion() == null ? "HTTP/1.1" : res.httpVersion()))
             .append(",\"headers\":").append(headers(res.headers()))
             .append(",\"cookies\":[],\"content\":{\"size\":").append(res.body().length())
             .append(",\"mimeType\":").append(str(mime == null ? "" : mime));
            if (textual(mime)) b.append(",\"text\":").append(str(cap(res.bodyToString())));
            b.append("},\"redirectURL\":\"\",\"headersSize\":-1,\"bodySize\":").append(res.body().length())
             .append("},\"cache\":{},\"timings\":{\"send\":0,\"wait\":0,\"receive\":0}}");
            return b.toString();
        }

        /** One frame in HAR's _webSocketMessages form; time in seconds since the epoch. */
        static String frame(String type, int opcode, String data) {
            return "{\"type\":" + str(type) + ",\"time\":" + (System.currentTimeMillis() / 1000.0) + ",\"opcode\":" + opcode + ",\"data\":" + str(cap(data)) + "}";
        }

        /** The upgrade request with its frames, the way browsers export WebSockets in HAR. */
        static String wsEntry(HttpRequest req, List<String> frames, Instant at) {
            return "{\"startedDateTime\":" + str(at.toString())
                + ",\"time\":0,\"request\":{\"method\":\"GET\",\"url\":" + str(req.url().replaceFirst("^http", "ws"))
                + ",\"httpVersion\":\"HTTP/1.1\",\"headers\":" + headers(req.headers())
                + ",\"queryString\":[],\"cookies\":[],\"headersSize\":-1,\"bodySize\":0}"
                + ",\"response\":{\"status\":101,\"statusText\":\"Switching Protocols\",\"httpVersion\":\"HTTP/1.1\",\"headers\":[],\"cookies\":[],\"content\":{\"size\":0,\"mimeType\":\"\"},\"redirectURL\":\"\",\"headersSize\":-1,\"bodySize\":0}"
                + ",\"cache\":{},\"timings\":{\"send\":0,\"wait\":0,\"receive\":0},\"_webSocketMessages\":[" + String.join(",", frames) + "]}";
        }

        static boolean textual(String mime) {
            if (mime == null) return false;
            String m = mime.toLowerCase();
            return m.startsWith("text/") || m.contains("json") || m.contains("xml") || m.contains("javascript") || m.contains("x-www-form-urlencoded") || m.contains("graphql");
        }

        static String cap(String s) {
            return s.length() > MAX_BODY ? s.substring(0, MAX_BODY) : s;
        }

        static String headers(List<HttpHeader> hs) {
            StringBuilder b = new StringBuilder("[");
            for (int i = 0; i < hs.size(); i++) {
                if (i > 0) b.append(',');
                b.append("{\"name\":").append(str(hs.get(i).name())).append(",\"value\":").append(str(hs.get(i).value())).append('}');
            }
            return b.append(']').toString();
        }

        static String str(String s) {
            StringBuilder b = new StringBuilder(s.length() + 16).append('"');
            for (int i = 0; i < s.length(); i++) {
                char ch = s.charAt(i);
                switch (ch) {
                    case '"' -> b.append("\\\"");
                    case '\\' -> b.append("\\\\");
                    case '\n' -> b.append("\\n");
                    case '\r' -> b.append("\\r");
                    case '\t' -> b.append("\\t");
                    default -> {
                        if (ch < 0x20) b.append(String.format("\\u%04x", (int) ch));
                        else b.append(ch);
                    }
                }
            }
            return b.append('"').toString();
        }
    }
}
