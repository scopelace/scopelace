import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { cleanup, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { ProgramRules } from '../src/components/program-rules';

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

describe('ProgramRules', () => {
  it('shows the rules that apply where you test', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => new Response(JSON.stringify([{
      id: 'p', name: 'P', createdAt: '', updatedAt: '',
      scope: {
        id: 'p', name: 'P', killSwitch: false,
        authorization: { source: 's', confirmedBy: 'me', confirmedAt: '2026-01-01', expiresAt: '2020-01-01', allowsActiveTesting: false },
        rules: [
          { kind: 'include', host: 'api.shop.test', paths: ['/api/'], note: 'Main API, test accounts only' },
          { kind: 'exclude', host: 'api.shop.test', paths: ['/api/payments/'], note: 'payment provider' },
          { kind: 'exclude', host: 'other.test' },
        ],
        testing: { requiredHeaders: [{ name: 'X-Bug-Bounty', value: 'alice' }], maxRequestsPerSecond: 2 },
      },
    }]))));
    const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    render(<QueryClientProvider client={qc}><ProgramRules programId="p" host="api.shop.test" path="/api/orders/{id}" /></QueryClientProvider>);
    expect(await screen.findByText(/Passive analysis only/)).toBeInTheDocument();
    // An expired authorization is marked red and announced as a problem.
    const expired = screen.getByText('Authorized until 2020-01-01.').closest('li')!;
    expect(expired).toHaveTextContent('Problem: Authorized until 2020-01-01.');
    expect(expired.querySelector('.bg-bad')).not.toBeNull();
    expect(screen.getByText('In scope: Main API, test accounts only')).toBeInTheDocument();
    expect(screen.getByText('Out of scope on this host: /api/payments/ (payment provider)')).toBeInTheDocument();
    expect(screen.getByText('Send X-Bug-Bounty: alice with every request.')).toBeInTheDocument();
    expect(screen.getByText('At most 2 requests per second.')).toBeInTheDocument();
    expect(screen.queryByText(/other\.test/)).toBeNull();
  });
});
