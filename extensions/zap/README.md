# Send to ScopeLace from ZAP

`SendToScopeLace.js` copies one request and its response from ZAP's history to
ScopeLace on the same computer. It sends nothing to the target.

1. ZAP → **Scripts** tab → **Load script** → choose the file, type
   **Targeted**, engine **Graal.js**.
2. In ScopeLace: open the program → **Import** → *Browser extension keys* →
   **Create key**. Put it in `KEY` at the top of the script (or start ZAP with
   the `SCOPELACE_INGEST_KEY` environment variable). Change `ADDRESS` if your
   ScopeLace uses another port.
3. Right-click a message → **Invoke with script** → *SendToScopeLace.js*.
   The script console shows the result and a link to the Analysis screen.

To copy everything ZAP sees instead, use the ZAP connection inside ScopeLace.
Remove your key from the script before sharing the file.
