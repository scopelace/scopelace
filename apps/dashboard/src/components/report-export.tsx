import { Download, Eye, FileText, Printer, X } from 'lucide-react';
import { useEffect, useState } from 'react';
import { Button, cn, ErrorNote, Panel } from './ui';
import type { Report } from '../lib/api';
import { testCasesApi } from '../lib/api';

/*
 * Every way the report leaves ScopeLace, in one place: pick who it is for
 * (version), what goes in (sections) and how it prints (cover, contents,
 * page breaks), preview it, then download or print. Files for other tools
 * (JUnit, CSV) are listed below, each with what it is for.
 */

type Version = 'full' | 'summary' | 'retest';
const VERSIONS: { id: Version; label: string; who: string }[] = [
  { id: 'full', label: 'Full', who: 'For the developers fixing it: every finding with steps, requests and responses.' },
  { id: 'summary', label: 'Summary', who: 'For managers and clients: summary, risk matrix, one line per finding, retest status. No captured traffic.' },
  { id: 'retest', label: 'Retest', who: 'What was fixed, what is still open or reopened, and what changed since the last report.' },
];
const SECTIONS: { id: string; label: string }[] = [
  { id: 'summary', label: 'Summary and risk matrix' },
  { id: 'changes', label: 'Since the last report' },
  { id: 'appChanges', label: 'What changed in the application' },
  { id: 'scope', label: 'Scope and authorization' },
  { id: 'goals', label: 'Goals' },
  { id: 'findings', label: 'Findings' },
  { id: 'retest', label: 'Retest status' },
  { id: 'stories', label: 'Impact stories' },
  { id: 'plausible', label: 'Plausible risks' },
  { id: 'testResults', label: 'Test results by endpoint' },
  { id: 'roleCoverage', label: 'Coverage by role' },
  { id: 'testCases', label: 'Test cases' },
  { id: 'suites', label: 'Results by suite' },
  { id: 'testRuns', label: 'Test runs and sign-off' },
  { id: 'coverage', label: 'Coverage' },
  { id: 'journal', label: 'Work log' },
  { id: 'sources', label: 'Sources' },
];
const DEFAULTS: Record<Version, string[]> = {
  full: SECTIONS.map((s) => s.id),
  summary: ['summary', 'changes', 'appChanges', 'scope', 'goals', 'findings', 'retest', 'stories', 'roleCoverage', 'suites', 'testRuns'],
  retest: ['summary', 'changes', 'appChanges', 'retest'],
};
const link = 'inline-flex items-center gap-1.5 rounded-lg border border-line px-3 py-1.5 text-sm text-dim hover:border-line-hot hover:text-ink';

