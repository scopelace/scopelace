import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { FindingComments } from '../src/components/finding-comments';

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

describe('FindingComments', () => {
  it('shows the thread with authors, masks secrets, and posts a new comment', async () => {
    const posts: unknown[] = [];
    vi.stubGlobal('fetch', vi.fn(async (_url: string, init: RequestInit = {}) => {
      if (init.method === 'POST') { posts.push(JSON.parse(String(init.body))); return new Response('{}'); }
      return new Response(JSON.stringify([{ id: 'c1', hypothesisId: 'h', author: 'bob', text: 'Token was [REDACTED:jwt:ab12cd34]', createdAt: '2026-11-23T09:00:00Z' }]));
    }));
    const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    render(<QueryClientProvider client={qc}><FindingComments programId="p" findingId="h" /></QueryClientProvider>);
    expect(await screen.findByText('bob')).toBeInTheDocument();
    expect(screen.getByTitle(/Masked jwt/)).toBeInTheDocument();
    fireEvent.change(screen.getByRole('textbox', { name: 'Comment' }), { target: { value: 'Seen on staging' } });
    fireEvent.click(screen.getByRole('button', { name: 'Comment' }));
    await waitFor(() => expect(posts).toEqual([{ text: 'Seen on staging' }]));
  });
});
