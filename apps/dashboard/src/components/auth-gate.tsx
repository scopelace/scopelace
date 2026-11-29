import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { ArrowRight, Eye, EyeOff, Lock, Monitor, Moon, Sun } from 'lucide-react';
import { createContext, type FormEvent, type ReactNode, useContext, useEffect, useId, useState } from 'react';
import { api, authApi, SIGNED_OUT_EVENT } from '../lib/api';
import { useTheme } from '../lib/theme';
import { ParticleMark } from './particle-mark';
import { MARK } from './mark-geometry';
import { StepUpHost } from './step-up';
import { cn } from './ui';

/**
 * Nothing in the app renders until the browser is signed in. The first visit
 * on a new install creates the owner account instead.
 */
export function AuthGate({ children }: { children: ReactNode }) {
  const qc = useQueryClient();
  const status = useQuery({ queryKey: ['auth'], queryFn: authApi.status, staleTime: 60_000 });

  useEffect(() => {
    const onSignedOut = () => {
      qc.setQueryData(['auth'], (s: unknown) => (s ? { ...(s as object), authenticated: false } : s));
    };
    window.addEventListener(SIGNED_OUT_EVENT, onSignedOut);
    return () => window.removeEventListener(SIGNED_OUT_EVENT, onSignedOut);
  }, [qc]);

  if (status.isPending) return <div className="h-full bg-base" aria-busy="true" />;
  if (status.isError) {
    return (
      <AuthFrame>
        <p className="text-sm text-bad">The ScopeLace API is not answering. Start it with <code className="font-mono">pnpm start</code> and reload.</p>
      </AuthFrame>
    );
  }
  if (status.data.setupRequired) return <AuthFrame><SetupForm /></AuthFrame>;
  if (!status.data.authenticated) return <AuthFrame><LoginForm /></AuthFrame>;
  return (
    <>
      {children}
      <StepUpHost />
    </>
  );
}

type Pulse = 'idle' | 'working' | 'granted' | 'denied';
const PulseContext = createContext<(p: Pulse) => void>(() => {});

/**
 * The ScopeLace mark, assembled once: the scope ring draws, the four sight
 * marks settle, the two threads weave across, the endpoints appear and the
 * accent point lands. Afterwards only a slow glow on the accent. A wrong
 * password nudges it; a right one lights the accent. With reduced motion it
 * simply appears.
 */
export function AnimatedMark({ className, pulse = 'idle' }: { className?: string; pulse?: Pulse }) {
  const id = useId();
  return (
    <svg viewBox="0 0 24 24" className={cn('sl-mark', className)} data-pulse={pulse} aria-hidden>
      <defs>
        <mask id={`${id}-weave`}>
          <rect width="24" height="24" fill="white" />
          <path d={MARK.over} fill="none" stroke="black" strokeWidth={MARK.gap} strokeLinecap="round" />
        </mask>
        <radialGradient id={`${id}-glow`}>
          <stop offset="0" stopColor="var(--color-accent)" stopOpacity="0.55" />
          <stop offset="1" stopColor="var(--color-accent)" stopOpacity="0" />
        </radialGradient>
      </defs>
      <g fill="none" stroke="currentColor" strokeLinecap="round">
        <circle className="sl-ring" pathLength={1} cx={MARK.ring.cx} cy={MARK.ring.cy} r={MARK.ring.r} strokeWidth={MARK.ring.width} transform={`rotate(-90 ${MARK.ring.cx} ${MARK.ring.cy})`} />
        <path className="sl-tick sl-tick-n" d="M12 .9V3.5" strokeWidth={MARK.ticks.width} />
        <path className="sl-tick sl-tick-e" d="M20.5 12H23.1" strokeWidth={MARK.ticks.width} />
        <path className="sl-tick sl-tick-s" d="M12 20.5V23.1" strokeWidth={MARK.ticks.width} />
        <path className="sl-tick sl-tick-w" d="M.9 12H3.5" strokeWidth={MARK.ticks.width} />
        <path className="sl-thread" pathLength={1} d={MARK.under} strokeWidth={MARK.thread} mask={`url(#${id}-weave)`} />
        <path className="sl-thread sl-thread-over" pathLength={1} d={MARK.over} strokeWidth={MARK.thread} />
      </g>
      <g className="sl-nodes" fill="currentColor">{MARK.nodes.map(([x, y]) => <circle key={`${x}-${y}`} cx={x} cy={y} r={MARK.node} />)}</g>
      <circle className="sl-halo" cx={MARK.accent.cx} cy={MARK.accent.cy} r={3.4} fill={`url(#${id}-glow)`} />
      <circle className="sl-diamond" cx={MARK.accent.cx} cy={MARK.accent.cy} r={MARK.accent.r} fill="var(--color-accent)" />
    </svg>
  );
}

