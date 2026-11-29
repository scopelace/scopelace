import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { StoryPanel } from '../src/components/story-panel';

const ep = { id: 'e1', method: 'GET', host: 'api.shoplab.test', pathTemplate: '/api/orders/{id}' };
const hyps = [
  { id: 'h1', title: 'Orders readable by any user', status: 'confirmed', endpoint: ep },
  { id: 'h2', title: 'Reset by email only', status: 'unverified', endpoint: ep },
  { id: 'h3', title: 'Refuted idea', status: 'refuted', endpoint: ep },
];
const saved = {
  id: 's1', title: 'Read then reuse', summary: null, author: null,
  steps: [
    { n: 1, hypothesisId: 'h1', title: 'Orders readable by any user', endpoint: 'GET api.shoplab.test/api/orders/{id}', evidence: 'demonstrated', note: 'gives the email' },
    { n: 2, hypothesisId: 'h2', title: 'Reset by email only', endpoint: 'POST api.shoplab.test/api/reset', evidence: 'plausible', note: '' },
  ],
  verdict: { level: 'partly', text: 'Partly demonstrated: step 2 was not shown to work, so the combined impact is a plausible risk.' },
};

function mount(stories: unknown[]) {
  const posts: { url: string; method: string; body: unknown }[] = [];
  vi.stubGlobal('fetch', vi.fn(async (url: string, init: RequestInit = {}) => {
    if (init.method && init.method !== 'GET') posts.push({ url, method: init.method, body: JSON.parse(String(init.body)) });
    if (url.endsWith('/stories')) return new Response(JSON.stringify(init.method === 'POST' ? saved : stories));
    if (url.endsWith('/hypotheses')) return new Response(JSON.stringify(hyps));
    return new Response('{}');
  }));
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  render(<QueryClientProvider client={qc}><StoryPanel programId="p" /></QueryClientProvider>);
  return posts;
}

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

describe('StoryPanel', () => {
  it('shows each step with its evidence label and the verdict of the whole story', async () => {
    mount([saved]);
    expect(await screen.findByText(saved.verdict.text)).toBeInTheDocument();
    expect(screen.getByText('Demonstrated')).toBeInTheDocument();
    expect(screen.getByText('Plausible')).toBeInTheDocument();
    expect(screen.getByText('gives the email')).toBeInTheDocument();
  });

  it('builds a story in the researcher\'s order, never offers refuted findings, and saves exactly that', async () => {
    const posts = mount([]);
    fireEvent.click(await screen.findByRole('button', { name: /New story/ }));
    const add = await screen.findByRole('combobox', { name: 'Add a finding as the next step' });
    await waitFor(() => expect(add.querySelectorAll('option')).toHaveLength(3));
    expect(add.textContent).not.toContain('Refuted idea');
    fireEvent.change(screen.getByRole('textbox', { name: 'Story title' }), { target: { value: 'Read then reuse' } });
    fireEvent.change(add, { target: { value: 'h1' } });
    fireEvent.change(add, { target: { value: 'h2' } });
    fireEvent.click(screen.getByRole('button', { name: 'Move step 2 up' }));
    fireEvent.change(screen.getByRole('textbox', { name: 'Note for step 2' }), { target: { value: 'gives the email' } });
    fireEvent.click(screen.getByRole('button', { name: 'Save story' }));
    await waitFor(() => expect(posts).toHaveLength(1));
    expect(posts[0]).toEqual({ url: '/api/programs/p/stories', method: 'POST', body: { title: 'Read then reuse', summary: '', steps: [{ hypothesisId: 'h2', note: '' }, { hypothesisId: 'h1', note: 'gives the email' }] } });
  });
});
