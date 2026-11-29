# Windows check (before 1.0)

CI builds, tests and starts ScopeLace on Windows on every push, but a person
has to try it once on a real Windows 10 or 11 machine. About 30 minutes. Note
anything that fails, looks wrong or reads oddly in the last column.

Use a normal (non-admin) account and PowerShell.

## A. Installer (release bundle)

Before the repository is public, copy `scopelace-<version>-windows-x64.zip`,
its `.sha256` and `scripts\install.ps1` from a CI run (Actions → the `bundle`
job → artifacts) into one folder.

| # | Do | Expect | Result |
| --- | --- | --- | --- |
| A1 | `powershell -ExecutionPolicy Bypass -File install.ps1 -From scopelace-<version>-windows-x64.zip` | "Checksum OK", "Installed …", a note to open a new window | |
| A2 | Change one character in the `.sha256` file and run A1 again | "Checksum mismatch … Not installing." and nothing changed | |
| A3 | Restore the `.sha256`. New PowerShell window: `scopelace` | Migrations, then the server starts; no admin prompt | |
| A4 | If Windows Defender Firewall asks about Node.js | Choose **Cancel**: it only listens on 127.0.0.1 | |
| A5 | Open http://127.0.0.1:8765 in Edge and Chrome | Account setup page | |
| A6 | Ctrl+C in the window, then `scopelace` again | Starts again; same account | |
| A7 | From another computer on the network, open `http://<this-pc-ip>:8765` | Does **not** connect | |

## B. First use

| # | Do | Expect | Result |
| --- | --- | --- | --- |
| B1 | Create the account; take the tour | Tour finishes; no layout breaks at 100%, 125% and 150% display scaling | |
| B2 | + New program or lab → Load TeamBoard | Program with traffic, users named, Overview shows vitals | |
| B3 | Traffic → At a glance; hover and click the charts | Tooltips readable; clicking filters the table | |
| B4 | Import `examples\tool-results\shoplab-burp-issues.xml` (drag and drop) | Ideas to verify appear; refused count explained | |
| B5 | Drop a HAR into `%USERPROFILE%\ScopeLaceInbox` | Picked up within a minute | |
| B6 | Settings → Program data → encrypted backup, then restore into a new program | Same counts; file is `.slbackup` | |
| B7 | Light and dark theme (Settings, and Windows' own setting) | Both readable | |

## C. Optional parts

| # | Do | Expect | Result |
| --- | --- | --- | --- |
| C1 | `winget install --id Ollama.Ollama -e ; ollama pull qwen3:8b` | Settings → Connections shows Ollama | |
| C2 | Caido running → Settings → Connections | Caido found; "Open in Replay" opens a new tab there | |
| C3 | Burp: load `scopelace-burp.jar` (release page) | Extension sends to ScopeLace on 127.0.0.1 | |

## D. Update and uninstall

| # | Do | Expect | Result |
| --- | --- | --- | --- |
| D1 | Run the installer again (same or newer bundle) | Account and programs still there | |
| D2 | `Remove-Item -Recurse $HOME\.scopelace`; remove `.scopelace\bin` from the user PATH | Nothing else left behind besides `ScopeLaceInbox` | |

## E. From source (developers)

| # | Do | Expect | Result |
| --- | --- | --- | --- |
| E1 | Follow docs/install.md → Windows, then `scripts\setup.ps1` | Every step green, preflight passes | |
| E2 | `pnpm check` | All pass | |
| E3 | `pnpm start --lab` | ScopeLace and the five labs start; Ctrl+C stops all of them | |

Send the filled table (or screenshots of anything odd) back, and the fixes go
in before 1.0.
