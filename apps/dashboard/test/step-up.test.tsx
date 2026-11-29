import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { StepUpHost } from '../src/components/step-up';
import { api, ApiError } from '../src/lib/api';

// jsdom has <dialog> but not its modal methods.
beforeAll(() => {
  HTMLDialogElement.prototype.showModal ??= function (this: HTMLDialogElement) { this.open = true; };
  HTMLDialogElement.prototype.close ??= function (this: HTMLDialogElement) { this.open = false; };
});

type Call = { url: string; method: string; headers: Record<string, string>; body: string | undefined };
const json = (status: number, body: unknown) => new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });
const STEP_UP = { statusCode: 403, code: 'STEP_UP_REQUIRED', action: 'turn the kill switch off', message: 'Confirm your password' };

function mockFetch(answer: (c: Call, n: number) => Response) {
  const calls: Call[] = [];
  vi.stubGlobal('fetch', vi.fn(async (url: string, init: RequestInit = {}) => {
    const c = { url, method: init.method ?? 'GET', headers: (init.headers ?? {}) as Record<string, string>, body: init.body as string | undefined };
    calls.push(c);
    return answer(c, calls.filter((x) => x.url === url).length);
  }));
  return calls;
}

const dialog = () => screen.getByRole('dialog', { hidden: true }) as HTMLDialogElement;
const password = () => screen.getByLabelText('Password');

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

describe('step-up (password again before sensitive actions)', () => {
  it('asks for the password, names the action, and retries the call once confirmed', async () => {
    const calls = mockFetch((c, n) => {
      if (c.url === '/api/auth/step-up') return json(200, { ok: true, until: 'later' });
      return n === 1 ? json(403, STEP_UP) : json(200, { id: 'p1' });
    });
    render(<StepUpHost />);
    const done = api.setKillSwitch('p1', false);
    await waitFor(() => expect(dialog().open).toBe(true));
    expect(dialog()).toHaveTextContent('turn the kill switch off');
    expect(screen.getByRole('button', { name: 'Confirm', hidden: true })).toBeDisabled();
    fireEvent.change(password(), { target: { value: 'correct horse' } });
    await act(async () => { fireEvent.submit(password().closest('form')!); });
    await expect(done).resolves.toEqual({ id: 'p1' });
    expect(calls.map((c) => c.url)).toEqual(['/api/programs/p1/kill-switch', '/api/auth/step-up', '/api/programs/p1/kill-switch']);
    expect(JSON.parse(calls[1]!.body!)).toEqual({ password: 'correct horse', purpose: 'turn the kill switch off' });
    for (const c of calls) expect(c.headers['X-ScopeLace-Client']).toBe('1');
    await waitFor(() => expect(dialog().open).toBe(false));
    expect(password()).toHaveValue('');
  });

  it('shows a wrong password and stays open; Cancel refuses the action', async () => {
    mockFetch((c) => (c.url === '/api/auth/step-up' ? json(401, { message: 'Wrong password' }) : json(403, STEP_UP)));
    render(<StepUpHost />);
    const done = api.setKillSwitch('p1', false);
    await waitFor(() => expect(dialog().open).toBe(true));
    fireEvent.change(password(), { target: { value: 'nope' } });
    await act(async () => { fireEvent.submit(password().closest('form')!); });
    expect(await screen.findByRole('alert', { hidden: true })).toHaveTextContent('Wrong password');
    expect(dialog().open).toBe(true);
    fireEvent.click(screen.getByRole('button', { name: 'Cancel', hidden: true }));
    await expect(done).rejects.toThrow('Nothing changed: the password prompt was closed.');
  });

  it('retries only once: a second step-up answer is an error, not a loop', async () => {
    const calls = mockFetch((c) => (c.url === '/api/auth/step-up' ? json(200, { ok: true }) : json(403, STEP_UP)));
    render(<StepUpHost />);
    const done = api.setKillSwitch('p1', false).catch((e: unknown) => e);
    await waitFor(() => expect(dialog().open).toBe(true));
    fireEvent.change(password(), { target: { value: 'correct horse' } });
    await act(async () => { fireEvent.submit(password().closest('form')!); });
    const err = await done;
    expect(err).toBeInstanceOf(ApiError);
    expect((err as ApiError).status).toBe(403);
    expect(calls.filter((c) => c.url.endsWith('/kill-switch'))).toHaveLength(2);
  });

  it('without the dialog mounted, the refusal reaches the caller unchanged', async () => {
    mockFetch(() => json(403, STEP_UP));
    await expect(api.setKillSwitch('p1', false)).rejects.toMatchObject({ status: 403 });
  });
});
