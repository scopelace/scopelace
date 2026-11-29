# How ScopeLace works, end to end

The loop: **set up the program → capture as two or more test users → map →
pick what to test → test it in your proxy → confirm → report with the proof.**
ScopeLace organises, suggests and keeps the evidence. You (and your proxy)
send the requests, and the responses decide.

```
 your browser ──► Caido (proxy) ──► target app        tools (on this machine or in a VM)
      │               │  read-only sync                    │ write their results
      │ extension     ▼                                     ▼
      └──────────► ScopeLace ◄──────────────── drop folder ~/ScopeLaceInbox/<program>/
                       │ scope check → noise filter → redaction → endpoints
                       ▼
     maps · Access Matrix · Next to test · watch rules · AI ideas · findings · report
```

## 1. Set up the program

**+ New program or lab → Set up a program** asks for four things:

1. **Authorization**: where your permission comes from (your own app, or the
   program's policy page), who confirmed it, until when, and whether it covers
   active testing.
2. **Targets**: one per line, e.g. `127.0.0.1:3000`, `app.example.com`,
   `*.api.example.com`, `https://shop.example.com/api/`, and anything never to
   touch. Exclusions always win.
3. **Rules**: headers the program requires on every request (for example
   `X-Bug-Bounty: yourhandle`), a rate limit, and which noise to skip (images,
   fonts, CSS and analytics beacons by default; JavaScript and HTML are always
   kept).
4. **Review**: the scope file that will be saved.

Everything outside the targets is refused before it is stored: counted, never
kept. You can change the scope later on **Scope & Targets** (it asks for your
password).

**Not sure of the targets yet?** Tick *start in Discovery* on the Targets
step. Turn on your proxy's sync (Caido live sync, the Burp extension or ZAP)
and browse the target: nothing is stored, but **Scope & Targets → Discovery**
lists every host the proxy sees, live, grouped by domain, with analytics and
CDNs set apart. **Add** the hosts (or `*.domain`) the program covers and
**Ignore** the rest. With Caido, **Pull earlier traffic from Caido** reads its
history again, so what you browsed before adding a host is kept too. A HAR
file works as well: **Only list the hosts for Discovery** on Import.

## 2. Capture

Pick one, or combine them. All of them go through the same checks: scope,
capture filters, redaction, deduplication.

| Source | Best for | How |
| --- | --- | --- |
| **Browser extension** | Local apps, labs, quick starts; no certificates | DevTools → ScopeLace tab → paste the key → **Load program scope** → Start recording |
| **Caido** | Real programs; sees your tools' traffic and your replays too | Settings → Caido: token and project; sync watches for new requests |
| **Drop folder** | Tool results (31 formats) and HAR/Burp exports | Save into `~/ScopeLaceInbox/<program>/`; imported within seconds |
| **Import page** | One-off files, OpenAPI/Postman documents | Drag and drop; preview before import |

**Capture as two or more accounts you created.** Many real issues only show
when you compare what user A and user B get back. On the **Access Matrix**,
name each account by its credential fingerprint (`[REDACTED:jwt:ab12cd34]`);
from then on every request knows who sent it.

**Required headers.** If the program asks for one, set it where the traffic
is sent: in Caido (*Match & Replace* → add a request header) or a browser
header extension. **Scope → Testing rules** shows how many captured requests
lack it.

## 3. What ScopeLace makes of it

- **Endpoints**: requests grouped by method and path template
  (`/api/orders/{id}`), with parameters, statuses and who called them.
- **Maps**: the API Map by resource as cards or as a folding list
  (documented-but-never-seen endpoints listed dimmed: untested surface), and
  Relationships (which endpoints share IDs and credentials, as cards around
  one endpoint). A focused endpoint stays focused when you switch.
- **Access Matrix**: endpoint × test user with what each got back, and hints
  such as "only one user called this" or "allowed for one role, denied for
  another".
- **Passive modules** (Operations): security headers, cookie flags, CORS,
  credentials in URLs, secrets in client code, endpoints in JavaScript,
  program header rules.
- **Watch rules**: checks that run on every import; describe one in plain
  words and the local model drafts it.
- **Leads**: hosts, services, parameters, code and secrets (as fingerprints)
  from tool results.

## 4. Where the AI helps (and where it does not)

- **Local model (Ollama)**: triages endpoints and writes *ideas*: what might
  be wrong, why, and how you would check it. It drafts watch rules. It never
  sends anything and never decides.
- **Claude Code** (optional, your own sign-in): a deeper look at one
  endpoint, after your password, with redacted context you can read first.
- AI ideas stay **unverified** (drawn dashed and violet) until you confirm or
  refute them by hand. Small local models are noisy: treat them as a checklist
  of things to try, not results.

## 5. Pick what to test

**Next to test** is one list: endpoints worth testing next (with reasons), new
watch-rule matches, open leads and AI ideas nobody has checked. Click a row to
go to the **endpoint page**, where testing one endpoint happens:

- **Next steps**: worked out from what is known (one test user only, never
  tested, no ideas yet, new matches).
- **Requests**: read each captured request and response; **Copy for Caido
  Replay** or **Copy as curl**; tick two to compare them side by side.
- **Who can call it**: what each test user got back.
- **Ideas & findings**: ask the local model; see what is unverified or
  confirmed.
- **Ask the local model about this request** (Requests tab, under the
  response): what the request does, which parts decide access or value, and
  what to check, with what a secure app should answer. Follow-up questions
  work; **Add as idea** puts a check on the Findings board.

## 6. Test in your proxy

ScopeLace does not send requests. Change and resend them in **Caido Replay**
(or Burp Repeater, or curl):

1. Copy the request from the endpoint page, or use **Open in Caido Replay**
   / **Open in Burp Repeater** in the request editor to get it there as a
   new tab (in scope only; ScopeLace does not send it). Values masked as
   `[REDACTED:…]` fill in on the way: from Caido's own copy when the request
   was captured through Caido, otherwise from your **test accounts**. Add
   one per test user once (paste a request copied while signed in as them;
   only the session headers are kept), then pick **alice** or **bob** above
   the editor to open the same request as that user. **Copy** gives you the
   filled request for ZAP.
2. Change what you want to check and send it from your proxy.
3. With Caido sync on, the request and its response come back into
   ScopeLace like any other traffic: scope-checked, redacted, on the same
   endpoint, attributed to the test user whose credential it carried. (The
   sync reads Caido's request history. Check once that requests you send from
   Replay show up there in your Caido version: test guide part 35.) Without
   Caido, export the exchange as HAR and drop it in the program's folder.
4. On the endpoint's **Requests** tab, **Sent again** groups it under the
   original and says what differs; **compare** opens both side by side.

## 7. Confirm and report

1. On the finding, **confirm** it with a note on how you reproduced it.
2. On the endpoint's **Requests** tab, **Add to finding** the requests that
   show it: a **baseline** (what should happen, e.g. the owner reading their
   own object) and the **proof** (what does happen).
3. **Report** shows each confirmed finding with its class, CVSS, steps, both
   requests and responses, what differs between them, and a curl command to
   reproduce the proof. Everything stays redacted. Export as Markdown or print
   to PDF.

### After you report

On the confirmed finding, **Track where it was reported**: a bug bounty
platform, Jira, GitHub, GitLab, Linear or the client, with the ticket. Move
its state as they answer (and enter the payout, for bounties); **Findings →
Tracking** keeps the totals, and the programs page shows every program's
progress and what is still open. Before reporting, check the card's
duplicate hint: an earlier finding of yours that looks like the same bug.

## 8. Where tools run

Tools do **not** have to run on another machine. Three supported layouts:

| Layout | Tools run | Results reach ScopeLace | When |
| --- | --- | --- | --- |
| Offline-only ([offline-setup](offline-setup.md)) | On the same computer | Saved straight into `~/ScopeLaceInbox/<program>/` | Your own apps and the labs |
| Hybrid ([hybrid-setup](hybrid-setup.md)) | In a VM (UTM, Hyper-V, KVM) whose only way out is Caido | The VM sees the drop folder as a shared folder (`/mnt/inbox/<program>/`) | Real programs: tools and their dependencies stay isolated from your own machine, and every request they send is visible in Caido |
| Same machine with Caido | On the same computer, proxied through Caido | Drop folder, plus Caido sync | A middle ground |

Either way the result files land in the program's drop folder and are
imported automatically. [toolkit.md](toolkit.md) lists the output option for
each tool.
