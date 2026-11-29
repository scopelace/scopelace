import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { MemoryRouter, Route, Routes, useLocation } from 'react-router';
import { afterEach, beforeAll, describe, expect, it } from 'vitest';
import { GetStarted } from '../src/components/get-started';
import { Shortcuts } from '../src/components/shortcuts';
import { StepUpHost } from '../src/components/step-up';

beforeAll(() => {
  HTMLDialogElement.prototype.showModal ??= function (this: HTMLDialogElement) { this.open = true; };
  HTMLDialogElement.prototype.close ??= function (this: HTMLDialogElement) { this.open = false; };
});
afterEach(cleanup);

function Where() {
  return <output aria-label="path">{useLocation().pathname}</output>;
}

function mount() {
  render(
    <MemoryRouter initialEntries={['/p/shop/overview']}>
      <Routes><Route path="*" element={<><Shortcuts programId="shop" /><Where /><input aria-label="field" /></>} /></Routes>
    </MemoryRouter>,
  );
}

describe('keyboard shortcuts', () => {
  it('g then a letter goes to that page of the program', () => {
    mount();
    fireEvent.keyDown(window, { key: 'g' });
    fireEvent.keyDown(window, { key: 'm' });
    expect(screen.getByLabelText('path')).toHaveTextContent('/p/shop/map');
    fireEvent.keyDown(window, { key: 'g' });
    fireEvent.keyDown(window, { key: 'f' });
    expect(screen.getByLabelText('path')).toHaveTextContent('/p/shop/findings');
  });

  it('never fires while typing in a field', () => {
    mount();
    const field = screen.getByLabelText('field');
    fireEvent.keyDown(field, { key: 'g' });
    fireEvent.keyDown(field, { key: 'm' });
    expect(screen.getByLabelText('path')).toHaveTextContent('/p/shop/overview');
  });

  it('? opens the list of shortcuts', () => {
    mount();
    const d = document.querySelector<HTMLDialogElement>('dialog[aria-label="Keyboard shortcuts"]')!;
    expect(d.open).toBe(false);
    fireEvent.keyDown(window, { key: '?' });
    expect(d.open).toBe(true);
    expect(screen.getByText('g m')).toBeInTheDocument();
  });
});

describe('get started', () => {
  it('offers the three ways traffic comes in, for this program', () => {
    render(<MemoryRouter initialEntries={['/p/shop/map']}><Routes><Route path="/p/:programId/*" element={<GetStarted />} /></Routes></MemoryRouter>);
    expect(screen.getByRole('link', { name: /Import a file/ })).toHaveAttribute('href', '/p/shop/import');
    expect(screen.getByRole('link', { name: /Connect your proxy/ })).toHaveAttribute('href', '/p/shop/import#live');
    expect(screen.getByRole('link', { name: /Load a demo lab/ })).toHaveAttribute('href', '/new');
  });
});

describe('Caps Lock', () => {
  it('warns in the step-up password field, and stops when it is off', () => {
    render(<StepUpHost />);
    const input = screen.getByLabelText('Password');
    fireEvent.keyDown(input, { key: 'A', modifierCapsLock: true });
    expect(screen.getByText('Caps Lock is on.')).toBeInTheDocument();
    fireEvent.keyUp(input, { key: 'CapsLock', modifierCapsLock: false });
    expect(screen.queryByText('Caps Lock is on.')).toBeNull();
  });
});
