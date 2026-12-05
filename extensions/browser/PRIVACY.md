# ScopeLace Recorder: privacy

**Short version:** the extension sends traffic you choose to record to ScopeLace
on your own computer. The developers of ScopeLace receive nothing.

## What it handles

Only while you press **Start recording**, only in the tab whose developer tools
are open, and only for the hosts you list: addresses, request and response
headers (including cookies and authorization headers) and text bodies up to
512 KB.

## Where it goes

To `http://127.0.0.1` or `http://localhost` on your computer, where your own
ScopeLace receives it. Those are the only hosts the extension has permission to
contact. There is no remote server, account, telemetry, advertising or sale of
data.

ScopeLace applies your program's scope and masks secrets when the data arrives.
Masking is based on patterns and can miss unusual formats.

## What the extension keeps

Its settings in the browser's extension storage: the ScopeLace address, the key
you pasted, your host lists and filter choices. Captured traffic waits in memory
until it is sent and is gone when the panel closes.

## Removing it

Remove the extension to delete its settings. Revoke the key in ScopeLace to stop
it at once. Stored traffic is yours to delete in ScopeLace.

Contact: contact@scopelace.com
