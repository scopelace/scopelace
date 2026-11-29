import { cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { QueryBar } from '../src/components/query-bar';
import { ApiError } from '../src/lib/api';

beforeEach(() => localStorage.clear());
afterEach(cleanup);

describe('QueryBar', () => {
  it('runs the typed query on Enter', () => {
    const onRun = vi.fn();
    render(<QueryBar programId="p" value="" onRun={onRun} error={null} summary={null} />);
    fireEvent.change(screen.getByRole('textbox', { name: 'Query' }), { target: { value: '  status:2xx  ' } });
    fireEvent.submit(screen.getByRole('textbox', { name: 'Query' }).closest('form')!);
    expect(onRun).toHaveBeenCalledWith('status:2xx');
  });

  it('points at the mistake under the query', () => {
    render(<QueryBar programId="p" value="status:2xx and" onRun={() => {}} error={new ApiError(400, 'The query ends too early', [], 14)} summary={null} />);
    expect(screen.getByLabelText('Where the query is wrong').textContent).toBe('status:2xx and\n              ^ The query ends too early');
  });

  it('saves queries per program and runs a saved one in one click', () => {
    const onRun = vi.fn();
    const { unmount } = render(<QueryBar programId="p" value="method=POST" onRun={onRun} error={null} summary="3 matches in 10 of 10 requests" />);
    expect(screen.getByText('3 matches in 10 of 10 requests')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Save' }));
    const saved = screen.getByLabelText('Saved queries');
    fireEvent.click(within(saved).getByRole('button', { name: 'method=POST' }));
    expect(onRun).toHaveBeenCalledWith('method=POST');
    unmount();
    // Another program has its own list.
    render(<QueryBar programId="other" value="" onRun={() => {}} error={null} summary={null} />);
    expect(screen.queryByLabelText('Saved queries')).toBeNull();
  });

  it('lists fields, operators and runnable examples', () => {
    const onRun = vi.fn();
    render(<QueryBar programId="p" value="" onRun={onRun} error={null} summary={null} />);
    fireEvent.click(screen.getByRole('button', { name: 'Fields' }));
    fireEvent.click(screen.getByRole('button', { name: 'method=POST not status>=400' }));
    expect(onRun).toHaveBeenCalledWith('method=POST not status>=400');
  });
});
