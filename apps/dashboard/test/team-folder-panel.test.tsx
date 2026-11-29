import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { TeamFolderPanel } from '../src/components/team-folder-panel';

function mount(state: unknown) {
  const calls: { url: string; method: string; body?: unknown }[] = [];
  vi.stubGlobal('fetch', vi.fn(async (url: string, init: RequestInit = {}) => {
    calls.push({ url, method: init.method ?? 'GET', ...(init.body ? { body: JSON.parse(String(init.body)) } : {}) });
    return new Response(JSON.stringify(state));
  }));
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  render(<QueryClientProvider client={qc}><TeamFolderPanel programId="p" /></QueryClientProvider>);
  return calls;
}

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

describe('TeamFolderPanel', () => {
  it('starts sharing only with a folder, a handle and the same 12+ character passphrase twice', async () => {
    const calls = mount({ configured: false });
    const start = await screen.findByRole('button', { name: 'Start sharing' });
    fireEvent.change(screen.getByLabelText(/Shared folder/), { target: { value: '/Users/me/Sync/team' } });
    fireEvent.change(screen.getByLabelText('Your name in the team folder'), { target: { value: 'alice' } });
    fireEvent.change(screen.getByLabelText(/Team passphrase/), { target: { value: 'team FAKE passphrase 1' } });
    fireEvent.change(screen.getByLabelText('Passphrase again'), { target: { value: 'team FAKE passphrase 2' } });
    expect(start).toBeDisabled();
    expect(screen.getByText('The passphrases differ.')).toBeInTheDocument();
    fireEvent.change(screen.getByLabelText('Passphrase again'), { target: { value: 'team FAKE passphrase 1' } });
    expect(start).toBeEnabled();
    fireEvent.click(start);
    await waitFor(() => expect(calls.find((c) => c.method === 'PUT')).toEqual({ url: '/api/programs/p/team-folder', method: 'PUT', body: { folder: '/Users/me/Sync/team', handle: 'alice', passphrase: 'team FAKE passphrase 1' } }));
  });

  it('shows who is merged and what failed', async () => {
    mount({ configured: true, folder: '/Users/me/Sync/team', handle: 'alice', file: '/Users/me/Sync/team/p/alice.slbackup', lastExportAt: '2026-11-22T10:00:00Z', lastError: null, teammates: [{ name: 'bob.slbackup', at: '2026-11-22T10:01:00Z', added: 3, error: null }, { name: 'eve.slbackup', at: '2026-11-22T10:01:00Z', added: 0, error: 'Wrong passphrase, or the file was changed' }] });
    expect(await screen.findByText('bob')).toBeInTheDocument();
    expect(screen.getByText(/3 new/)).toBeInTheDocument();
    expect(screen.getByText('Wrong passphrase, or the file was changed')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /Sync now/ })).toBeEnabled();
  });
});
