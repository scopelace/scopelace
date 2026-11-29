import { Check, Monitor, Moon, RotateCcw, Sun } from 'lucide-react';
import { ACCENTS, type AccentId, contrast, looksLikeStatus, SURFACES, type SurfaceId, useAppearance, variantsFor } from '../lib/appearance';
import { useTheme } from '../lib/theme';
import { Button, cn, Method, Panel } from './ui';

/** Colours, background, density and motion, applied live and kept in this browser. */
export function AppearancePanel() {
  const { appearance: a, update, reset } = useAppearance();
  const theme = useTheme();
  const customDark = variantsFor(a.custom).dark.accent;
  const weak = a.accent === 'custom' && contrast(a.custom, '#10141a') < 3;
  const opt = (on: boolean) => cn('rounded-md border px-3 py-1.5 text-sm', on ? 'border-accent bg-accent/10 text-ink' : 'border-line text-dim hover:text-ink');
  const ThemeIcon = { dark: Moon, light: Sun, system: Monitor }[theme.pref];

  return (
    <Panel title="Appearance" action={<Button className="px-2 py-1 text-xs" onClick={reset}><RotateCcw className="h-3.5 w-3.5" aria-hidden /> Default</Button>}>
      <div className="grid gap-6 sm:grid-cols-[minmax(0,1fr)_16rem] xl:grid-cols-1 2xl:grid-cols-[minmax(0,1fr)_16rem]">
        <div className="space-y-5">
          <section>
            <div className="mb-2 text-xs font-medium uppercase tracking-wider text-dim">Theme</div>
            <button type="button" onClick={theme.cycle} className={opt(true)} aria-label={`Theme: ${theme.pref}. Change theme`}>
              <span className="inline-flex items-center gap-2"><ThemeIcon className="h-4 w-4" aria-hidden /><span className="capitalize">{theme.pref}</span><span className="text-xs text-faint">(click to change)</span></span>
            </button>
          </section>

          <section>
            <div className="mb-2 text-xs font-medium uppercase tracking-wider text-dim">Accent colour <span className="normal-case tracking-normal text-faint">buttons, links, highlights, graphs</span></div>
            <div className="flex flex-wrap items-center gap-2" role="radiogroup" aria-label="Accent colour">
              {(Object.keys(ACCENTS) as Exclude<AccentId, 'custom'>[]).map((id) => (
                <button key={id} type="button" role="radio" aria-checked={a.accent === id} aria-label={ACCENTS[id].label} title={ACCENTS[id].label} onClick={() => update({ accent: id })}
                  className={cn('grid h-9 w-9 place-items-center rounded-full border-2', a.accent === id ? 'border-ink' : 'border-transparent')}
                  style={{ background: ACCENTS[id].dark.accent }}>
                  {a.accent === id && <Check className="h-4 w-4" style={{ color: ACCENTS[id].dark.on }} aria-hidden />}
                </button>
              ))}
              <label className={cn('ml-1 inline-flex items-center gap-2 rounded-full border-2 py-1 pr-3 pl-1 text-sm', a.accent === 'custom' ? 'border-ink' : 'border-line')} title="Pick any colour">
                <input type="color" value={a.custom} onChange={(e) => update({ accent: 'custom', custom: e.target.value })} aria-label="Custom accent colour" className="h-7 w-7 cursor-pointer rounded-full border-0 bg-transparent" />
                Your colour
              </label>
            </div>
            {a.accent === 'custom' && (
              <p className="mt-2 text-xs text-dim">
                Used as <span className="font-mono" style={{ color: customDark }}>{customDark}</span> in dark mode and <span className="font-mono">{variantsFor(a.custom).light.accent}</span> in light mode, adjusted so text stays readable.
                {weak && <span className="text-warn"> Your colour is dark for a dark background, so it is brightened.</span>}
                {looksLikeStatus(a.custom) && <span className="text-warn"> It looks like the {looksLikeStatus(a.custom)} colour, so buttons and links may read as {looksLikeStatus(a.custom) === 'success' ? 'confirmations' : 'alerts'}.</span>}
              </p>
            )}
          </section>

          <section>
            <div className="mb-2 text-xs font-medium uppercase tracking-wider text-dim">Background <span className="normal-case tracking-normal text-faint">dark mode</span></div>
            <div className="flex flex-wrap gap-2" role="radiogroup" aria-label="Background tone">
              {(Object.keys(SURFACES) as SurfaceId[]).map((id) => (
                <button key={id} type="button" role="radio" aria-checked={a.surface === id} onClick={() => update({ surface: id })} className={opt(a.surface === id)}>
                  <span className="inline-flex items-center gap-2">
                    <span className="flex overflow-hidden rounded-sm border border-line" aria-hidden>
                      {[SURFACES[id].base, SURFACES[id].panel, SURFACES[id].raised].map((c) => <span key={c} className="h-4 w-3" style={{ background: c }} />)}
                    </span>
                    {SURFACES[id].label}
                  </span>
                </button>
              ))}
            </div>
          </section>

          <section className="flex flex-wrap gap-8">
            <div>
              <div className="mb-2 text-xs font-medium uppercase tracking-wider text-dim">Density</div>
              <div className="flex gap-2" role="radiogroup" aria-label="Density">
                <button type="button" role="radio" aria-checked={a.density === 'comfortable'} onClick={() => update({ density: 'comfortable' })} className={opt(a.density === 'comfortable')}>Comfortable</button>
                <button type="button" role="radio" aria-checked={a.density === 'compact'} onClick={() => update({ density: 'compact' })} className={opt(a.density === 'compact')}>Compact</button>
              </div>
            </div>
            <div>
              <div className="mb-2 text-xs font-medium uppercase tracking-wider text-dim">Motion</div>
              <div className="flex gap-2" role="radiogroup" aria-label="Motion">
                <button type="button" role="radio" aria-checked={a.motion === 'full'} onClick={() => update({ motion: 'full' })} className={opt(a.motion === 'full')}>Animations on</button>
                <button type="button" role="radio" aria-checked={a.motion === 'reduced'} onClick={() => update({ motion: 'reduced' })} className={opt(a.motion === 'reduced')}>Reduced</button>
              </div>
            </div>
          </section>
          <section className="flex flex-wrap gap-8">
            <div>
              <div className="mb-2 text-xs font-medium uppercase tracking-wider text-dim">Text size</div>
              <div className="flex gap-2" role="radiogroup" aria-label="Text size">
                {([['normal', 'Normal'], ['large', 'Large'], ['larger', 'Larger']] as const).map(([v, l]) => (
                  <button key={v} type="button" role="radio" aria-checked={a.scale === v} onClick={() => update({ scale: v })} className={opt(a.scale === v)}>{l}</button>
                ))}
              </div>
              <p className="mt-1 text-xs text-faint">Everything grows, not only text: for big screens and reading from a distance.</p>
            </div>
            <div>
              <div className="mb-2 text-xs font-medium uppercase tracking-wider text-dim">Status colours</div>
              <div className="flex gap-2" role="radiogroup" aria-label="Status colours">
                <button type="button" role="radio" aria-checked={a.palette === 'standard'} onClick={() => update({ palette: 'standard' })} className={opt(a.palette === 'standard')}>
                  <span className="inline-flex items-center gap-1.5">{['#5fca8e', '#e2b55c', '#f07a72'].map((c) => <span key={c} className="h-2.5 w-2.5 rounded-full" style={{ background: c }} aria-hidden />)} Standard</span>
                </button>
                <button type="button" role="radio" aria-checked={a.palette === 'cvd'} onClick={() => update({ palette: 'cvd' })} className={opt(a.palette === 'cvd')}>
                  <span className="inline-flex items-center gap-1.5">{['#2f8fd6', '#e09a1a', '#d46fa8'].map((c) => <span key={c} className="h-2.5 w-2.5 rounded-full" style={{ background: c }} aria-hidden />)} Colour-blind safe</span>
                </button>
              </div>
              <p className="mt-1 text-xs text-faint">Success, warning and error in colours most colour-blind readers can tell apart.</p>
            </div>
          </section>
          <p className="text-xs text-faint">Kept in this browser only. Your system's "reduce motion" setting is always respected.</p>
        </div>

        <div className="hud pointer-events-none space-y-3 p-4 select-none" aria-label="Sample of your choices">
          <div className="eyebrow">How it looks</div>
          <p className="text-xs text-faint">A sample that changes as you pick a colour, background or size. Nothing here is clickable.</p>
          <div className="flex flex-wrap gap-2" aria-hidden>
            <Button tone="primary" tabIndex={-1}>Primary button</Button>
            <Button tabIndex={-1}>Secondary button</Button>
          </div>
          <div className="flex items-center gap-2 text-sm"><Method m="GET" /><span className="font-mono text-xs">/api/orders/{'{id}'}</span><span className="ml-auto rounded-full bg-accent/15 px-1.5 font-mono text-[10px] text-accent">3</span></div>
          <div className="graph-card rounded-md border border-accent p-2 text-xs shadow-[0_0_0_4px_color-mix(in_oklab,var(--color-accent)_16%,transparent)]">Selected graph card</div>
          <div className="h-1.5 overflow-hidden rounded-full bg-raised"><div className="h-full w-2/3 bg-accent" /></div>
          <div className="flex flex-wrap gap-3 text-xs"><span className="text-good">● tested</span><span className="text-warn">● warning</span><span className="text-bad">● error</span></div>
          <span className="text-sm text-accent underline">A link</span>
        </div>
      </div>
    </Panel>
  );
}