export function ReportExport({ programId, r, edited, onClose }: { programId: string; r: Report; edited: boolean; onClose: () => void }) {
  const [version, setVersion] = useState<Version>('full');
  const [sections, setSections] = useState<string[]>(DEFAULTS.full);
  // An edited report is used as written; versions and sections apply to the generated one.
  const [useEdited, setUseEdited] = useState(edited);
  const [cover, setCover] = useState(true);
  const [contents, setContents] = useState(true);
  const [breaks, setBreaks] = useState(false);
  const [preview, setPreview] = useState<string | null>(null);
  const [error, setError] = useState<Error | null>(null);
  const [loading, setLoading] = useState(false);
  useEffect(() => setUseEdited(edited), [edited]);

  const pick = (v: Version) => { setVersion(v); setSections(DEFAULTS[v]); setPreview(null); };
  const toggle = (id: string) => { setSections((s) => (s.includes(id) ? s.filter((x) => x !== id) : SECTIONS.map((x) => x.id).filter((x) => x === id || s.includes(x)))); setPreview(null); };
  const custom = sections.join(',') !== DEFAULTS[version].join(',');
  const params = (extra: Record<string, string> = {}) => {
    const p = new URLSearchParams({ ...(useEdited ? {} : { version, ...(custom && { sections: sections.join(',') }) }), ...(cover && { cover: '1' }), ...(contents && { contents: '1' }), ...(breaks && { breaks: '1' }), ...extra });
    return p.toString();
  };
  const base = `/api/programs/${programId}/report`;
  const show = async () => {
    setLoading(true);
    setError(null);
    try {
      const res = await fetch(`${base}/html?${params({ preview: '1' })}`, { credentials: 'same-origin' });
      if (!res.ok) throw new Error(`The preview could not be made (${res.status})`);
      setPreview(await res.text());
    } catch (e) {
      setError(e as Error);
    } finally {
      setLoading(false);
    }
  };
  const qa = r.focus !== 'security';
  const hasCases = (r.testCases?.length ?? 0) > 0;

  return (
    <Panel title="Export the report" action={<Button tone="ghost" size="sm" onClick={onClose} aria-label="Close export"><X className="h-4 w-4" aria-hidden /></Button>} className="print:hidden">
      <div className="space-y-4">
        {edited && (
          <label className="flex items-start gap-2 rounded-md border border-line bg-raised px-3 py-2 text-sm">
            <input type="checkbox" checked={useEdited} onChange={(e) => { setUseEdited(e.target.checked); setPreview(null); }} className="mt-1" />
            <span><span className="text-ink">Use my edited text</span><span className="block text-xs text-faint">You edited the report. Untick to generate a version instead; your edit is kept either way.</span></span>
          </label>
        )}
        <fieldset disabled={useEdited} className={cn('space-y-3', useEdited && 'opacity-50')}>
          <legend className="text-xs font-medium text-ink">Who is it for?</legend>
          <div className="grid gap-2 sm:grid-cols-3" role="radiogroup" aria-label="Report version">
            {VERSIONS.map((v) => (
              <button key={v.id} type="button" role="radio" aria-checked={version === v.id} onClick={() => pick(v.id)} className={cn('rounded-lg border px-3 py-2 text-left', version === v.id ? 'border-accent bg-accent/10' : 'border-line hover:border-line-hot')}>
                <div className="text-sm font-medium text-ink">{v.label}</div>
                <div className="text-xs text-dim">{v.who}</div>
              </button>
            ))}
          </div>
          <details>
            <summary className="cursor-pointer text-xs text-dim">Sections: {sections.length} of {SECTIONS.length}{custom ? ' (changed)' : ''}</summary>
            <div className="mt-2 grid gap-1 sm:grid-cols-3">
              {SECTIONS.map((s) => (
                <label key={s.id} className="flex items-center gap-2 text-sm text-dim">
                  <input type="checkbox" checked={sections.includes(s.id)} onChange={() => toggle(s.id)} /> {s.label}
                </label>
              ))}
            </div>
            {!r.changes?.since && sections.includes('changes') && <p className="mt-1 text-[11px] text-faint">“Since the last report” appears from the second export on.</p>}
          </details>
        </fieldset>
        <fieldset className="flex flex-wrap gap-x-4 gap-y-1 text-sm text-dim">
          <legend className="mb-1 text-xs font-medium text-ink">Print layout (HTML and PDF)</legend>
          <label className="flex items-center gap-2"><input type="checkbox" checked={cover} onChange={(e) => { setCover(e.target.checked); setPreview(null); }} /> Cover page</label>
          <label className="flex items-center gap-2"><input type="checkbox" checked={contents} onChange={(e) => { setContents(e.target.checked); setPreview(null); }} /> Contents</label>
          <label className="flex items-center gap-2"><input type="checkbox" checked={breaks} onChange={(e) => { setBreaks(e.target.checked); setPreview(null); }} /> Each section on a new page</label>
        </fieldset>
        <div className="flex flex-wrap gap-2">
          <Button onClick={() => void show()} disabled={loading}><Eye className="h-4 w-4" aria-hidden /> {loading ? 'Making the preview…' : 'Preview'}</Button>
          <a href={`${base}/html?${params()}`} download className={link}><Download className="h-4 w-4" aria-hidden /> HTML</a>
          {!useEdited && <a href={`${base}/markdown?${params()}`} download className={link}><Download className="h-4 w-4" aria-hidden /> Markdown</a>}
          <a href={`${base}/html?${params({ inline: '1' })}`} target="_blank" rel="noopener noreferrer" className={link} title="Opens the report in a new tab; print it from there (Ctrl+P or ⌘P) to save a PDF with page numbers"><Printer className="h-4 w-4" aria-hidden /> Open to print or save as PDF</a>
        </div>
        <ErrorNote error={error} />
        {preview && (
          <div>
            <p className="mb-1 text-[11px] text-faint">Preview at page width. Dashed lines mark where a new page starts when printed; page numbers and the footer appear in the print view.</p>
            <iframe title="Report preview" sandbox="" srcDoc={preview} className="h-[70vh] w-full max-w-[210mm] rounded-lg border border-line bg-white" />
          </div>
        )}
        <div className="border-t border-line pt-3">
          <div className="text-xs font-medium text-ink">Files for other tools</div>
          <ul className="mt-1 space-y-1 text-sm">
            <li><a href={`${base}/status.html`} download className="text-accent hover:underline"><FileText className="mr-1 inline h-3.5 w-3.5" aria-hidden />Status page</a> <span className="text-xs text-faint">One page for a lead or client: progress, goals, findings by severity. No traffic.</span></li>
            <li><a href={`${base}/defects.csv`} download className="text-accent hover:underline"><FileText className="mr-1 inline h-3.5 w-3.5" aria-hidden />{qa ? 'Defects' : 'Findings'} (CSV)</a> <span className="text-xs text-faint">For a Jira, Azure DevOps or Linear bug import.</span></li>
            {hasCases && <li><a href={testCasesApi.exportUrl(programId)} download className="text-accent hover:underline"><FileText className="mr-1 inline h-3.5 w-3.5" aria-hidden />Test cases (CSV)</a> <span className="text-xs text-faint">The case library with latest results, for TestRail, Xray or Zephyr.</span></li>}
            <li><a href={`${base}/test-cases.csv`} download className="text-accent hover:underline"><FileText className="mr-1 inline h-3.5 w-3.5" aria-hidden />Endpoint checklist (CSV)</a> <span className="text-xs text-faint">One row per endpoint with its test status, for a spreadsheet.</span></li>
            <li><a href={`${base}/role-coverage.csv`} download className="text-accent hover:underline"><FileText className="mr-1 inline h-3.5 w-3.5" aria-hidden />Coverage by role (CSV)</a> <span className="text-xs text-faint">Every recorded cell: environment, endpoint, test user, status, note.</span></li>
            {qa && <li><a href={`${base}/junit.xml`} download className="text-accent hover:underline"><FileText className="mr-1 inline h-3.5 w-3.5" aria-hidden />JUnit XML</a> <span className="text-xs text-faint">For CI test reporters (Jenkins, GitLab, Azure DevOps, GitHub). Coverage by role comes as one suite per test user.</span></li>}
          </ul>
        </div>
      </div>
    </Panel>
  );
}