const THEME_ICON = { dark: Moon, light: Sun, system: Monitor } as const;


function AuthFrame({ children }: { children: ReactNode }) {
  const theme = useTheme();
  const health = useQuery({ queryKey: ['health'], queryFn: api.health, retry: false });
  const ThemeIcon = THEME_ICON[theme.pref];
  const [pulse, setPulse] = useState<Pulse>('idle');
  useEffect(() => {
    if (pulse !== 'denied') return;
    const t = setTimeout(() => setPulse('idle'), 700);
    return () => clearTimeout(t);
  }, [pulse]);
  const online = health.isSuccess;
  const version = (health.data as { version?: string } | undefined)?.version;
  return (
    <PulseContext.Provider value={setPulse}>
      {/* One centred column on a background that fills the window: the mark and name, then the form, then the status. Fits a phone without scrolling sideways. */}
      <div className="sl-aurora relative flex min-h-dvh flex-col bg-base">
        <div className="sl-dots pointer-events-none absolute inset-0" aria-hidden />
        <div className="relative flex justify-end px-4 pt-4 sm:px-6">
          <button
            type="button"
            onClick={theme.cycle}
            className="inline-flex items-center gap-1.5 rounded-md px-2 py-1 text-sm text-dim hover:bg-raised hover:text-ink"
            aria-label={`Theme: ${theme.pref}. Change theme`}
          >
            <ThemeIcon className="h-4 w-4" aria-hidden />
            <span className="capitalize">{theme.pref}</span>
          </button>
        </div>
        <main className="relative flex flex-1 flex-col items-center justify-center px-4 pb-8 sm:px-6 [@media(max-height:800px)]:pb-3">
          <div className="flex flex-col items-center text-center">
            {/* The mark, as a cloud of points: it assembles, scans while the password is checked, shakes when it is wrong and flashes when it is right. */}
            <ParticleMark state={pulse} className="w-[min(9rem,36vw,15svh)]" />
            <h2 className="sl-rise mt-4 text-3xl font-semibold tracking-[0.08em] text-ink [@media(max-height:800px)]:mt-2 [@media(max-height:800px)]:text-2xl" style={{ animationDelay: '1.4s' }}>
              SCOPE<span className="text-accent">LACE</span>
            </h2>
            <p className="sl-rise mt-2 flex items-center gap-3 font-mono text-[11px] tracking-[0.3em] text-dim uppercase [@media(max-height:800px)]:hidden" style={{ animationDelay: '1.55s' }}>
              <span className="h-px w-8 bg-line-hot" aria-hidden /> Research workbench <span className="h-px w-8 bg-line-hot" aria-hidden />
            </p>
          </div>
          <div className="sl-rise mt-6 w-full max-w-sm [@media(max-height:800px)]:mt-3" style={{ animationDelay: '0.2s' }} data-pulse={pulse}>{children}</div>
          <div className="mt-6 flex items-center gap-2.5 font-mono text-[11px] tracking-[0.18em] text-faint uppercase [@media(max-height:800px)]:mt-3">
            <span className={cn('h-2 w-2 rounded-full', online ? 'bg-good' : 'bg-bad')} aria-hidden />
            {online ? 'API online' : 'API offline'}
            {version && <span>· v{version}</span>}<span>· local only</span>
          </div>
        </main>
      </div>
    </PulseContext.Provider>
  );
}

