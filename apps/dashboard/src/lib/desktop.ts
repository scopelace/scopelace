import type { LiveEvent } from './live';

/*
 * Desktop notifications through the browser's own Notification API. Nothing
 * leaves the machine: the operating system shows a banner. Off until the user
 * turns it on in Settings, and stored per browser.
 */

const KEY = 'scopelace.desktop-notifications';
const LEVELS = ['info', 'success', 'warning', 'error'];

export function desktopSupported(): boolean {
  return typeof window !== 'undefined' && 'Notification' in window;
}

export function desktopEnabled(): boolean {
  try {
    return desktopSupported() && localStorage.getItem(KEY) === 'on' && Notification.permission === 'granted';
  } catch {
    return false;
  }
}

export async function setDesktopEnabled(on: boolean): Promise<boolean> {
  if (!desktopSupported()) return false;
  if (on && Notification.permission !== 'granted') {
    const p = await Notification.requestPermission();
    if (p !== 'granted') return false;
  }
  try {
    localStorage.setItem(KEY, on ? 'on' : 'off');
  } catch {
    // Storage blocked: the setting lasts for this tab only.
  }
  return on;
}

/** Shows a banner for warnings and errors, and for anything while the tab is in the background. */
export function showDesktopNotification(e: LiveEvent): void {
  if (!desktopEnabled()) return;
  const level = String(e.data?.['level'] ?? 'info');
  if (!document.hidden && LEVELS.indexOf(level) < 2) return;
  const n = new Notification('ScopeLace', { body: String(e.data?.['title'] ?? ''), tag: String(e.data?.['id'] ?? ''), silent: level === 'info' });
  const link = e.data?.['link'];
  n.onclick = () => {
    window.focus();
    if (typeof link === 'string' && link.startsWith('/')) window.location.assign(link);
    n.close();
  };
}

/**
 * A banner right now, to see that the whole path works: the browser's permission and the
 * operating system's own notification settings. Returns what to tell the person.
 */
export async function showTestNotification(): Promise<{ ok: boolean; text: string }> {
  if (!desktopSupported()) return { ok: false, text: 'This browser cannot show desktop notifications.' };
  if (Notification.permission === 'denied') return { ok: false, text: 'This browser blocks notifications from ScopeLace. Allow them in the browser’s site settings for 127.0.0.1, then try again.' };
  if (Notification.permission !== 'granted' && (await Notification.requestPermission()) !== 'granted') return { ok: false, text: 'Notifications were not allowed in the browser.' };
  new Notification('ScopeLace', { body: 'Test: desktop notifications reach this computer.', tag: 'scopelace-test' });
  const mac = /Mac/i.test(navigator.platform || navigator.userAgent);
  return {
    ok: true,
    text: `Sent. No banner? ${mac ? 'In System Settings → Notifications, allow this browser (Safari, Chrome or Firefox) and check that Focus is off.' : 'Check that your system allows notifications from this browser and that do-not-disturb is off.'}`,
  };
}
