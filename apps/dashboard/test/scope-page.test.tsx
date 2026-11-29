import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { MemoryRouter, Route, Routes } from 'react-router';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { ScopePage } from '../src/pages/scope';

const scope = (killSwitch: boolean) => ({
  schemaVersion: 1,
  id: 'shop',
  name: 'Shop',
  authorization: { source: 'Own app', confirmedBy: 'me', confirmedAt: '2026-11-01', allowsActiveTesting: false },
  rules: [
    { kind: 'include', host: '*.shop.test' },
    { kind: 'exclude', host: 'pay.shop.test', note: 'payments are out' },
  ],
  killSwitch,
});

function setup(killSwitch: boolean) {
  const posts: { url: string; body: unknown }[] = [];
  vi.stubGlobal('fetch', vi.fn(async (url: string, init: RequestInit = {}) => {
    if (init.method === 'POST') posts.push({ url, body: JSON.parse(String(init.body)) });
    if (url === '/api/programs') return new Response(JSON.stringify([{ id: 'shop', scope: scope(killSwitch), createdAt: '', updatedAt: '' }]));
    if (url.endsWith('/testing-check')) return new Response(JSON.stringify({ rules: null, checked: 0, failing: 0, headers: [] }));
    if (url.endsWith('/kill-switch')) return new Response(JSON.stringify({ id: 'shop', scope: scope(!killSwitch) }));
    return new Response('[]');
  }));
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  render(
    <QueryClientProvider client={qc}>
      <MemoryRouter initialEntries={['/p/shop/scope']}>
        <Routes><Route path="/p/:programId/scope" element={<ScopePage />} /></Routes>
      </MemoryRouter>
    </QueryClientProvider>,
  );
  return posts;
}

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe('Scope & Targets page', () => {
  it('lists exclusions before inclusions, the order they are checked in', async () => {
    setup(false);
    const table = (await screen.findByText('Rules (exclusions are checked first)')).closest('section, div')!.parentElement!;
    const rows = within(table).getAllByRole('row').slice(1);
    expect(rows.map((r) => within(r).getAllByRole('cell')[0]!.textContent)).toEqual(['exclude', 'include']);
    expect(rows[0]).toHaveTextContent('pay.shop.test');
    expect(screen.getByText('Not allowed: passive analysis only')).toBeInTheDocument();
  });

  it('stops everything in one click, without asking', async () => {
    const posts = setup(false);
    const confirm = vi.spyOn(window, 'confirm');
    fireEvent.click(await screen.findByRole('button', { name: 'Stop everything' }));
    await waitFor(() => expect(posts).toEqual([{ url: '/api/programs/shop/kill-switch', body: { on: true } }]));
    expect(confirm).not.toHaveBeenCalled();
  });

  it('asks before turning the kill switch off, and does nothing on Cancel', async () => {
    const posts = setup(true);
    const confirm = vi.spyOn(window, 'confirm').mockReturnValue(false);
    expect(await screen.findByText('ON: everything stopped')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Turn off' }));
    expect(confirm).toHaveBeenCalledOnce();
    expect(posts).toEqual([]);
    confirm.mockReturnValue(true);
    fireEvent.click(screen.getByRole('button', { name: 'Turn off' }));
    await waitFor(() => expect(posts).toEqual([{ url: '/api/programs/shop/kill-switch', body: { on: false } }]));
  });
});
