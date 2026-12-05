import { ReportProblem } from '../components/report-problem';
import { SetupCheck } from '../components/setup-check';
import { Search } from 'lucide-react';
import { type ReactNode, useEffect, useMemo, useState } from 'react';
import { Link, useLocation, useParams } from 'react-router';
import { Button, cn, PageHeader } from '../components/ui';
import { TOOL_FORMATS } from '../lib/tools';
import { TOUR_EVENT } from '../components/tour';

interface Topic {
  id: string;
  group: string;
  title: string;
  /** Page this topic describes, relative to the program. */
  page?: string;
  /** Plain text used for search. */
  text: string;
  body: ReactNode;
}

const P = ({ children }: { children: ReactNode }) => <p className="text-sm leading-relaxed text-dim">{children}</p>;
const Steps = ({ items }: { items: ReactNode[] }) => (
  <ol className="ml-5 list-decimal space-y-1 text-sm text-dim">{items.map((i, n) => <li key={n}>{i}</li>)}</ol>
);
const Code = ({ children }: { children: ReactNode }) => <code className="rounded bg-raised px-1 font-mono text-[12px] text-ink">{children}</code>;

const TOPICS: Topic[] = [
  {
    id: 'workflow', group: 'Start here', title: 'How a research session works',
    text: 'workflow session order steps phases start',
    body: (
      <Steps items={[
        <><b>1 Capture.</b> Create a program with its scope (Scope & Targets). Keep your proxy: sync from Caido, ZAP or Burp, use the browser extension, or drop files.</>,
        <><b>2 Understand.</b> Read the Attack surface and Tokens & IDs, and name your test users on Access Matrix. <b>Send to Analysis</b> puts everything stored about one operation on one screen.</>,
        <><b>3 Test.</b> Open a <b>test card</b>: write the question and the status you expect, take a recorded request to your proxy, send it there, bring it back, compare and decide. Test queue says what to look at next.</>,
        <><b>4 Report.</b> Confirmed findings carry their requests. Check Coverage, export the report, then back up the program.</>,
      ]} />
    ),
  },
  {
    id: 'cards', group: 'Start here', title: 'Test cards and Send to Analysis', page: 'cards',
    text: 'test card flow question expected status proxy came back verdict analysis send operation not covered gaps',
    body: (
      <>
        <P>A <b>test card</b> is one question about one operation: write it with the status you expect, take a recorded request to your proxy, change and send it there, then sync or import. The card lists what came in on that operation since, compares it with your expectation and shows both answers. You decide: <b>Confirm finding</b>, <b>As expected</b> or <b>Need more evidence</b>. Nothing is sent from ScopeLace, and it does not propose what to change.</P>
        <P><b>Workflows</b> are three ready jobs over what is stored: an access check across roles, what answers differently since you tested, and fixes waiting for a retest. A card whose operation answered in a new way after your verdict says <b>Changed since you tested it</b>. With more than one host in a program, each operation names its app, and Test cards can show one app at a time.</P>
        <P><b>Send to Analysis</b> (on a request, the evidence panel or an endpoint page) shows the stored requests, who reached the operation, what the records do not cover yet, and its cards.</P>
      </>
    ),
  },
  {
    id: 'sidebar', group: 'Start here', title: 'Where things are',
    text: 'sidebar navigation where find page tabs capture understand attack surface app map relationships contract changes test rules tools findings report settings moved renamed',
    body: (
      <>
        <P>The bar at the top is the order of the work: <b>Capture</b>, <b>Understand</b>, <b>Test</b>, <b>Report</b>, each with where it stands. The sidebar is grouped the same way; inside one stage the others are folded, and a click opens them. Cmd-K finds any page by name.</P>
        <ul className="ml-5 list-disc space-y-1 text-sm text-dim">
          <li><b>Capture</b>: Traffic, Endpoints, Import, Scope & Targets, Discovery.</li>
          <li><b>Attack surface</b> (<b>App map</b> for QA): Endpoints by resource (cards with Start here, or a folder list), Tokens & IDs (Data flow), Hosts & subdomains (Environments & hosts), Routes in JavaScript, Spec vs traffic, New since last import (Changed since last build). Older names: Understand, Map, Relationships, Hosts & Domains, JavaScript Files, Contract, Changes.</li>
          <li><b>Test queue</b>: Next to test (one list of endpoints, checks, watch matches, leads and AI ideas), Endpoint queue, Checks.</li>
          <li><b>Access & roles</b>: Access Matrix, Roles side by side, Coverage by role, Compare Requests.</li>
          <li><b>Test cards</b> with Test cases and Test runs; <b>Results</b>: Back from Proxy, Run results.</li>
          <li><b>Rules & tools</b>: Watch rules, Operations, AI models, Decoder, Callbacks (OAST).</li>
          <li><b>Findings</b>: each finding from lead to verified fix, with Leads, the Retest queue and the Goal map as tabs.</li>
          <li><b>Report</b> with Coverage, Notes and Tracking; <b>Settings</b> (This program, Connections, Appearance, Account and about) with Notifications and the Audit Log. <b>Tool readers</b> is a tab of Capture, next to Import.</li>
        </ul>
        <P>A program set up for QA keeps a shorter sidebar that follows a QA day, with the rest under More tools. Missions and the Scorecard appear only in a demo lab.</P>
      </>
    ),
  },
  {
    id: 'qa-day', group: 'Start here', title: 'Your first QA day (ten minutes)', page: 'overview',
    text: 'qa day guide tour onboarding first day teamboard test case defect retest run report tutorial',
    body: <P>On the welcome page (+ New program or lab), <b>Start the QA day</b> on the TeamBoard lab opens it in QA mode with a guide on Overview: bring traffic in, write a test case, record its result, log the defect from the failed case, retest it after the fix, save the run for the build and hand over the report. Each step ticks itself when it is done, wherever you do it. Any program set to QA shows the same guide; a security program offers to switch to it.</P>,
  },
  {
    id: 'safety', group: 'Start here', title: 'Safety rules built in',
    text: 'safety rules scope redaction offline loopback never sends',
    body: (
      <ul className="ml-5 list-disc space-y-1 text-sm text-dim">
        <li>ScopeLace never sends requests to targets. It reads what you captured.</li>
        <li>Out-of-scope traffic and leads are counted, never stored.</li>
        <li>Secrets (tokens, cookies, keys, emails, card numbers) are replaced with fingerprints before anything is saved.</li>
        <li>It listens on 127.0.0.1 only. Nothing leaves this computer unless you turn on ntfy push or send an endpoint to Claude Code, both after your password.</li>
        <li>AI and tool output is a hypothesis until a person verifies it.</li>
      </ul>
    ),
  },
  {
    id: 'scope', group: 'Program', title: 'Scope & Targets', page: 'scope',
    text: 'scope include exclude rules hosts paths ports authorization expiry end date',
    body: (
      <>
        <P>The scope file lists include and exclude rules (host, optional paths, ports and schemes). Exclusions always win. Wildcards like <Code>*.example.com</Code> cover subdomains, not the bare domain. The authorization block says who allowed the testing and until when; after the end date, nothing more is imported.</P>
        <P>Changing scope asks for your password. Hosts found by tools are never added to scope automatically.</P>
      </>
    ),
  },
  {
    id: 'testing-rules', group: 'Program', title: 'Testing rules', page: 'scope',
    text: 'testing rules required header x-bug-bounty user-agent rate limit policy',
    body: (
      <>
        <P>Many programs ask researchers to label their traffic, for example <Code>X-Bug-Bounty: yourhandle</Code>, use a particular User-Agent, or stay under a request rate. Copy those from the policy into <b>Scope → Testing rules</b>.</P>
        <P>ScopeLace then counts the captured requests that lack them, and the <b>Program header rules</b> module lists them per host. ScopeLace does not change your browser&apos;s traffic: set the header in your proxy (Caido: Match &amp; Replace, add a request header) or a header extension.</P>
      </>
    ),
  },
  {
    id: 'capture-filters', group: 'Program', title: 'Capture filters', page: 'scope',
    text: 'capture filters noise static images fonts css telemetry analytics preflight options skip',
    body: <P>Out-of-scope traffic is always refused. Capture filters also skip in-scope noise: images, fonts, stylesheets and media; analytics and monitoring beacons; CORS preflights. JavaScript and HTML are always kept. Skipped requests are counted on each import and never stored. The filters apply to files, Caido, the drop folder and the browser extension.</P>,
  },
  {
    id: 'kill-switch', group: 'Program', title: 'Kill switch',
    text: 'kill switch stop pause everything',
    body: <P>“Stop everything” freezes the program: no imports, no drop-folder reads, no AI or Claude jobs. Turning it on never asks for a password; turning it off does. It stops ScopeLace, not your tools: to stop sending traffic, pause the VM or Caido.</P>,
  },
  {
    id: 'import', group: 'Getting data in', title: 'Import', page: 'import',
    text: 'import upload file preview dry run har burp',
    body: <P>Choose a file: ScopeLace recognises the format, shows a preview (what would be kept, refused and already stored), and imports only after you confirm. The same file twice adds nothing.</P>,
  },
  {
    id: 'drop-folder', group: 'Getting data in', title: 'Drop folder', page: 'import',
    text: 'drop folder inbox watch vm shared automatic',
    body: <P>Every program has its own folder, <Code>~/ScopeLaceInbox/&lt;program&gt;/</Code>, created and watched automatically: save a tool's result file there (share only this folder with the VM) and it is imported within seconds, with no click and no browser open, as long as ScopeLace is running. Files saved while it is stopped are imported when it starts. You can switch watching off per program (Import → Drop folder); files then wait. New files are imported once and moved to <Code>done/</Code> or <Code>failed/</Code> with a reason. Links are refused and nothing is read while the kill switch is on.</P>,
  },
  {
    id: 'extension', group: 'Getting data in', title: 'Browser extension (ScopeLace Recorder)', page: 'import',
    text: 'browser extension recorder devtools chrome firefox capture key ingest',
    body: (
      <>
        <P>A <b>ScopeLace</b> tab in your browser's developer tools that sends the requests you make to hosts you list straight into a program: no HAR export, no proxy needed. It only talks to ScopeLace on this computer, never to the sites you visit; ScopeLace scope-checks and redacts everything as for any import.</P>
        <Steps items={[
          <>Install: Firefox <Code>about:debugging</Code> → Load Temporary Add-on → <Code>extensions/browser/manifest.json</Code>; Chrome <Code>chrome://extensions</Code> → Developer mode → Load unpacked → <Code>extensions/browser</Code>.</>,
          <>Import → <b>Browser extension</b> → Create key (password), copy it.</>,
          <>On the site: F12 → ScopeLace tab → address, key, hosts to send → Start recording. Keep developer tools open while you browse.</>,
        ]} />
      </>
    ),
  },
  {
    id: 'caido', group: 'Getting data in', title: 'Caido sync', page: 'import',
    text: 'caido sync proxy token live',
    body: <P>With a Caido token (Import page), ScopeLace reads new requests from your local Caido every few seconds, read-only, and runs them through scope and redaction like any import.</P>,
  },
  {
    id: 'readers', group: 'Getting data in', title: 'Tools ScopeLace reads',
    text: `readers formats tools output ${TOOL_FORMATS.map((t) => t.tool).join(' ')}`,
    body: (
      <>
        <P>You run these tools (ideally in the VM); ScopeLace reads their result files. Use the output option shown.</P>
        <div className="overflow-x-auto">
          <table className="mt-2 w-full text-sm">
            <thead><tr className="text-left text-xs text-faint"><th className="py-1 pr-3">Tool</th><th className="py-1 pr-3">Kind</th><th className="py-1 pr-3">Save as</th><th className="py-1">Becomes</th></tr></thead>
            <tbody>
              {TOOL_FORMATS.map((t) => (
                <tr key={t.tool} className="border-t border-line">
                  <td className="py-1.5 pr-3 text-ink">{t.tool}</td>
                  <td className="py-1.5 pr-3 text-xs text-dim">{t.category}</td>
                  <td className="py-1.5 pr-3 font-mono text-xs text-dim">{t.output}</td>
                  <td className="py-1.5 text-xs text-dim">{t.gives}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        <P>“Traffic” becomes endpoints and exchanges; “findings” become unverified hypotheses; “leads” go to the Leads page; “declared surface” shows on Map → Tree until you see it in traffic.</P>
      </>
    ),
  },
  {
    id: 'overview', group: 'Understanding the target', title: 'Overview', page: 'overview',
    text: 'overview dashboard stats vitals first steps model ideas team lead',
    body: <P>Where the work stands at a glance. <b>First steps</b> for your role tick themselves off from your data. Below: what needs you now, the test queue, the newest ideas <b>from your local model</b>, <b>Vitals</b> (requests, errors, sign-in failures, response time, new endpoints, ideas, confirmed findings, endpoints tested, refused: each against the previous period, with plain notes when something moves), the work from idea to fixed, and the team&apos;s activity. On wide screens the status sits in a column on the right.</P>,
  },
  {
    id: 'traffic', group: 'Understanding the target', title: 'Traffic and Endpoints', page: 'traffic',
    text: 'traffic explorer endpoints case file exchanges requests',
    body: <P>Traffic lists every stored request (redacted). Above it, <b>What this traffic shows</b> says in plain sentences where the requests go, what started failing, what is slow or new and where test users got different answers, each with a link; then requests over time (live ranges, or all captured) and how the app answered. Endpoints groups requests by method and path template (<Code>/orders/{'{id}'}</Code>); an endpoint’s page shows its requests, answers over time, parameters, links, ideas and the AI actions.</P>,
  },
  {
    id: 'api-map', group: 'Understanding the target', title: 'Endpoints by resource', page: 'map',
    text: 'api map endpoints by resource cards flow diagram start here links credentials ids',
    body: (
      <>
        <P><b>Start here</b> on top lists the five endpoints not tested yet that the queue score ranks highest, with tags that say why (hover or tap one). Below, one card per resource of the host (the first meaningful path segment), each listing its endpoints with method, path, requests, links (<b>n↔</b>) and test state, plus a bar for how much of the resource is tested. Long cards show six rows and <b>Show more</b>. Click a row to see the endpoint and its links beside the cards.</P>
        <P><b>Show as → Flow</b> draws the same host left to right: the host, its resources (with a tested bar), then their endpoints, joined by lines. Endpoints not tested yet are bright with their queue score; tested or skipped ones are dashed and faded. Each resource shows its first six rows, the ones to look at first, and <b>+N more</b> opens the rest. Point at a resource or endpoint to light its branch; click an endpoint for its details beside the flow. Fixed columns: it never moves. <b>Size</b> draws it Small, Medium or Large (Medium keeps text at its usual size) or stretches it to the window with Fit width; your choice is remembered. <b>Open all</b> shows every endpoint of every resource, <b>Fold all</b> goes back to the first six, and <b>Full screen</b> gives the flow the whole window, with the details still beside it; Esc leaves.</P>
        <Steps items={[
          <><b>Find an endpoint</b>, the <b>Host</b> picker (when there are several) and <b>With links only</b> narrow the cards; the filter bar above applies too.</>,
          <>On each row: a square for the test state (solid = tested, dashed = not yet), a bug with the number of confirmed findings or <b>?n</b> ideas to verify, and a dot per test user that called it.</>,
          <>Cards come in order of their highest untested score, and rows put untested endpoints first, so the top left is where to look first. <b>Show as → Folder list</b> shows every host and path as a folding list instead.</>,
        ]} />
      </>
    ),
  },
  {
    id: 'surface', group: 'Understanding the target', title: 'Folder list', page: 'surface',
    text: 'list tree folders attack surface declared seen documented archive openapi tested',
    body: <P>Every host and path as a folding list, like a file explorer, each folder with how many of its endpoints are tested. What is documented or archived (OpenAPI, Postman, curl, URL lists) but never seen is listed dimmed: that is untested surface. <b>Out of scope</b> adds the hosts that were refused and never stored. Point at a folder for <b>✓</b> (mark everything in it tested) and <b>⏭</b> (skip what is not tested yet; tested stays tested); <b>Skip static files</b> skips untested images, scripts and styles in one go. The last change can be undone.</P>,
  },
  {
    id: 'relations', group: 'Understanding the target', title: 'Tokens & IDs', page: 'relations',
    text: 'relationships flows token flow lanes login issued sent shares id credential path investigate graph test user object id idor',
    body: (
      <>
        <P><b>How tokens flow</b> comes first: one lane per kind of token and the endpoints that hand it out (Issued by → Token → Sent to), in fixed columns. A login seen ten times is one lane with ten tokens; the test users named on the Access Matrix show on the token, so you see whose tokens went where. A lane with no issuer is a token from outside the capture, such as a pasted session or an API key. Each lane shows how many of the endpoints it reaches are tested; <b>issues … ↓</b> jumps to the lane of a token an endpoint hands out in turn, such as a refresh. Click an endpoint to put it in the middle of the cards below.</P>
        <P><b>Investigate</b> draws one subject in fixed columns, without physics, so nothing moves. Pick a <b>test user</b>: a circle holding their tokens (with the endpoint that handed each out), the endpoints each token reached (dashed red when only refused), and the object IDs those endpoints answered for. An ID ringed in amber was also answered for another user, shown as their dots: click it to follow the ID. Type an <b>object ID</b> to see every user who asked for it and on which endpoints, solid when it answered and dashed when it did not. Point at anything to light its links; click an endpoint to put it in the middle below. At most six tokens, sixteen IDs and twelve endpoints are drawn, so it stays readable. Two users answered for one object is a lead to check by hand, not a finding.</P>
        <P>Below, <b>Around one endpoint</b>: one endpoint in the middle and everything linked to it as cards, grouped by kind of link: who gave it its token, who it gives a token to, who shares an object ID with it. It opens on the operation you selected elsewhere. Operations are listed by path on the left (<b>Most connected</b> orders them by number of links); pick one, or click a linked endpoint and <b>Focus here</b> to move one step. <b>Evidence</b> on the right lists that operation&apos;s stored requests with their status, source, capture time and import time, within the dates and source chosen on Traffic.</P>
        <Steps items={[
          <>Click a linked endpoint for what was observed and the requests behind it.</>,
          <><b>Path between two endpoints</b> lists the shortest chain as numbered steps, with the token or ID that joins each pair, e.g. how a token from login reaches an admin export.</>,
          <><b>Flows</b> list one credential&apos;s calls in time order.</>,
        ]} />
      </>
    ),
  },
  {
    id: 'review', group: 'Analysis', title: 'Next to test', page: 'review',
    text: 'to review queue inbox next leads matches ideas unverified',
    body: <P>One list of everything waiting for you: endpoints worth testing next, new watch-rule matches, open leads from tools, and AI ideas nobody has checked yet. Filter by kind at the top; mark matches and leads done or dismissed in place; click a row to act on it.</P>,
  },
  {
    id: 'endpoint-page', group: 'Analysis', title: 'Endpoint page', page: 'endpoints',
    text: 'endpoint case file requests copy caido replay curl compare who can call ideas findings',
    body: (
      <>
        <P>Each endpoint has one page with tabs: <b>Overview</b> (rules, links and notes; the test status and next steps sit above every tab), <b>Requests</b> (read the captured requests, copy one for Caido Replay or as curl, tick two to compare), <b>Who can call it</b> (what each test user got back), <b>Ideas &amp; findings</b> (ask the local model, see what is unverified or confirmed) and <b>Watch matches</b>.</P>
        <P>Masked values (<Code>[REDACTED:…]</Code>) fill in when you open or copy a request from the editor on the Requests tab: from Caido&apos;s own copy when it was captured through Caido, otherwise from your <b>test accounts</b>. Add each of your test users once (paste a request copied while signed in as them; only Cookie, Authorization and token headers are kept). The starred one fills what is masked; pick another above the editor to open the same request as that user. Accounts stay in a private file on this computer, never in backups, shares or team files, and ScopeLace shows only their shape. What you send from Caido comes back through the Caido sync like any other traffic.</P>
      </>
    ),
  },
  {
    id: 'test-next', group: 'Analysis', title: 'Endpoint queue', page: 'test-next',
    text: 'test next queue priority score untested tested skip what to test',
    body: <P>Every endpoint ranked by what usually leads to bugs: an object ID in the path (+3), a state-changing method (+2), IDs shared with other endpoints, a sensitive name, parameters, access-matrix hints, open hypotheses and leads. Each row says why. Press <b>Start</b>, test by hand, then <b>Tested</b> (or <b>Skip</b>); the status shows on the graphs (Tested colour mode) and on the case file. The score only orders the list; it is not a finding.</P>,
  },
  {
    id: 'changes', group: 'Analysis', title: 'New since last import', page: 'changes',
    text: 'changes what changed compare imports before after deploy release build new endpoints answer changed retest not seen removed a b',
    body: (
      <>
        <P>Compares the traffic before an import (<b>A</b>) with that import onwards (<b>B</b>): pick B's import, for example the one after a deploy. QA programs call this page <b>Changed since last build</b>. Only what changed is listed, as a fixed map of host → resource → endpoint, so nothing moves while you read.</P>
        <Steps items={[
          <><b>Newly observed</b>: endpoints first seen in B.</>,
          <><b>Answer changed</b>: for a test user, the last answer in B differs from the last one in A (status, new or missing fields, parameters). <b>Look now</b> marks access that opened up or new fields that may expose data.</>,
          <><b>Tested, changed since</b>: marked tested before, and the answer changed since; the earlier test may no longer hold. <b>Back to untested</b> puts it back in the queue.</>,
          <><b>Not seen since</b>: answered in A but not in B. Not observed is not removed: it may just not have been browsed.</>,
          <>Click an endpoint for the details per user and <b>A and B side by side</b>. The four boxes on top switch a kind on or off.</>,
        ]} />
      </>
    ),
  },
  {
    id: 'retest', group: 'Findings', title: 'Retest', page: 'findings',
    text: 'retest fixed still open regression verify fix ci command line',
    body: <P>After a fix, send each finding&apos;s proof request again from your proxy, as the same user. The Retest panel on Findings compares what came back with the captured proof: <b>Fixed</b> (now refused), <b>Still open</b> (still the other user&apos;s data), <b>Changed</b> (look at it), or <b>Not retested</b>. ScopeLace sends nothing itself. <code>pnpm cli retest --fail-on-open</code> runs the same check in CI.</P>,
  },
  {
    id: 'access', group: 'Analysis', title: 'Access Matrix and test users', page: 'access',
    text: 'access matrix authorization identities test users roles user a user b admin idor bola fingerprints',
    body: (
      <>
        <P>ScopeLace never sees credential values, but every masked credential has a fingerprint (the 8 characters in <Code>[REDACTED:jwt:1a2b3c4d]</Code>). Tell it once whose fingerprint is whose, and every request becomes "sent as User A".</P>
        <Steps items={[
          <>Log in as each test user in its own Firefox container and browse through Caido.</>,
          <>Access Matrix → <b>Add</b> "User A", "User B", "Admin".</>,
          <>In <b>Credentials seen</b>, pick the owner of each fingerprint (log in as one user at a time if you are unsure which is which; the newest fingerprint is that user).</>,
          <>Read the grid: green = 2xx only, red = refused only, amber = mixed, with the typical size of the 2xx answers; <b>not tried</b> means that user never called it (tick <b>Only rows a user has not tried</b> to list them). The <b>Check</b> column flags the same object (the same URL) answered to several users, with a link to compare the two, object routes reached by several users, routes only one user tried, routes that work without login, and routes denied to some users.</>,
          <>Click a cell to open its latest request, then use <b>Compare</b> to set it next to another user's.</>,
        ]} />
        <P>The Operations module "authorization matrix" gives a one-off snapshot per session; this page keeps named users and feeds the Roles colour mode and Endpoint queue.</P>
      </>
    ),
  },
  {
    id: 'rules', group: 'Analysis', title: 'Watch rules', page: 'rules',
    text: 'watch rules monitor alert match regex ollama ai draft starter automatic import notify',
    body: (
      <>
        <P>A watch rule is a check that runs over your stored, redacted traffic: on every import, when you press Run, or as a dry test. Matches appear on the page and as a notification (and on your phone, if push is on).</P>
        <Steps items={[
          <><b>Draft with local AI:</b> describe what to watch for ("responses with a stack trace", "requests that send a price"). Ollama on this computer writes the rule; it is checked, tested on your traffic and shown to you. Nothing is saved until you press Save.</>,
          <><b>From a finding:</b> Findings → a card → <b>Watch for this elsewhere</b> drafts a rule that finds the same weakness in future traffic.</>,
          <><b>Ready-made:</b> one click adds rules for stack traces, new admin endpoints, personal data without no-store, server versions, client-sent prices or roles, and 5xx errors.</>,
          <><b>By hand:</b> pick where to look (body, headers, status, path, response time, response size…), the test (contains, matches pattern, is missing, greater than…) and the value. Patterns that could hang are refused.</>,
          <><b>Packs for QA:</b> <i>QA checks</i> (404s, validation refusals, 5xx, deprecations, mixed content) and <i>QA quality</i> (answers over 2 seconds or 1 MB, undefined / NaN / [object Object] shown to users, an error inside a 200, an API path answering with a web page, 429, placeholder text, pages without a title or language).</>,
        ]} />
        <P>A rule is a description of what to match, never code: neither you nor the model can make it run anything or send a request.</P>
      </>
    ),
  },
  {
    id: 'compare', group: 'Analysis', title: 'Compare Requests', page: 'compare',
    text: 'compare diff side by side two requests users before after',
    body: <P>Two stored requests side by side with the differences marked (A red, B green), request and response separately. Fill it from a graph link (<b>Compare requests</b>), from Traffic (<b>Compare…</b> fills A), or pick endpoint and request on the page. "Hide dates, IDs and lengths" drops headers that always differ. Masked values compare by fingerprint, so the same token on both sides is visible.</P>,
  },
  {
    id: 'search', group: 'Start here', title: 'Search everything (⌘K)',
    text: 'search command palette cmd k ctrl k find jump',
    body: <P>Press <Code>⌘K</Code> (Mac) or <Code>Ctrl K</Code> anywhere, or use the box at the top of the sidebar. It finds pages, help topics, endpoints, requests, findings, leads and documented routes in the current program. Arrow keys and Enter to open.</P>,
  },
  {
    id: 'operations', group: 'Analysis', title: 'Operations (passive modules)', page: 'operations',
    text: 'operations modules headers cookies cors secrets authorization matrix passive',
    body: <P>Modules that analyse stored traffic only: security headers, cookie flags, CORS, credentials in URLs, secrets in client code, endpoints in JavaScript, the authorization matrix (two or more sessions) and the surface diff. Each comes with a short lesson.</P>,
  },
  {
    id: 'ai', group: 'Analysis', title: 'AI models', page: 'ai',
    text: 'ai ollama local model qwen triage deep second opinion lm studio llama.cpp vllm jan api key server',
    body: <P><b>Your model server</b>: pick Ollama, LM Studio, llama.cpp, vLLM, Jan or any OpenAI-compatible server on this computer, <b>Test connection</b> to list its models, choose one per job (quick look, careful look, second opinion) and add an API key if the server asks for one. Only addresses on this computer are accepted; saving asks for your password, and the key is never shown again. Prompts hold redacted traffic only; what the model returns are ideas to check, shaped by who is testing.</P>,
  },
  {
    id: 'claude', group: 'Analysis', title: 'Escalate to Claude', page: 'endpoints',
    text: 'claude code escalate send copy paste subscription max',
    body: <P>From an endpoint’s case file. You see the exact redacted text first, then either send it to the Claude Code CLI with your own sign-in (no tools, no files, no web) or copy it yourself. Both ask for your password and are audited.</P>,
  },
  {
    id: 'findings', group: 'Analysis', title: 'Findings', page: 'findings',
    text: 'findings hypotheses confirm refute verify severity',
    body: (
      <>
        <P>Every hypothesis from AI, Claude, tools, modules and graph links. Confirm (with a severity) or refute each one after checking it by hand. Only confirmed ones count as findings. The chips filter by class (access control, injection, XSS, auth, exposure, configuration…), worked out from the CWE or the title.</P>
        <P>Open <b>CVSS, CWE, attachments, where else…</b> on a card to:</P>
        <Steps items={[
          <>Score it with <b>CVSS v3.1</b>: pick the eight base metrics; the server computes the score. The report shows it.</>,
          <>Set the <b>CWE</b> (the usual ones for its class are suggested).</>,
          <>Attach <b>screenshots, PDFs or text</b> (10 MB each). Files are checked by their content, served only as images or downloads, and <b>not redacted</b>: crop tokens and personal data first.</>,
          <>See <b>where else</b> the bug may live: the same route on another host or method, the same shape on another resource (<Code>/orders/&#123;id&#125;</Code> → <Code>/invoices/&#123;id&#125;</Code>), and linked endpoints. One click adds a copy of the hypothesis there.</>,
        ]} />
      </>
    ),
  },
  {
    id: 'leads', group: 'Analysis', title: 'Leads', page: 'leads',
    text: 'leads hosts services tls code secrets parameters graphql review',
    body: <P>Results that are not HTTP exchanges: in-scope hosts, open services, TLS issues, hidden parameters, GraphQL operations, code findings (SARIF) and secrets (fingerprints only, never the value). Mark each one reviewing, done or dismissed, with a note. Importing the same result again bumps “seen” instead of adding a copy.</P>,
  },
  {
    id: 'coverage', group: 'Analysis', title: 'Coverage', page: 'coverage',
    text: 'coverage checklist methodology phases wstg progress missed',
    body: <P>The checklist follows who is testing (Settings): security research gets a full web assessment in ten phases; QA gets a test cycle (environment and accounts, features walked, documented operations called, functional checks, contracts and regressions, slow answers, every endpoint marked); both gets the assessment plus the QA phases. The security checklist covers ten phases (prepare, recon, map, configuration, identity, authorization, input, business logic, client side, review). Each item explains why and how, names the tools, and shows what ScopeLace already sees in your data. Signals are hints: only you mark an item done or not applicable. The current phase is the first one with open items.</P>,
  },
  {
    id: 'hosts', group: 'Understanding the target', title: 'Hosts & subdomains', page: 'hosts',
    text: 'hosts domains subdomains grouped nested tree recon services ports stack technologies tls scope tested',
    body: <P>Every host the program knows, from traffic and from recon tools, as one card per root domain with its hosts nested under their parent subdomain (api.eu.shop.test sits under eu.shop.test). A level that only groups names shows as *.eu.shop.test with its host count and folds open; on domains with many hosts the deeper groups start folded. Each host row shows how alive it is, its open ports (naabu, masscan, nmap), TLS issues (testssl.sh, sslyze) and how many of its endpoints are tested; click it for the stack, the scope button and its endpoints beside the cards. <b>Find a host</b> narrows the cards; <b>Table</b> lists the same hosts with every column. Out-of-scope hosts appear by name only, dashed: nothing about them is stored, and adding one to the scope is your decision after the program confirms it. Each in-scope host says how alive it is, from the strongest evidence: answers HTTP (traffic or httpx), ports open (naabu, masscan, nmap), resolves only (dnsx), dangling CNAME, does not resolve, or not checked (a name from subfinder or Amass). <b>Alive only</b> hides the rest; <b>Copy hosts to probe</b> gives the unchecked names one per line for httpx -l.</P>,
  },
  {
    id: 'js-files', group: 'Understanding the target', title: 'Routes in JavaScript', page: 'js',
    text: 'javascript js bundle endpoints hidden routes source map secrets linkfinder',
    body: <P>The scripts the app sent you, read for the API they mention: paths in strings and calls (with the method when the code names one, as in axios.post), full URLs and the hosts they point at, masked secrets, source maps and words such as admin or debug. Paths no captured request has reached are marked <b>not called</b> and listed first; <b>Add unseen paths to the declared surface</b> puts them next to the traffic on Map → Tree. Builds of the same bundle (<Code>main.3f9a1c.js</Code>, <Code>main.8b2d4e.js</Code>) are one script: the newest build is shown with the routes it <b>added</b> or <b>dropped</b> since the previous one, and changed bundles come first. Only stored responses are read: nothing is fetched or run.</P>,
  },
  {
    id: 'custom-readers', group: 'Getting data in', title: 'Tool readers (your own)', page: 'readers',
    text: 'reader custom tool output parser mapping json csv jsonl lines share import export',
    body: <P>ScopeLace reads {TOOL_FORMATS.length} tools and formats by itself: <b>Capture → Tool readers</b> lists them by kind (Security, QA, Cloud), each with the command that writes its file into this program&apos;s drop folder. For any other tool, <b>New reader</b>: paste a sample and press <b>Suggest with the local model</b> to have the fields filled in (your local model only; the sample stays on this computer), or fill them in yourself: say the format (JSON lines, a JSON list, CSV, or text lines with a pattern), how to recognise its files (fields every result has, CSV columns, text near the start or a file-name pattern), what each result becomes (an idea to verify, a lead or traffic) and which field is the URL, host, title, severity and so on. Paste a sample and <b>Try on the sample</b> before saving. Saved readers are tried before the built-in ones on every import and drop-folder file, with the usual scope check and redaction. <b>Export</b> gives a JSON file to share; <b>Import a reader</b> takes one. A reader only maps fields: it cannot run anything.</P>,
  },
  {
    id: 'callbacks', group: 'Analysis', title: 'Callbacks (OAST)', page: 'callbacks',
    text: 'oast out of band interactsh collaborator blind ssrf xxe callback dns http payload tag',
    body: <P>Blind bugs only show when the target calls a server you control. Enter your interactsh (or Collaborator) domain, pick an endpoint, and copy a tagged payload for the parameter you test: the tag (sl + six letters) is the first label of the host, so a callback names its endpoint and parameter. Run <Code>interactsh-client -json -o callbacks.json</Code> on your tools machine and drop the file in the program folder or on Import. Callbacks point back to the endpoint by tag, or to the stored request that carried the identifier; HTTP and SMTP callbacks rate high, DNS alone medium (resolvers and scanners also look names up). <b>Make it a finding</b> creates an unverified finding with the carrying request as proof. Use out-of-band testing only where the program allows it.</P>,
  },
  {
    id: 'team', group: 'Program', title: 'Team and class work', page: 'settings',
    text: 'team class share merge teammate collaborate export import handle author students instructor',
    body: <P>ScopeLace listens on your computer only, so teams share files instead of a server. <b>Settings → Team and class work → Share my work</b> downloads an encrypted file of the program (traffic, findings with attachments, leads, notes, coverage, test users) stamped with your handle. A teammate uses <b>Merge a teammate&apos;s file</b> with the passphrase: requests, endpoints, findings and leads already present are not duplicated, coverage and tested states only move forward, and your findings and notes show <i>by your handle</i>. For a class, the instructor shares a prepared program and students merge each other&apos;s files (tick &ldquo;another program id&rdquo; when ids differ). Give the passphrase through a different channel than the file.</P>,
  },
  {
    id: 'decoder', group: 'Analysis', title: 'Decoder', page: 'decoder',
    text: 'decode base64 url hex jwt encoded id idor opaque neighbours reencode',
    body: <P>Paste a value and every layer comes off in order: URL encoding, base64 or base64url, hex, HTML entities, \u escapes, or a JWT&apos;s header and payload (the signature is not checked). When the plain value looks like an ID (a number, user:1002, a JSON object with an id, a UUID, an email), the neighbouring IDs come back encoded the same way, ready to copy into your proxy and replay as another test user. Below, the encoded IDs already seen in the program&apos;s traffic. Decoding runs on this machine; masked secrets are never decoded.</P>,
  },
  {
    id: 'returned', group: 'Analysis', title: 'Back from Proxy', page: 'returned',
    text: 'resend replay repeater caido burp zap returned sent again compare evidence',
    body: <P>Every request you changed and resent in Caido, Burp or ZAP, once it is back in ScopeLace (Caido sync, or a Burp XML / ZAP HAR dropped in the folder or on Import), next to the first time it was seen. <b>Only where the answer changed</b> keeps the resends whose status or size moved. <b>Compare</b> opens the pair side by side, where you can keep it as proof for a finding.</P>,
  },
  {
    id: 'roles-side', group: 'Analysis', title: 'Roles side by side', page: 'roles',
    text: 'roles side by side compare users access folder tree guest reached refused differ not tried idor authorization',
    body: <P>The endpoints as one folder tree (host, then path folders), with a column per test user and Guest showing what each reached in the captured traffic: <b>✓</b> reached (a 2xx), <b>✗</b> refused (401, 403 or 404), <b>!</b> only other statuses, <b>—</b> not tried. Folder rows count how many endpoints each role reached there. <b>Roles differ</b> keeps rows reached by one role and refused for another, with a <b>compare</b> link to the two requests; <b>Same object, several users</b> keeps rows where one concrete object (the same URL) answered for two or more test users, the usual shape of a broken object-level check; <b>Guest reached</b> keeps what answered with no credentials; <b>Not tried by every role</b> shows where to test next. Switch roles on and off at the top. A difference is a lead to check by hand: it can be the app working as designed.</P>,
  },
  {
    id: 'role-coverage', group: 'Analysis', title: 'Coverage by role', page: 'role-coverage',
    text: 'coverage by role verified pending failed n/a not recorded test user environment qa sign-off access fill column row bulk undo',
    body: (
      <>
        <P>One row per endpoint, grouped by resource, and one column per test user (named on the Access Matrix) plus Guest for no credentials. Each cell holds what someone recorded for that endpoint as that user: <b>Verified</b>, <b>Pending review</b>, <b>Failed</b> or <b>N/A</b>. An empty cell is not recorded: no verification is attached, which is different from not allowed. It reads <b>To record</b> when the test user reached the endpoint in the captured traffic, and <b>—</b> when they did not.</P>
        <P><b>Fill a column or a row</b> with the bucket icon in a test user&apos;s header or at the end of an endpoint&apos;s row: one status for every endpoint shown (the search and filters apply) or for every test user of that endpoint, only in cells not recorded yet unless you untick that. Undo puts back what was there.</P>
        <Steps items={[
          <>Pick the <b>Environment</b> (staging, production…); results are kept per environment. Type a new name to start one.</>,
          <>Click a cell, choose the result and add a note. The panel also shows what the captured traffic showed for that user (how often it was called, allowed or denied), kept apart from the recorded result.</>,
          <><b>Called but not recorded</b> keeps only rows where a test user reached the endpoint in the traffic and nothing is recorded for them yet: the gaps.</>,
          <>Results travel in team files; when two people record the same cell, the newer one wins. Renaming a test user carries their results along.</>,
        ]} />
      </>
    ),
  },
  {
    id: 'filter-bar', group: 'Understanding the target', title: 'Filter bar and saved views', page: 'endpoints',
    text: 'filter host user status untested saved views',
    body: <P>One filter per program, shared by Endpoints, the API Map and Next to test: text, host, test user, status class and untested only. <b>Save view</b> keeps the current filter under a name (for example &ldquo;admin routes&rdquo;); pick it again from <b>Views</b>. Kept in this browser.</P>,
  },
  {
    id: 'follow-credential', group: 'Understanding the target', title: 'Follow a credential', page: 'relations',
    text: 'follow credential token trail order api map',
    body: <P>On Relationships, <b>Flows</b> lists each token or cookie (by its fingerprint) with the endpoints it was sent to, in the order it was first used. It shows a session&apos;s path through the API and where one user&apos;s credential reached.</P>,
  },
  {
    id: 'timeline', group: 'Understanding the target', title: 'Session timeline', page: 'timeline',
    text: 'timeline session journey user order flow business logic writes credential issued',
    body: <P>One test user's requests in the order they happened, split into sessions where they paused for ten minutes. Writes (POST, PUT, PATCH, DELETE) stand out, and a key marks where a response handed out a credential. Read it as the app's business flow: sign up, create, pay, share. Steps that can be skipped, repeated or reordered are where business-logic bugs hide.</P>,
  },
  {
    id: 'ask-request', group: 'Analysis', title: 'Ask about a request', page: 'endpoints',
    text: 'ask model question request what to check chat local ai follow-up idea',
    body: <P>On an endpoint&apos;s <b>Requests</b> tab, below a request and its response: ask the local model a question, or nothing for an overview. It explains what the request does, which parts decide access or value (IDs, roles, prices, states), and what is worth checking by hand, each with what a secure app should answer. Ask follow-ups; turn a check into an idea on the Findings board with <b>Add as idea</b>. It only reads the masked request and suggests: you test in your proxy, and the responses decide.</P>,
  },
  {
    id: 'journal', group: 'Analysis', title: 'Notes', page: 'journal',
    text: 'journal notes work log tried saw next',
    body: <P>A work log per program: what you tried, what you saw, what to do next. Add notes under Report → Notes (for the program or any endpoint) or on an endpoint&apos;s Overview tab. They are masked like everything else and appear in the report as a work log. The same page lists every comment your team left on findings.</P>,
  },
  {
    id: 'missions', group: 'Analysis', title: 'Missions', page: 'missions',
    text: 'missions learn practice lab hints goals solved found',
    body: <P>For the demo labs: each planted bug is a goal, without the spoiler. Open hints one at a time: where to look, a nudge, then the answer. A finding on the right endpoint that names the problem counts as found (an AI idea counts too); confirm it to solve the mission. Opened hints are remembered in this browser only.</P>,
  },
  {
    id: 'proof-of-concept', group: 'Analysis', title: 'Proof of concept', page: 'findings',
    text: 'proof of concept poc evidence baseline proof request response curl report reproduce',
    body: (
      <>
        <P>On an endpoint&apos;s <b>Requests</b> tab, open a captured request and <b>Add to finding</b>: as <b>baseline</b> (what should happen, for example the owner reading their own order) or as <b>proof</b> (what does happen, for example another test user reading it too). Requests you resend in Caido arrive through the sync, so they can be linked the same way.</P>
        <P>The report then shows both requests and responses, what differs between them (status, size, fields), and a curl command to reproduce the proof. Everything stays redacted: masked values appear as <Code>[REDACTED:…]</Code>, and the reader uses a session of their own test account.</P>
      </>
    ),
  },
  {
    id: 'report', group: 'Analysis', title: 'Report', page: 'report',
    text: 'report export pdf markdown print send findings qa test results junit xml ci defects retest at a glance expected actual jira bug csv coverage by role what changed',
    body: <P>The engagement report, worded for who is testing (a security assessment, a QA test report, or both). On screen it opens with every confirmed finding at a glance (severity, endpoint, evidence, retest status; filter by severity, click to jump), then scope and authorization, each finding with its steps, evidence and proof, the Coverage checklist and the work log. For QA it adds <b>Test results</b>: one row per endpoint, passed (tested, no confirmed defect), failed (a confirmed defect), in progress, skipped or not run, and a <b>JUnit XML</b> export that CI tools (Jenkins, GitLab, Azure DevOps, GitHub test reporters) read. Everything is masked again on the way out. Each finding shows its expected and actual result when you write them (in the finding&apos;s details). Download it as Markdown, HTML, test cases CSV, a defects CSV for a Jira or Azure DevOps bug import (one row per defect: priority, steps, expected, actual, the build it was found in), or print it to PDF; saved test runs are listed as a trend (see Test runs); each export is written to the Audit Log. <b>Coverage by role</b> goes in as a count per test user and environment (the full version adds the endpoint by test user table and lists every Failed cell with its note), as a CSV with one row per recorded cell, and in JUnit XML as one suite per test user, where Failed is a failure. <b>What changed in the application</b> compares the latest import with the traffic before it, as on What changed: endpoints to retest, answers that changed, new and not seen again; the retest and summary versions include it. Unverified hypotheses and open leads are left out.</P>,
  },
  {
    id: 'tracking', group: 'Findings', title: 'Tracking reported findings', page: 'tracking',
    text: 'tracking bounty tracker submission payout paid accepted fixed duplicate hackerone bugcrowd intigriti yeswehack jira github gitlab linear ticket qa duplicate hint',
    body: (
      <>
        <P>On a confirmed finding, <b>Track where it was reported</b> records where it went: a bug bounty platform (HackerOne, Bugcrowd, Intigriti, YesWeHack), an issue tracker (Jira, GitHub, GitLab, Linear) or the client by email, with the ticket or report ID. Its card then shows the state there (reported, needs more info, accepted, fixed, paid, duplicate, won&apos;t fix, not applicable) and, for bounties, the payout; change them right on the card. Before you report, the card warns when an earlier confirmed finding of yours, in any program, looks like the same bug.</P>
        <P><b>Findings → Tracking</b> adds it up for this program or all of them: how many were reported, accepted and fixed, the median days to acceptance and reports per month. Money appears only once a payout was entered (paid, expected, payouts per month). Payouts stay on this computer: they are in your encrypted backups but never in files for teammates.</P>
      </>
    ),
  },
  {
    id: 'discovery', group: 'Program', title: 'Discovery', page: 'discovery',
    text: 'discovery scope suggestions refused hosts add rule subdomain unknown scope browse first',
    body: (
      <>
        <P>Not sure yet which hosts are yours? Start a program in <b>Discovery</b> (a box on the Targets step of the setup), turn on your proxy&apos;s sync and browse the target. Traffic to hosts outside the scope is refused as always: nothing about it is stored except the host name and how often it was seen. Discovery lists those hosts live, grouped by domain, with analytics, CDNs and other third parties set apart.</P>
        <P><b>Add</b> a host (or a whole <Code>*.domain</Code>) once the program confirms it covers it; from then on its traffic is kept. <b>Ignore</b> adds an exclusion, so the host is never listed or stored. Both are scope changes and ask for your password. With Caido connected, <b>Pull earlier traffic from Caido</b> reads Caido&apos;s history again, so what you browsed on a host before adding it is kept too (requests already stored are skipped). With Burp and ZAP, traffic is kept from the moment you add the host. <b>Finish discovery</b> when the scope is decided.</P>
      </>
    ),
  },
  {
    id: 'scorecard', group: 'Learning', title: 'Labs and the Scorecard', page: 'scorecard',
    text: 'shoplab teamboard graphlab walletlab filehub file upload traversal graphql business logic lab scorecard answer key practice record pre-recorded load demo',
    body: (
      <>
        <P><Code>pnpm start --lab</Code> starts three deliberately vulnerable practice apps on this machine, each with planted bugs, an answer key and a recorder that browses it as several users (<Code>pnpm lab:record</Code>, <Code>lab:record:teamboard</Code>, <Code>lab:record:graphlab</Code>; HAR files land in <Code>captures/</Code>).</P>
        <Steps items={[
          <><b>ShopLab</b> (127.0.0.1:4100): an online shop; IDOR, mass assignment and business logic.</>,
          <><b>TeamBoard</b> (4200): a task board shared by two companies with owner, admin, member and viewer roles; access control. Best with Access Matrix.</>,
          <><b>GraphLab</b> (4300): a GraphQL API. ScopeLace splits <Code>POST /graphql</Code> into one endpoint per operation; import the saved schema too, for a lead per query and mutation.</>,
          <><b>WalletLab</b> (4400): an e-wallet; business logic: signs, races, rounding, normalisation and trusting the client.</>,
          <><b>FileHub</b> (4500): file sharing; path traversal, content types, share and signed links, quotas. Its files live in memory only.</>,
        ]} />
        <P><b>No time to record?</b> Program menu → <b>+ New program or lab</b> → <b>Load</b>: the lab's recorded sessions are imported and its users named, ready to explore. The live lab only needs to run when you test by hand.</P>
        <P>Create a program from <Code>examples/scopes/&lt;lab&gt;-live.scope.json</Code>, import, test by hand, then load <Code>labs/&lt;lab&gt;/answer-key.json</Code> here: the Scorecard compares what you found with the planted bugs, without revealing them until you ask.</P>
      </>
    ),
  },
  {
    id: 'cloud-models', group: 'Program', title: 'Cloud models (optional)', page: 'ai',
    text: 'cloud model openai anthropic claude deepseek openrouter mistral groq azure bedrock vertex foundry api key limit policy send',
    body: <P>Off by default: everything runs on your local model. To use a cloud model for some jobs, add a provider in Rules & tools → AI models → <b>Cloud models</b> (Claude through Anthropic, Amazon Bedrock, Google Cloud Vertex AI or Microsoft Foundry; or OpenAI, OpenRouter, DeepSeek, Mistral, Groq, Azure OpenAI), then in a program's Settings → <b>AI for this program</b> pick the jobs, press <b>See what would be sent</b> and switch it on. Your password is asked each time. Only those jobs for that program go out, with secrets masked; the top bar says where; every call is in the audit log with its cost; a monthly limit stops calls. A company policy file can switch it off or allow only some providers.</P>,
  },
  {
    id: 'who-is-testing', group: 'Program', title: 'Who is testing: security, QA or both', page: 'settings',
    text: 'role focus qa security both quality assurance tester pentest bug bounty',
    body: <P>Chosen first when you set up a program, changeable in Settings. It shapes what the local model suggests (security ideas, or functional checks written as test cases, or both labelled), which rule packs come first (QA checks for QA), the first steps on Overview, the coverage checklist and the report&apos;s wording (Findings or Defects). It changes no scope and no permission.</P>,
  },
  {
    id: 'goals', group: 'Findings', title: 'Goal map', page: 'goals',
    text: 'goals goal map objective progress met dropped link endpoints findings',
    body: <P>Write what you set out to show (security) or check (QA), then link the endpoints you test for it and the ideas and findings you reach. The map draws goal → endpoints → findings, coloured by where each stands, with progress per goal; mark a goal open, met or dropped. It draws only your own records: nothing is generated or chained. Goals go into the report and the status page, and travel with backups and teammates&apos; files.</P>,
  },
  {
    id: 'checks', group: 'Analysis', title: 'Checks for research and QA', page: 'checks',
    text: 'checks suggestions research qa sensitive field apikey cookie flags headers errors slow flaky drift assertions new since import',
    body: <P>Checks are built from your stored traffic by fixed rules, not by a model. For research: object routes only one test user has called, secret-looking fields in responses, cookie flags, missing headers on signed-in pages and revealing errors. For QA: responses that changed, error jumps, slow endpoints, the same request answering differently, endpoints not yet tested, and draft assertions to export. Each quotes what was seen, links the requests and says what the next check shows either way. Those marked new happened in the latest import; they are also when the local model is asked to look again. <b>Hide</b> a check that does not help (this one, its kind on one host, or its kind everywhere) with a reason; it moves under <b>Hidden</b> at the bottom, where <b>Show again</b> brings it back, and it no longer asks the model to look. Hidden checks go into backups and team files.</P>,
  },
  {
    id: 'test-cases', group: 'Findings', title: 'Test cases', page: 'test-cases',
    text: 'test cases suite smoke regression steps preconditions expected pass fail blocked testrail xray zephyr import export csv defect assign assigned assignee mine unassigned team manager tester plan',
    body: <><P>A test case says what to do on an endpoint and what should happen: a title, preconditions, steps, the expected result and suite tags such as smoke or regression. Mark each one Pass, Fail, Blocked or Skip as you test; Fail asks what happened instead, and <b>Log defect</b> turns the failed case into a confirmed defect on its endpoint with the steps, expected and actual result filled in. Import cases from a CSV exported by TestRail, Xray, Zephyr or a spreadsheet (columns such as Title, Steps, Expected Result, Preconditions, Section or Labels, and Endpoint like GET /api/orders), and export the library the same way. Cases are saved with each test run and compared one by one between runs.</P><P><b>Planning the work for a team.</b> Give a case an <b>Assigned to</b> name when you add or edit it, or filter the list (a suite, Not run, Unassigned) and use <b>Assign the N shown</b>. Each tester picks <b>Mine</b> to see their list. The name is the one their results carry: their team name (Settings → Team and class work), else their sign-in name, shown as “You:” above the list. Everyone works on their own copy: share the program as an encrypted file (or a team folder), and when a tester sends theirs back, merging it brings in their newer results; the newer assignment wins too, so reassigning after sharing is not undone by an older file. Nothing goes over the network.</P></>,
  },
  {
    id: 'retest', group: 'Findings', title: 'Retest queue', page: 'retest',
    text: 'retest queue fixed verify verified reopen reopened build defect lifecycle regression proof',
    body: <P>After a defect is confirmed it moves through <b>fixed</b> (a developer fixed it, in a build), <b>verified</b> (your retest passed) or <b>reopened</b> (it failed the retest, with what happens now). Defects marked fixed wait in the Retest queue with their steps, expected and actual result. Open the proof request, send it again from your proxy as the same user and import what came back: the comparison with the proof says whether the answer changed. ScopeLace never sends anything itself. Every step is written to the defect&apos;s comments, so its history stays with it. A verified defect no longer fails its endpoint or test case; fixed but not verified still does.</P>,
  },
  {
    id: 'test-runs', group: 'Findings', title: 'Test runs', page: 'test-runs',
    text: 'test runs release build regression compare previous fixed still failing junit cycle qa gate readiness sign off go no-go',
    body: <P>A test run saves every endpoint&apos;s result (passed, failed, in progress, skipped, not run) under the build or release you tested, for example 2.4.0 (build 1182). Saving can also set every endpoint back to not tested to start the next run; the saved run keeps what was there. Compare any two runs, or a run with the current results, to see regressions (passed before, fails now), fixes, defects still failing and endpoints not run this time. Endpoints are matched by method, host and path, so a re-import does not break the comparison. Each run downloads as JUnit XML, the comparison copies as Markdown for release notes, and the report lists every run as a trend. Saving a run also saves its test cases (all, or one suite) and checks it against the <b>release gate</b>: no open defects at or above a severity, at most so many regressions or blocked cases, and suites that must be run and pass. Release readiness shows what the current results would get. Record the decision with <b>Sign off</b>: Go or No-go, who, and, when going against the gate, which exceptions were accepted. In CI, <code>pnpm cli results junit.xml</code> sends a run&apos;s results and <code>pnpm cli gate --fail</code> fails the build while the gate says no-go (example workflow in examples/ci).</P>,
  },
  {
    id: 'runs', group: 'Analysis', title: 'Run results', page: 'runs',
    text: 'run results automate intruder fuzzer list ids rate limit lockout brute codes payload results table',
    body: <P>When you send a list of values through your proxy (Caido Automate, Burp Intruder, ZAP Fuzzer) and import what came back, Run results finds the burst and shows one row per request: the value that changed, status, size and time. It marks where rate limiting or lockout began, answers that differ from the rest, and a success where most were refused. Tick two rows to compare them. ScopeLace reads the results; the sending stays in your proxy.</P>,
  },
  {
    id: 'contract', group: 'Understanding the target', title: 'Spec vs traffic (OpenAPI)', page: 'contract',
    text: 'contract openapi swagger schema response validation undocumented status missing field type',
    body: <P>Import the app&apos;s OpenAPI or Swagger document, then each stored answer is compared with what the document says: statuses it does not list, and fields that are missing, of the wrong type, outside an allowed list or not in the document. Each difference has a count and an example request; documented operations nobody called are listed too. Only stored answers are read.</P>,
  },
  {
    id: 'exports', group: 'Findings', title: 'Report, test cases and status page', page: 'report',
    text: 'export csv jira xray testrail status page lead client summary markdown html',
    body: <P>The <b>report</b> (Markdown or one HTML file) is worded for who is testing and includes the goals and how many endpoints were tested. <b>Endpoint checklist (CSV)</b> gives one row per endpoint with its test status, tester, goals and findings, for a spreadsheet, Jira, Xray or TestRail; <b>Test cases (CSV)</b> exports the test case library with each latest result. The <b>status page</b> is one printable page for a lead or client: progress, goals, findings by severity and coverage, with no captured traffic.</P>,
  },
  {
    id: 'rule-packs', group: 'Analysis', title: 'Sharing rule packs', page: 'rules',
    text: 'rule pack share import export file github team',
    body: <P><b>Share my rules</b> saves your own watch rules (not the built-in packs) as a pack file for your team or a public repository. <b>Import a pack file</b> brings one in: every rule passes the same checks as one you write, including patterns that could hang, and arrives switched off so nothing runs before you have read it.</P>,
  },
  {
    id: 'mcp', group: 'System', title: 'Your AI client (MCP)', page: 'settings',
    text: 'mcp claude desktop cursor lm studio open webui client read only key',
    body: <P>ScopeLace includes a read-only MCP server. With a command-line key (Settings → Command line), the AI client you already use can read this program: the API map, findings, stored traffic with secrets masked, the retest state and the report. No tool imports, changes scope, decides a finding or sends a request. Settings shows the configuration to paste. Mind where that client&apos;s model runs: a cloud model sees what it reads.</P>,
  },
  {
    id: 'setup-check', group: 'System', title: 'Setup check', page: 'help',
    text: 'setup check install test working verify report checklist first run browsers proxy tools model notifications',
    body: <><P>Is everything set up? ScopeLace checks what it can by itself; tick the rest as you try it. <b>Copy setup report</b> gives the result, with the system details (no addresses, hosts, tokens or program names), to paste into a Setup report on the project&apos;s GitHub page, so the install guide can be improved for your system. Your ticks stay in this browser.</P><SetupCheck /></>,
  },
  {
    id: 'report-problem', group: 'System', title: 'Report a problem', page: 'help',
    text: 'report problem bug issue error crash broken not working install fails support github system details diagnostics troubleshooting',
    body: <><P>Something does not work, or ScopeLace will not install or start? Send it to the project so it can be fixed. The details below are the same as in Settings &amp; Logs → About this install.</P><ReportProblem /><P>When it will not start at all, run <code>pnpm preflight</code> in the ScopeLace folder (or read what the setup script printed) and paste that into the Installation problem form instead. The install guide (docs/install.md) has a Troubleshooting part for each system.</P></>,
  },
  {
    id: 'license', group: 'System', title: 'License and source code', page: 'help',
    text: 'license licence agpl open source source code copyright commercial cla contribute',
    body: <P>ScopeLace is free software under the GNU Affero General Public License, version 3 (AGPL-3.0-only), with no warranty. You may use, study, share and change it. If you change it and let others use your version, including over a network, offer them the source of that version under the same licence. The source, the licence text (LICENSE) and the notices (NOTICE) are in the project&apos;s repository and in every release; third-party packages keep their own licences, listed in the release SBOM. A commercial licence for other terms is available from the maintainer. Contributions are accepted under the Contributor License Agreement (CLA.md).</P>,
  },
  {
    id: 'appearance', group: 'System', title: 'Appearance', page: 'settings',
    text: 'appearance theme dark light text size large colour color blind cvd density motion update version',
    body: <P>Settings → Appearance: light or dark theme, density, motion, <b>text size</b> (everything grows, for big screens) and <b>colour-blind safe status colours</b> (blue, orange and purple instead of green, amber and red). Kept in this browser only. Settings → Account and about has <b>Check for updates</b>, which asks GitHub only when you press it.</P>,
  },
  {
    id: 'notifications', group: 'System', title: 'Notifications', page: 'notifications',
    text: 'notifications desktop ntfy push alerts phone warning high critical',
    body: <P>The bell at the bottom of the sidebar: the unread count and the latest items, with the full inbox a click away. An in-app inbox for imports, AI results, new leads, tool findings and authorization reminders. Optional desktop alerts, and optional ntfy push that sends only an event label and counts. What is rated <b>Warning</b> (good as the phone’s minimum level): watch-rule matches rated high, tool results with high or critical items, a model analysis with an idea the model rates high or critical if proven (still an idea to verify), a failed import or one that kept nothing, the kill switch turning on, and an authorization about to expire.</P>,
  },
  {
    id: 'account', group: 'System', title: 'Sign-in and password confirmation',
    text: 'account login password step-up confirm lockout reset',
    body: <P>One local account. Sensitive actions (turning the kill switch off, scope changes, Claude, push settings, the Caido token) ask for your password again; it stays confirmed for five minutes. Five wrong passwords lock the account for 15 minutes. Forgotten password: <Code>pnpm auth:reset --yes</Code>.</P>,
  },
  {
    id: 'backup', group: 'System', title: 'Backup, restore and archive', page: 'settings',
    text: 'backup restore archive delete encrypted export passphrase move computer',
    body: <P>Settings → <b>Program data</b>. A backup is one file with the program's traffic, endpoints, findings and attachments, leads, coverage, test users and test status, encrypted with AES-256-GCM under your passphrase (12+ characters). Restore it on this or another computer, under the same id or a new one. When an engagement ends, back it up, then <b>Delete program</b> (type its id) to remove it and its attachments from the disk. Each step asks for your password and is audited.</P>,
  },
  {
    id: 'settings', group: 'System', title: 'Settings & Logs and Audit Log', page: 'settings',
    text: 'settings logs workers connections audit',
    body: <P>Settings shows the background workers and every connection ScopeLace can make (and which CLI Claude Code uses). The Audit Log records every import, decision, approval and setting change.</P>,
  },
];

export function HelpPage() {
  const { programId = '' } = useParams();
  const { hash } = useLocation();
  const [q, setQ] = useState('');
  const shown = useMemo(() => {
    const words = q.toLowerCase().split(/\s+/).filter(Boolean);
    return TOPICS.filter((t) => words.every((w) => `${t.title} ${t.group} ${t.text}`.toLowerCase().includes(w)));
  }, [q]);
  const groups = [...new Set(shown.map((t) => t.group))];

  useEffect(() => {
    if (hash) document.getElementById(`help-${hash.slice(1)}`)?.scrollIntoView({ block: 'start' });
  }, [hash]);

  return (
    <div>
      <PageHeader
        eyebrow="System"
        title="Help"
        subtitle="What each part of ScopeLace does and how to use it. The ? next to a page title opens its topic here."
        action={<Button tone="primary" onClick={() => window.dispatchEvent(new Event(TOUR_EVENT))}>Take the tour</Button>}
      />
      <label className="hud mb-5 flex items-center gap-2 px-3 py-2">
        <Search className="h-4 w-4 text-faint" aria-hidden />
        <input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Search help (e.g. drop folder, nuclei, kill switch)" aria-label="Search help" className="w-full bg-transparent text-sm outline-none" />
      </label>
      <div className="grid gap-6 lg:grid-cols-[200px_1fr]">
        <nav aria-label="Help topics" className="hidden lg:block">
          <ul className="sticky top-4 space-y-3 text-sm">
            {groups.map((g) => (
              <li key={g}>
                <div className="eyebrow mb-1 !text-[10px] !text-faint">{g}</div>
                <ul className="space-y-0.5">
                  {shown.filter((t) => t.group === g).map((t) => (
                    <li key={t.id}><a href={`#${t.id}`} className={cn('text-dim hover:text-accent', hash === `#${t.id}` && 'text-accent')}>{t.title}</a></li>
                  ))}
                </ul>
              </li>
            ))}
          </ul>
        </nav>
        <div className="min-w-0 space-y-4 [overflow-wrap:anywhere]">
          {shown.length === 0 && <p className="text-sm text-dim">No topic matches “{q}”.</p>}
          {shown.map((t) => (
            <section key={t.id} id={`help-${t.id}`} aria-labelledby={`help-${t.id}-title`} className={cn('hud scroll-mt-4 space-y-2 px-4 py-3', hash === `#${t.id}` && 'ring-1 ring-accent/50')}>
              <div className="flex flex-wrap items-baseline justify-between gap-2">
                <h2 id={`help-${t.id}-title`} className="text-base font-semibold text-ink">{t.title}</h2>
                {t.page && programId && <Link to={`/p/${programId}/${t.page}`} className="text-xs text-accent hover:underline">Open page →</Link>}
              </div>
              {t.body}
            </section>
          ))}
        </div>
      </div>
    </div>
  );
}

/** Titles and search words of every help topic, for the command palette. */
export const HELP_INDEX = TOPICS.map(({ id, title, text, group }) => ({ id, title, text, group }));