function Card({ step = '01 / PASSWORD', title, subtitle, children }: { step?: string; title: string; subtitle: string; children: ReactNode }) {
  const [n, label] = step.split(' / ');
  return (
    <section aria-label={title} className="sl-card relative border border-line-hot bg-panel transition-colors duration-500">
      {(['top-left', 'top-right', 'bottom-left', 'bottom-right'] as const).map((c) => <span key={c} className={`sl-bracket sl-bracket-${c}`} aria-hidden />)}
      <header className="flex h-11 items-center justify-between gap-4 border-b border-line bg-base/60 px-5 font-mono text-[11px] tracking-[0.2em] uppercase">
        <span className="flex items-center gap-2.5 text-ink"><span className="sl-status h-1.5 w-1.5 bg-accent" aria-hidden /> Authentication</span>
        <span className="text-dim"><span className="text-accent">{n}</span> / {label}</span>
      </header>
      <div className="px-6 py-7 sm:px-8 [@media(max-height:800px)]:py-4">
        <h1 className="text-2xl font-semibold tracking-[0.12em] text-ink uppercase">{title}</h1>
        {subtitle && <p className="mt-1.5 text-sm text-dim">{subtitle}</p>}
        {children}
      </div>
      <footer className="flex items-center gap-2 border-t border-line px-5 py-3 font-mono text-[11px] tracking-[0.18em] text-faint uppercase">
        <Lock className="h-3.5 w-3.5" aria-hidden /> Local access only · 127.0.0.1
      </footer>
    </section>
  );
}

function Field({
  n,
  label,
  type = 'text',
  value,
  onChange,
  autoComplete,
  autoFocus,
}: {
  n?: string;
  label: string;
  type?: 'text' | 'password';
  value: string;
  onChange: (v: string) => void;
  autoComplete: string;
  autoFocus?: boolean;
}) {
  const id = useId();
  const [shown, setShown] = useState(false);
  const [caps, setCaps] = useState(false);
  const secret = type === 'password';
  return (
    <div className="mt-6 [@media(max-height:800px)]:mt-3">
      <label htmlFor={id} className="flex items-center gap-2.5 font-mono text-[11px] tracking-[0.2em] text-dim uppercase">
        {n && <span className="text-accent">{n}</span>}
        <span>{label}</span>
        <span className="h-px flex-1 bg-line" aria-hidden />
      </label>
      <div className="group relative mt-2.5">
        <span className="pointer-events-none absolute inset-y-0 left-0 w-0.5 bg-line-hot transition-colors duration-200 group-focus-within:bg-accent" aria-hidden />
        <span className="pointer-events-none absolute top-1/2 left-3.5 -translate-y-1/2 font-mono text-sm text-accent" aria-hidden>›</span>
        <input
          id={id}
          type={secret && !shown ? 'password' : 'text'}
          value={value}
          onChange={(e) => onChange(e.target.value)}
          {...(secret && { onKeyUp: (e: React.KeyboardEvent) => setCaps(e.getModifierState('CapsLock')), onKeyDown: (e: React.KeyboardEvent) => setCaps(e.getModifierState('CapsLock')), onBlur: () => setCaps(false) })}
          autoComplete={autoComplete}
          autoFocus={autoFocus}
          spellCheck={false}
          autoCapitalize="off"
          aria-label={label}
          className={cn('h-12 w-full border border-line bg-raised pl-8 font-mono text-sm text-ink outline-none transition-colors placeholder:text-faint/70 focus:border-accent/50', secret && 'pr-11')}
        />
        {secret && (
          <button type="button" onClick={() => setShown(!shown)} className="absolute inset-y-0 right-0 px-3 text-dim hover:text-ink" aria-label={shown ? 'Hide password' : 'Show password'}>
            {shown ? <EyeOff className="h-4 w-4" /> : <Eye className="h-4 w-4" />}
          </button>
        )}
      </div>
      {caps && <p role="status" className="mt-1.5 font-mono text-[11px] tracking-wider text-warn">CAPS LOCK IS ON</p>}
    </div>
  );
}

