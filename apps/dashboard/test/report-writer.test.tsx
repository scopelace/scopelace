import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { SubmissionEditor } from '../src/components/submission-editor';

const draft = (body: string) => ({ key: 'report', platform: 'report', title: 'Report', body, edited: false, updatedAt: null, generated: { title: 'Report', body }, fields: [], checks: [] });

function mount(body = '# Report\n\n## Findings\n\nIntro') {
  const puts: { body: string }[] = [];
  vi.stubGlobal('fetch', vi.fn(async (url: string, init: RequestInit = {}) => {
    if (init.method === 'PUT') {
      const b = JSON.parse(String(init.body)) as { title: string; body: string };
      puts.push(b);
      return new Response(JSON.stringify({ ...draft(b.body), edited: true, updatedAt: new Date().toISOString() }));
    }
    if (url.includes('/report/snippets/h1')) return new Response(JSON.stringify({ title: 'IDOR', section: '## IDOR', steps: '1. Signed in as alice, send GET /api/orders/1. The server answers 200.', request: '```http\nGET /\n```', differs: '- Both answered 200.', fix: '**How to fix.** Check ownership.', cvss: '**Severity:** high', evidence: 'Demonstrated' }));
    if (url.endsWith('/report')) return new Response(JSON.stringify({ findings: [{ id: 'h1', n: 1, title: 'IDOR on orders', severity: 'high' }] }));
    if (url.includes('/versions')) return new Response('[]');
    return new Response(JSON.stringify(draft(body)));
  }));
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  render(<QueryClientProvider client={qc}><SubmissionEditor programId="p" draftKey="report" onClose={() => {}} /></QueryClientProvider>);
  return puts;
}

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

const area = () => screen.getByRole('textbox', { name: 'Submission text' }) as HTMLTextAreaElement;

describe('report editor', () => {
  it('formats from the toolbar and continues lists on Enter', async () => {
    mount();
    await waitFor(() => expect(area().value).toContain('Intro'));
    const t = area();
    t.setSelectionRange(t.value.indexOf('Intro'), t.value.indexOf('Intro') + 5);
    fireEvent.click(screen.getByRole('button', { name: 'Bold' }));
    expect(area().value).toContain('**Intro**');
    fireEvent.change(t, { target: { value: '- first' } });
    t.setSelectionRange(7, 7);
    fireEvent.keyDown(t, { key: 'Enter' });
    expect(area().value).toBe('- first\n- ');
  });

  it('inserts a finding\'s steps from the / menu', async () => {
    mount('# Report\n\n');
    await waitFor(() => expect(area().value).toContain('# Report'));
    const t = area();
    fireEvent.change(t, { target: { value: '# Report\n\n/steps' } });
    t.setSelectionRange(t.value.length, t.value.length);
    fireEvent.change(t, { target: { value: '# Report\n\n/steps' } });
    const menu = await screen.findByRole('listbox', { name: 'Insert' });
    fireEvent.click(within(menu).getByRole('button', { name: /Steps as captured/ }));
    fireEvent.click(await within(screen.getByRole('listbox', { name: 'Insert' })).findByRole('button', { name: /IDOR on orders/ }));
    await waitFor(() => expect(area().value).toBe('# Report\n\n1. Signed in as alice, send GET /api/orders/1. The server answers 200.'));
  });

  it('lists the sections in an outline and saves by itself after a pause', async () => {
    const puts = mount('# Report\n\n## Findings\n\n### IDOR\n\n## Coverage');
    const outline = await screen.findByRole('region', { name: 'Outline' });
    expect(within(outline).getAllByRole('button').filter((b) => !b.getAttribute('aria-label')).map((b) => b.textContent)).toEqual(['Report', 'Findings', 'IDOR', 'Coverage']);
    fireEvent.change(area(), { target: { value: '# Report\n\nchanged' } });
    await waitFor(() => expect(puts).toHaveLength(1), { timeout: 5000 });
    expect(puts[0]!.body).toBe('# Report\n\nchanged');
  });
});
