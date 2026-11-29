import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { MemoryRouter } from 'react-router';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { landingFor, readLastProgram, rememberProgram } from '../src/lib/last-program';
import { ProgramsPage } from '../src/pages/programs';

const prog = (id: string, extra: Record<string, unknown> = {}) => ({
  id, name: `Program ${id}`, createdAt: '2026-11-20T10:00:00Z', updatedAt: '2026-11-21T10:00:00Z',
  scope: { id, name: `Program ${id}`, authorization: { source: 's', confirmedBy: 'me', confirmedAt: '2026-11-01', allowsActiveTesting: false, ...extra }, rules: [], killSwitch: false },
});

beforeEach(() => localStorage.clear());
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

describe('landing after sign-in', () => {
  it('goes to the program used last, else the first, else setup', () => {
    expect(landingFor([])).toBe('/new');
    expect(landingFor([{ id: 'a' }, { id: 'b' }])).toBe('/p/a/overview');
    rememberProgram('b');
    expect(landingFor([{ id: 'a' }, { id: 'b' }])).toBe('/p/b/overview');
    // A removed program is not a place to land.
    expect(landingFor([{ id: 'a' }])).toBe('/p/a/overview');
    rememberProgram(null);
    expect(readLastProgram()).toBeNull();
  });
});

describe('Programs page', () => {
  function mount() {
    const calls: { url: string; method: string; body?: unknown }[] = [];
    vi.stubGlobal('fetch', vi.fn(async (url: string, init: RequestInit = {}) => {
      calls.push({ url, method: init.method ?? 'GET', ...(init.body ? { body: JSON.parse(String(init.body)) } : {}) });
      if (url === '/api/programs') return new Response(JSON.stringify([prog('shop'), prog('old', { expiresAt: '2020-01-01' })]));
      if (url === '/api/dashboard') return new Response(JSON.stringify({ programs: ['shop', 'old'].map((id) => ({ id, name: `Program ${id}`, endpoints: 4, tested: 1, untested: 3, unverified: 2, confirmed: 1, submissions: 0, waiting: 0, paid: {}, discovery: false, killSwitch: false, inScopeRules: 1, expiresAt: null, daysLeft: null, lastTraffic: null, updatedAt: '2026-11-01' })), bounties: { paid: {}, pending: {}, count: 0, acceptance: null, byMonth: [] } }));
      if (init.method === 'DELETE') return new Response(JSON.stringify({ ok: true }));
      return new Response('{}');
    }));
    const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    render(<QueryClientProvider client={qc}><MemoryRouter><ProgramsPage /></MemoryRouter></QueryClientProvider>);
    return calls;
  }

  it('shows every program as a card: progress, what is open, an expired authorization', async () => {
    mount();
    expect(await screen.findByRole('link', { name: 'Program shop' })).toBeInTheDocument();
    expect(screen.getByText('Authorization expired')).toBeInTheDocument();
    await waitFor(() => expect(screen.getAllByText('1 / 4')).toHaveLength(2));
  });

  it('removes a program only after its id is typed, and forgets it as the last one', async () => {
    rememberProgram('old');
    const calls = mount();
    const buttons = await screen.findAllByRole('button', { name: 'Remove' });
    fireEvent.click(buttons[1]!);
    const confirm = screen.getByRole('button', { name: 'Remove program' });
    expect(confirm).toBeDisabled();
    fireEvent.change(screen.getByRole('textbox', { name: 'Type old to confirm removal' }), { target: { value: 'old' } });
    fireEvent.click(confirm);
    await waitFor(() => expect(calls.find((c) => c.method === 'DELETE')).toEqual({ url: '/api/programs/old', method: 'DELETE', body: { confirm: 'old' } }));
    await waitFor(() => expect(readLastProgram()).toBeNull());
  });
});