function Submit({ label, pending }: { label: string; pending: boolean }) {
  return (
    <button
      type="submit"
      disabled={pending}
      className="mt-9 flex h-12 w-full items-center justify-between gap-2 border border-accent/70 bg-accent/10 px-5 font-mono text-sm font-semibold tracking-[0.2em] text-accent uppercase transition hover:bg-accent/20 disabled:opacity-80"
    >
      <span>{pending ? 'Checking…' : label}</span>
      {pending ? <span className="sl-spinner h-4 w-4 rounded-full border-2 border-accent/40 border-t-accent" aria-hidden /> : <ArrowRight className="h-4 w-4" aria-hidden />}
    </button>
  );
}

function FormError({ error }: { error: unknown }) {
  if (!error) return null;
  return (
    <p role="alert" className="sl-rise mt-4 rounded-lg border border-bad/40 bg-bad/10 px-3 py-2 text-sm text-bad">
      {(error as Error).message}
    </p>
  );
}

function LoginForm() {
  const qc = useQueryClient();
  const setPulse = useContext(PulseContext);
  const [username, setUsername] = useState('');
  const [password, setPassword] = useState('');
  const login = useMutation({
    mutationFn: () => authApi.login(username.trim(), password),
    onMutate: () => setPulse('working'),
    onError: () => setPulse('denied'),
    onSuccess: async () => {
      setPulse('granted');
      setPassword('');
      // Let the granted pulse show for a moment before the app replaces this screen.
      await new Promise((r) => setTimeout(r, 450));
      await qc.invalidateQueries();
    },
  });
  const submit = (e: FormEvent) => {
    e.preventDefault();
    login.mutate();
  };
  return (
    <Card step="01 / PASSWORD" title="Sign in" subtitle="">
      <form onSubmit={submit} noValidate>
        <Field n="01" label="Username" value={username} onChange={setUsername} autoComplete="username" autoFocus />
        <Field n="02" label="Password" type="password" value={password} onChange={setPassword} autoComplete="current-password" />
        <FormError error={login.error} />
        <Submit label="Sign in" pending={login.isPending} />
      </form>
      <details className="mt-6 border-l-2 border-line-hot pl-5 text-sm text-dim [@media(max-height:800px)]:mt-3">
        <summary className="cursor-pointer list-none font-mono text-[11px] tracking-[0.2em] uppercase hover:text-ink [&::-webkit-details-marker]:hidden">Can&apos;t sign in? <span aria-hidden>+</span></summary>
        <p className="mt-2">
          After five wrong passwords the account locks for 15 minutes. Forgotten the password? On this computer, run{' '}
          <code className="font-mono text-ink">pnpm auth:reset --yes</code> in the ScopeLace folder, then create a new account. Your programs and data are kept.
        </p>
      </details>
    </Card>
  );
}

function SetupForm() {
  const qc = useQueryClient();
  const setPulse = useContext(PulseContext);
  const [username, setUsername] = useState('');
  const [password, setPassword] = useState('');
  const [confirm, setConfirm] = useState('');
  const [mismatch, setMismatch] = useState(false);
  const setup = useMutation({
    mutationFn: () => authApi.setup(username.trim(), password),
    onMutate: () => setPulse('working'),
    onError: () => setPulse('denied'),
    onSuccess: async () => {
      setPulse('granted');
      setPassword('');
      setConfirm('');
      await qc.invalidateQueries();
    },
  });
  const submit = (e: FormEvent) => {
    e.preventDefault();
    if (password !== confirm) return setMismatch(true);
    setMismatch(false);
    setup.mutate();
  };
  return (
    <Card step="00 / FIRST RUN" title="Create your account" subtitle="This install has no account yet. Create the one you will sign in with.">
      <form onSubmit={submit} noValidate>
        <Field n="01" label="Username" value={username} onChange={setUsername} autoComplete="username" autoFocus />
        <Field n="02" label="Password" type="password" value={password} onChange={setPassword} autoComplete="new-password" />
        <Field n="03" label="Confirm password" type="password" value={confirm} onChange={setConfirm} autoComplete="new-password" />
        <p className="mt-3 text-xs text-faint">At least 12 characters. A few unrelated words make a strong, memorable password.</p>
        <FormError error={mismatch ? new Error('The two passwords do not match') : setup.error} />
        <Submit label="Create account" pending={setup.isPending} />
      </form>
    </Card>
  );
}
