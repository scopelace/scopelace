import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { cleanup, render, screen } from '@testing-library/react';
import { MemoryRouter } from 'react-router';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { FindingLifecycle } from '../src/components/finding-lifecycle';
import type { Hypothesis } from '../src/lib/api';

const h = (id: string, more: Partial<Hypothesis>) => ({ id, status: 'unverified', checkingAt: null, reportedAt: null, ...more }) as Hypothesis;

function mount(qa: boolean) {
  vi.stubGlobal('fetch', vi.fn(async (url: string) => new Response(JSON.stringify(
    String(url).includes('/leads') ? { leads: [], counts: { open: 4, total: 6, byKind: {} } } : { rows: [], counts: { open: 1, fixed: 2, verified: 3, reopened: 1 } },
  ))));
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const list = [h('a', {}), h('b', { checkingAt: '2026-11-27T10:00:00Z' }), h('c', { status: 'confirmed' }), h('d', { status: 'confirmed', reportedAt: '2026-11-27T11:00:00Z' }), h('e', { status: 'refuted' })];
  return render(<QueryClientProvider client={qc}><MemoryRouter><FindingLifecycle programId="p" list={list} qa={qa} /></MemoryRouter></QueryClientProvider>);
}
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

describe('FindingLifecycle', () => {
  it('counts every stage from lead to verified and links each to where it is worked on', async () => {
    mount(false);
    expect(await screen.findByRole('link', { name: 'Leads 4' })).toHaveAttribute('href', '/p/p/leads');
    expect(screen.getByRole('link', { name: 'Ideas 1' })).toHaveAttribute('href', '/p/p/findings');
    expect(screen.getByRole('link', { name: 'Checking 1' })).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Confirmed 1' })).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Reported 1' })).toBeInTheDocument();
    expect(await screen.findByRole('link', { name: 'Fixed, to retest 2' })).toHaveAttribute('href', '/p/p/retest');
    expect(screen.getByRole('link', { name: 'Verified 3' })).toBeInTheDocument();
    expect(screen.getByRole('link', { name: '1 reopened' })).toBeInTheDocument();
  });

  it('uses QA names and leaves out tool leads in a QA program', async () => {
    mount(true);
    expect(await screen.findByRole('link', { name: 'To check 1' })).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Filed 1' })).toBeInTheDocument();
    expect(screen.queryByRole('link', { name: /^Leads/ })).toBeNull();
  });
});
