import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { cleanup, render, screen, within } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { ProofView } from '../src/components/proof-view';

const comparison = {
  baseline: { identity: 'alice', status: 200, method: 'GET', url: 'https://api.shoplab.test/api/orders/1002', caption: 'her own order' },
  proof: { identity: 'bob', status: 200, method: 'GET', url: 'https://api.shoplab.test/api/orders/1002', caption: null },
  request: [
    { kind: 'same', left: 'GET /api/orders/1002 HTTP/1.1', right: 'GET /api/orders/1002 HTTP/1.1' },
    { kind: 'changed', left: 'Cookie: session=[REDACTED:cookie:aaaa1111]', right: 'Cookie: session=[REDACTED:cookie:cccc3333]' },
  ],
  response: [{ kind: 'same', left: 'HTTP/1.1 200 OK', right: 'HTTP/1.1 200 OK' }, { kind: 'skipped', left: null, right: null, count: 7 }],
  changes: [{ kind: 'auth', text: 'cookie: session=[REDACTED:cookie:aaaa1111] → session=[REDACTED:cookie:cccc3333]' }],
  facts: ['Both answered 200.'],
  summary: "bob's request got 200 with the same id, owner, email as alice's.",
  steps: ['Signed in as alice, send GET /api/orders/1002. The server answers 200.', 'Signed in as bob, send the same request with one change: cookie. The server answers 200.', 'Compare the two responses: same id.'],
};

function mount(proof: unknown) {
  vi.stubGlobal('fetch', vi.fn(async () => new Response(JSON.stringify({ proof }))));
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(<QueryClientProvider client={qc}><ProofView programId="p" findingId="h1" /></QueryClientProvider>);
}

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

describe('ProofView', () => {
  it('shows the summary, who sent each side, and the changed line marked on both sides', async () => {
    mount({ title: 'IDOR', comparison });
    expect(await screen.findByText(comparison.summary)).toBeInTheDocument();
    expect(screen.getByText('Baseline · as alice · 200')).toBeInTheDocument();
    expect(screen.getByText('Proof · as bob · 200')).toBeInTheDocument();
    const req = screen.getByRole('table', { name: 'Request: baseline and proof' });
    const changed = req.querySelector('[data-kind="changed"]')!;
    expect(within(changed as HTMLElement).getAllByRole('cell').map((c) => c.textContent)).toEqual([comparison.request[1]!.left, comparison.request[1]!.right]);
    expect(screen.getByText('⋯ 7 identical lines ⋯')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /Save as image/ })).toBeEnabled();
    expect(within(screen.getByRole('list', { name: 'Steps as captured' })).getAllByRole('listitem')).toHaveLength(3);
  });

  it('stays out of the way until both a baseline and a proof are linked', async () => {
    const { container } = mount(null);
    await new Promise((r) => setTimeout(r, 20));
    expect(container).toBeEmptyDOMElement();
  });
});
