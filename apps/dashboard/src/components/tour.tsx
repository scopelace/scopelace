import { ArrowLeft, ArrowRight, X } from 'lucide-react';
import { useCallback, useEffect, useLayoutEffect, useState } from 'react';
import { Button } from './ui';

/*
 * A first-run tour: a spotlight on each part of the sidebar with two lines
 * on what it is for, in the order work happens. Shown once on the first
 * program page (remembered in this browser), and on demand from Help or the
 * command palette ("Take the tour"). Esc or Skip ends it at any step.
 */

const DONE_KEY = 'scopelace.tour.v1';
export const TOUR_EVENT = 'scopelace:tour';

interface Step {
  /** CSS selector of the element to light up; none = a card in the middle. */
  target?: (programId: string) => string;
  title: string;
  body: string;
}

const nav = (to: string) => (p: string) => `nav[aria-label="Workspaces"] a[href="/p/${p}/${to}"]`;

const STEPS: Step[] = [
  { title: 'Welcome to ScopeLace', body: 'A workbench for authorized testing: it collects traffic from your proxy and tools, maps the target, helps you decide what to test, and writes the report. Everything stays on this computer. Two minutes to see where things are.' },
  { target: () => '[data-tour="program"]', title: 'One program per authorization', body: 'A program holds one target’s scope and everything found for it. Switch here; "+ New program" imports the scope straight from HackerOne, Bugcrowd, Intigriti or YesWeHack.' },
  { target: nav('import'), title: 'Get traffic in', body: 'Live sync from Caido, ZAP or Burp, the browser extension, or files from 32 tools (and readers you define). Out-of-scope requests are refused; secrets are masked before anything is stored.' },
  { target: nav('hosts'), title: 'See the target', body: 'Attack surface: endpoints by resource (with where to start), hosts and subdomains, routes in JavaScript and the spec vs the traffic show what exists, what is alive, and what nobody has tested yet.' },
  { target: nav('review'), title: 'Decide what to test', body: 'Next to test ranks what deserves a look: rule matches, model suggestions, access-matrix hints and untested endpoints.' },
  { target: nav('returned'), title: 'Test in your proxy, see it come back', body: 'Change and resend requests in your proxy; Back from Proxy shows what you changed and whether the answer moved. The Decoder unwraps encoded IDs for access-control checks.' },
  { target: nav('rules'), title: 'Let rules watch for you', body: 'Packs for OWASP, known CVEs and common stacks check every import. Switch on the ones suggested for this target.' },
  { target: nav('report'), title: 'Write it up', body: 'Confirmed findings become a report and platform-ready submissions you edit right here, with checks before you send.' },
  { target: () => '[data-tour="search"]', title: 'Find anything', body: '⌘K (Ctrl+K) searches endpoints, requests, findings and pages. The ? next to each page title explains that page.' },
  { title: 'You are set', body: 'Start with Import, or load a practice lab from "+ New program". You can take this tour again from Help.' },
];

function useRect(selector: string | null) {
  const [rect, setRect] = useState<DOMRect | null>(null);
  useLayoutEffect(() => {
    if (!selector) {
      setRect(null);
      return;
    }
    const measure = () => {
      const el = document.querySelector(selector);
      if (el) el.scrollIntoView({ block: 'nearest' });
      setRect(el ? el.getBoundingClientRect() : null);
    };
    measure();
    window.addEventListener('resize', measure);
    const t = setInterval(measure, 400);
    return () => {
      window.removeEventListener('resize', measure);
      clearInterval(t);
    };
  }, [selector]);
  return rect;
}

export function Tour({ programId }: { programId: string | undefined }) {
  const [step, setStep] = useState<number | null>(null);

  // Once, on the first program page in this browser (not in automated browsers, where it would get in the way).
  useEffect(() => {
    if (!programId || navigator.webdriver) return;
    try {
      if (localStorage.getItem(DONE_KEY) !== 'done') setStep(0);
    } catch {
      // storage unavailable: no automatic tour
    }
  }, [programId]);
  useEffect(() => {
    const start = () => setStep(0);
    window.addEventListener(TOUR_EVENT, start);
    return () => window.removeEventListener(TOUR_EVENT, start);
  }, []);

  const end = useCallback(() => {
    setStep(null);
    try {
      localStorage.setItem(DONE_KEY, 'done');
    } catch {
      // nothing to remember then
    }
  }, []);

  useEffect(() => {
    if (step === null) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') end();
      if (e.key === 'ArrowRight') setStep((s) => (s === null ? s : Math.min(STEPS.length - 1, s + 1)));
      if (e.key === 'ArrowLeft') setStep((s) => (s === null ? s : Math.max(0, s - 1)));
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [step, end]);

  const s = step === null ? null : STEPS[step]!;
  const selector = s?.target && programId ? s.target(programId) : null;
  const rect = useRect(selector);
  if (!s || step === null) return null;

  const pad = 6;
  const spot = rect && { left: rect.left - pad, top: rect.top - pad, width: rect.width + pad * 2, height: rect.height + pad * 2 };
  // The card sits to the right of the highlighted item, or in the middle.
  const card = spot
    ? { left: Math.min(window.innerWidth - 380, spot.left + spot.width + 16), top: Math.max(16, Math.min(window.innerHeight - 240, spot.top - 8)) }
    : { left: window.innerWidth / 2 - 190, top: window.innerHeight / 2 - 120 };
  const last = step === STEPS.length - 1;

  return (
    <div className="fixed inset-0 z-[60] print:hidden" role="dialog" aria-modal="true" aria-label="Tour">
      {spot ? (
        <div className="pointer-events-none absolute rounded-lg ring-2 ring-accent transition-all duration-300" style={{ ...spot, boxShadow: '0 0 0 9999px color-mix(in oklab, var(--color-base) 72%, transparent)' }} aria-hidden />
      ) : (
        <div className="absolute inset-0 bg-base/70" aria-hidden />
      )}
      <section className="hud absolute w-[360px] !bg-panel p-4 shadow-2xl transition-all duration-300" style={card} aria-labelledby="tour-title">
        <div className="mb-1 flex items-center justify-between">
          <span className="eyebrow !text-[10px]">Tour · {step + 1} / {STEPS.length}</span>
          <button type="button" onClick={end} className="text-dim hover:text-ink" aria-label="Skip the tour"><X className="h-4 w-4" /></button>
        </div>
        <h2 id="tour-title" className="text-base font-semibold text-ink">{s.title}</h2>
        <p className="mt-1.5 text-sm text-dim">{s.body}</p>
        <div className="mt-3 flex items-center gap-1" aria-hidden>
          {STEPS.map((_, i) => <span key={i} className={i === step ? 'h-1.5 w-4 rounded-full bg-accent' : 'h-1.5 w-1.5 rounded-full bg-line-hot'} />)}
        </div>
        <div className="mt-3 flex justify-between gap-2">
          <Button onClick={end}>Skip</Button>
          <div className="flex gap-2">
            {step > 0 && <Button onClick={() => setStep(step - 1)}><ArrowLeft className="h-4 w-4" aria-hidden /> Back</Button>}
            <Button tone="primary" onClick={() => (last ? end() : setStep(step + 1))}>{last ? 'Done' : <>Next <ArrowRight className="h-4 w-4" aria-hidden /></>}</Button>
          </div>
        </div>
      </section>
    </div>
  );
}
