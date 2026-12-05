# ScopeLace sync for Burp Suite

Copies what Burp's **Proxy** and **Repeater** see to ScopeLace on the same
machine, every 3 seconds. Repeater traffic is labelled so it shows up in
ScopeLace's **Back from Proxy** next to the original request, with what you
changed.

WebSocket frames seen by the Proxy come too, one batch per socket (when it
closes, after 10 s of quiet, or every 200 frames); ScopeLace shows them under
the upgrade request in Traffic Explorer (**WebSockets only**).

It never changes, drops or sends a request, and it refuses a ScopeLace
address that is not on this machine. ScopeLace applies the
program's scope and redaction on arrival, as for a dropped file.

Works with Burp Suite Community and Professional (Montoya API, 2023.12 or newer).

## Install

1. Get `scopelace-burp.jar` from the release, or build it: `./build.sh` (needs a JDK 17+).
2. Burp → **Extensions → Installed → Add** → type *Java* → pick the jar.
3. In ScopeLace: open the program → **Import** → *Browser extension keys* →
   **Create key** (asks for your password) and copy the `sli_…` key.
4. Burp → **ScopeLace** tab: paste the key, tick **Send traffic to
   ScopeLace**, **Save**. The status line says what was sent.

Leave **Only Burp's target scope** ticked so out-of-scope traffic never
leaves Burp (ScopeLace refuses it anyway).

## Send to ScopeLace

Right-click one or more requests (history, Repeater, a message editor) →
**Extensions → ScopeLace sync → Send to ScopeLace**. Those requests and their
responses are copied, even while **Send traffic to ScopeLace** is off. The
ScopeLace tab shows a link to the request's Analysis screen. **Only Burp's
target scope** applies here too.

## Open in Burp Repeater

In the request editor (endpoint page or Traffic), **Open in Burp Repeater**
queues the request for this extension, which opens it as a new Repeater tab
named after the request. Nothing is sent: you look at it and press **Send** in
Burp.

- Only for in-scope targets, and never while the program's kill switch is
  on. The tab points at the target URL you chose, and its `Host` header must
  match it.
- The queue is in ScopeLace's memory only: at most 50 requests per program,
  each kept for 10 minutes. If the extension is not running, they expire and
  nothing else happens; a restart of ScopeLace empties the queue.
- The extension picks requests up every 3 seconds while **Send traffic to
  ScopeLace** and **Accept "Open in Burp Repeater" from ScopeLace** are on.
- Every request queued is recorded in the Audit Log (host and tab name).

Caido works the same way without an extension: **Open in Caido Replay**
creates a Replay session through Caido's API.
