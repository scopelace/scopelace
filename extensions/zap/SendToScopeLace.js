// Send to ScopeLace: a ZAP "Targeted" script (JavaScript).
//
// Right-click a message in ZAP → "Invoke with script" → SendToScopeLace.js.
// The request and its response are copied to ScopeLace running on this
// computer (https://github.com/scopelace/scopelace). Nothing is sent to the
// target: the message is read from ZAP's history.
//
// Set your key below (ScopeLace: Import → Browser extension keys), or start ZAP
// with the SCOPELACE_INGEST_KEY environment variable. Only a loopback address
// is accepted. Cookies and authorization headers are copied too; ScopeLace
// applies the program's scope and masks secrets when they arrive.

/* global Java, print */

var ADDRESS = "http://127.0.0.1:8765";
var KEY = "";
var MAX_BODY = 1000000;

var System = Java.type("java.lang.System");
var URI = Java.type("java.net.URI");
var Duration = Java.type("java.time.Duration");
var Instant = Java.type("java.time.Instant");
var HttpClient = Java.type("java.net.http.HttpClient");
var HttpRequest = Java.type("java.net.http.HttpRequest");
var BodyHandlers = Java.type("java.net.http.HttpResponse.BodyHandlers");
var BodyPublishers = Java.type("java.net.http.HttpRequest.BodyPublishers");

function headersOf(header) {
  var list = [];
  var fields = header.getHeaders();
  for (var i = 0; i < fields.size(); i++) list.push({ name: String(fields.get(i).getName()), value: String(fields.get(i).getValue()) });
  return list;
}

function valueOf(headers, name) {
  for (var i = 0; i < headers.length; i++) if (headers[i].name.toLowerCase() === name) return headers[i].value;
  return "";
}

// Text bodies only, up to the size limit.
function textOf(body) {
  if (body.length() === 0 || body.length() > MAX_BODY) return null;
  var text = String(body.toString());
  return text.indexOf("\u0000") >= 0 || text.indexOf("\uFFFD") >= 0 ? null : text;
}

function entryOf(msg) {
  var requestHeader = msg.getRequestHeader();
  var responseHeader = msg.getResponseHeader();
  var sent = headersOf(requestHeader);
  var received = headersOf(responseHeader);
  var request = { method: String(requestHeader.getMethod()), url: String(requestHeader.getURI().toString()), httpVersion: "HTTP/1.1", headers: sent, queryString: [], cookies: [] };
  var sentText = textOf(msg.getRequestBody());
  if (sentText !== null) request.postData = { mimeType: valueOf(sent, "content-type"), text: sentText };
  var content = { mimeType: valueOf(received, "content-type"), size: msg.getResponseBody().length() };
  var receivedText = textOf(msg.getResponseBody());
  if (receivedText !== null) content.text = receivedText;
  return {
    // 0 means ZAP does not know when it was sent; ScopeLace then shows no capture time.
    startedDateTime: String(Instant.ofEpochMilli(msg.getTimeSentMillis()).toString()),
    time: Math.max(0, msg.getTimeElapsedMillis()),
    request: request,
    response: { status: responseHeader.getStatusCode(), statusText: "", headers: received, cookies: [], content: content }
  };
}

// ZAP calls this for the chosen message.
// eslint-disable-next-line @typescript-eslint/no-unused-vars
function invokeWith(msg) {
  var key = KEY || String(System.getenv("SCOPELACE_INGEST_KEY") || "");
  var address = ADDRESS.replace(/\/+$/, "");
  if (!/^http:\/\/(127\.0\.0\.1|localhost|\[::1\])(:\d{1,5})?$/.test(address)) {
    print("ScopeLace: the address must be on this computer, such as http://127.0.0.1:8765");
    return;
  }
  if (!/^sli_/.test(key)) {
    print("ScopeLace: set KEY at the top of this script (a key starting with sli_).");
    return;
  }
  if (msg.getResponseHeader().getStatusCode() === 0) {
    print("ScopeLace: this request has no response yet.");
    return;
  }
  var har = { log: { version: "1.2", creator: { name: "SendToScopeLace (ZAP)", version: "1" }, entries: [entryOf(msg)] } };
  try {
    var client = HttpClient.newBuilder().proxy(HttpClient.Builder.NO_PROXY).connectTimeout(Duration.ofSeconds(5)).build();
    var request = HttpRequest.newBuilder(URI.create(address + "/api/ingest/har"))
      .timeout(Duration.ofSeconds(20))
      .header("Authorization", "Bearer " + key)
      .header("Content-Type", "application/x-har+json")
      .header("X-ScopeLace-Client", "1")
      .header("X-ScopeLace-Source", "zap-send")
      .POST(BodyPublishers.ofString(JSON.stringify(har)))
      .build();
    var response = client.send(request, BodyHandlers.ofString());
    var answer = JSON.parse(String(response.body()));
    if (response.statusCode() !== 200) {
      print("ScopeLace refused: " + (answer.message || response.statusCode()));
      return;
    }
    print("ScopeLace: " + answer.kept + " saved, " + answer.duplicates + " already there, " + answer.refused + " refused as out of scope.");
    (answer.analyze || []).forEach(function (path) { print("Analysis: " + address + path); });
  } catch (e) {
    print("ScopeLace not reachable at " + address + " (" + e + ")");
  }
}
