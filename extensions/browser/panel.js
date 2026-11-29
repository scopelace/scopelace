/* global chrome, document -- the browser extension API and the panel page */
import { harOf, inScope, noiseKind, parsePatterns } from './scope.js';

const VERSION = chrome.runtime.getManifest().version;
const $ = (id) => document.getElementById(id);
const FIELDS = ['server', 'token', 'include', 'exclude'];
const SKIPS = ['static', 'telemetry', 'preflight'];
const BATCH = 40;
const FLUSH_MS = 3000;
const MAX_BODY = 512 * 1024;

const state = { recording: false, queue: [], stats: { seen: 0, matched: 0, noise: 0, sent: 0, kept: 0, refused: 0 } };

function show(text, tone = '') {
  $('msg').textContent = text;
  $('msg').className = tone;
}
function render() {
  for (const [k, v] of Object.entries(state.stats)) $(k).textContent = String(v);
  $('waiting').textContent = String(state.queue.length);
  $('state').className = state.recording ? 'dot on' : 'dot';
  $('toggle').textContent = state.recording ? 'Pause' : 'Start recording';
}
function log(line) {
  const li = document.createElement('li');
  li.textContent = line;
  $('log').prepend(li);
  while ($('log').children.length > 60) $('log').lastChild.remove();
}
const settings = () => Object.fromEntries(FIELDS.map((f) => [f, $(f).value.trim()]));

const skipping = () => new Set(SKIPS.filter((k) => $(`skip-${k}`).checked));

chrome.storage.local.get([...FIELDS, 'skip'], (saved) => {
  for (const f of FIELDS) if (saved[f]) $(f).value = saved[f];
  if (Array.isArray(saved.skip)) for (const k of SKIPS) $(`skip-${k}`).checked = saved.skip.includes(k);
});
for (const f of FIELDS) $(f).addEventListener('change', () => chrome.storage.local.set({ [f]: $(f).value.trim() }));
for (const k of SKIPS) $(`skip-${k}`).addEventListener('change', () => chrome.storage.local.set({ skip: [...skipping()] }));

$('load-scope').addEventListener('click', async () => {
  const { server, token } = settings();
  if (!/^(sli|fpi)_/.test(token)) return show('Paste the key from ScopeLace → Import → Browser extension first.', 'warn');
  try {
    const r = await fetch(`${server}/api/ingest/scope`, { headers: { Authorization: `Bearer ${token}` } });
    const b = await r.json();
    if (!r.ok) return show(`ScopeLace refused: ${b.message ?? r.status}`, 'bad');
    $('include').value = b.include.join(', ');
    $('exclude').value = b.exclude.join(', ');
    for (const k of SKIPS) $(`skip-${k}`).checked = b.capture.skip.includes(k);
    chrome.storage.local.set({ include: $('include').value, exclude: $('exclude').value, skip: [...skipping()] });
    const hdr = b.requiredHeaders.length ? ` The program requires ${b.requiredHeaders.map((h) => h.name).join(', ')}: set it in your proxy or browser.` : '';
    show(`Loaded the scope of ${b.name}${b.killSwitch ? ' (kill switch is ON: ScopeLace will refuse everything)' : ''}.${hdr}`, b.killSwitch ? 'warn' : 'ok');
  } catch (e) {
    show(`Cannot reach ${server}: is ScopeLace running? (${e.message})`, 'bad');
  }
});

$('test').addEventListener('click', async () => {
  const { server } = settings();
  try {
    const r = await fetch(`${server}/api/health`);
    const b = await r.json();
    show(r.ok ? `Connected to ScopeLace ${b.version ?? ''}` : `ScopeLace answered ${r.status}`, r.ok ? 'ok' : 'bad');
  } catch (e) {
    show(`Cannot reach ${server}: is ScopeLace running? (${e.message})`, 'bad');
  }
});

$('toggle').addEventListener('click', () => {
  const s = settings();
  if (!state.recording) {
    if (!/^(sli|fpi)_/.test(s.token)) return show('Paste the key from ScopeLace → Import → Browser extension first.', 'warn');
    if (!parsePatterns(s.include).length) return show('List at least one host to send (only those are recorded).', 'warn');
  }
  state.recording = !state.recording;
  show(state.recording ? 'Recording in-scope requests from this tab.' : 'Paused.');
  render();
});

/** Turns a DevTools request into a HAR entry, with the response body when it is text. */
function toEntry(req, content, encoding) {
  const e = JSON.parse(JSON.stringify(req));
  delete e._initiator;
  delete e._resourceType;
  delete e._priority;
  if (e.response?.content) {
    const text = encoding === 'base64' ? undefined : content;
    e.response.content.text = text && text.length <= MAX_BODY ? text : undefined;
    delete e.response.content.encoding;
  }
  return e;
}

chrome.devtools.network.onRequestFinished.addListener((req) => {
  state.stats.seen += 1;
  if (!state.recording) return render();
  const s = settings();
  const fp = (() => {
    try {
      return new URL(s.server).origin;
    } catch {
      return '';
    }
  })();
  if (!inScope(req.request.url, parsePatterns(s.include), parsePatterns(s.exclude), fp)) return render();
  state.stats.matched += 1;
  const noise = noiseKind(req);
  if (noise && skipping().has(noise)) {
    state.stats.noise += 1;
    return render();
  }
  req.getContent((content, encoding) => {
    state.queue.push(toEntry(req, content, encoding));
    if (state.queue.length >= BATCH) void flush();
    render();
  });
});

let flushing = false;
async function flush() {
  if (flushing || state.queue.length === 0) return;
  flushing = true;
  const batch = state.queue.splice(0, BATCH);
  const { server, token } = settings();
  try {
    const r = await fetch(`${server}/api/ingest/har`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-har+json', Authorization: `Bearer ${token}`, 'X-ScopeLace-Client': '1' },
      body: JSON.stringify(harOf(batch, VERSION)),
    });
    const b = await r.json().catch(() => ({}));
    if (!r.ok) {
      state.queue.unshift(...batch);
      show(`ScopeLace refused the batch: ${b.message ?? r.status}`, 'bad');
      if (r.status === 401) state.recording = false;
    } else {
      state.stats.sent += batch.length;
      state.stats.kept += b.kept ?? 0;
      state.stats.refused += b.refused ?? 0;
      log(`${new Date().toLocaleTimeString()} sent ${batch.length} → kept ${b.kept ?? 0}, duplicates ${b.duplicates ?? 0}, refused ${b.refused ?? 0}`);
    }
  } catch (e) {
    state.queue.unshift(...batch);
    show(`Cannot reach ScopeLace (${e.message}); will retry.`, 'warn');
  } finally {
    flushing = false;
    render();
  }
}
setInterval(() => void flush(), FLUSH_MS);
render();
