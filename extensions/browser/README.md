# ScopeLace Recorder (browser extension)

A **ScopeLace** tab in the browser's developer tools. While it records, the
requests the current tab makes to the hosts you list are sent to ScopeLace on
this computer, in batches, as HAR. ScopeLace then scope-checks, redacts and
imports them like any file.

- It talks only to `http://127.0.0.1` / `http://localhost` (its only host
  permissions) and only to ScopeLace's ingest, scope and health endpoints.
- It sends nothing to the sites you browse and changes no requests.
- It records only hosts you list, minus the ones you exclude, and never
  ScopeLace's own traffic. ScopeLace refuses anything outside the program's
  scope anyway.
- It can skip noise before sending: images, fonts, stylesheets and media;
  analytics and monitoring beacons; CORS preflights. JavaScript and HTML are
  always kept.
- Response bodies are included when they are text and under 512 KB.

## Install

Needs Firefox 140 or later, or a current Chrome, Edge or Brave.
What the extension handles is described in [PRIVACY.md](PRIVACY.md).

Firefox (use your `research` profile):

1. `about:debugging#/runtime/this-firefox` → **Load Temporary Add-on** →
   choose `extensions/browser/manifest.json`. (Temporary add-ons are removed
   when Firefox restarts; load it again, or package it with `web-ext` for a
   permanent install.)

Chrome, Edge, Brave:

1. `chrome://extensions` → turn on **Developer mode** → **Load unpacked** →
   choose the `extensions/browser` folder.

## Use

1. ScopeLace → Import → **Browser extension** → **Create key** (asks for your
   password) and copy the key.
2. On the site you test, open developer tools (F12) → **ScopeLace** tab.
3. ScopeLace address `http://127.0.0.1:8765`, paste the key, then
   **Load program scope**: the hosts to send, the hosts never to send and the
   noise filters are filled in from the program (Scope & Targets → Capture
   filters). You can also type them yourself
   (`shop.example.com, *.api.example.com, 127.0.0.1:4200`; never send
   `example.com/payments/`). If the program requires a header such as
   `X-Bug-Bounty`, the panel reminds you to set it in your proxy or browser.
4. **Test connection**, then **Start recording**, and browse. The counters show
   what was seen, matched, skipped as noise, sent, kept and refused.

The panel must stay open: browsers only show network traffic to developer
tools while they are open. Revoke the key in ScopeLace to stop it at once.

`node --test extensions/browser/test/` checks the host matching, the noise
filter and the manifest. A core test checks the noise filter agrees with
ScopeLace's own.
