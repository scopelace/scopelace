import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import { Navigate, useNavigate } from 'react-router';
import { StartFrame } from '../components/start-frame';
import { LabPicker } from '../components/lab-picker';
import { SetupWizard } from '../components/setup-wizard';
import { StartChoices } from '../components/start-choices';
import { Button, ErrorNote, Panel } from '../components/ui';
import { api } from '../lib/api';
import { landingFor } from '../lib/last-program';

/** First screen: pick a program, or create one from a scope file. */
export function Welcome({ forceNew = false }: { forceNew?: boolean }) {
  const programs = useQuery({ queryKey: ['programs'], queryFn: api.programs });
  const qc = useQueryClient();
  const navigate = useNavigate();
  const [text, setText] = useState('');
  const create = useMutation({
    mutationFn: async () => {
      const source = (text.charCodeAt(0) === 0xfeff ? text.slice(1) : text).trim();
      if (!source.startsWith('{')) {
        throw new Error(
          source.includes('/') && !source.includes('\n')
            ? 'That looks like a file path. Use "Load a file" to pick it, or paste the file\'s contents.'
            : 'A scope file is a JSON object and starts with "{".',
        );
      }
      if (/[“”‘’]/.test(source)) {
        throw new Error('The text has curly “smart” quotes. Copy it from the file itself, or use "Load a file".');
      }
      let parsed: unknown;
      try {
        parsed = JSON.parse(source);
      } catch (e) {
        throw new Error(`The scope file is not valid JSON: ${e instanceof Error ? e.message : String(e)}`, {
          cause: e,
        });
      }
      return api.createProgram(parsed);
    },
    onSuccess: async (p) => {
      await qc.invalidateQueries({ queryKey: ['programs'] });
      navigate(`/p/${p.id}/overview`);
    },
  });

  // Signed in with programs: straight into the app, where you left off.
  if (!forceNew && programs.data && programs.data.length > 0) {
    return <Navigate to={landingFor(programs.data)} replace />;
  }

  return (
    <StartFrame step={1} hasPrograms={Boolean(programs.data?.length)}>
    <div className="mx-auto max-w-2xl px-6 py-12">
      <h1 className="text-2xl font-semibold">Welcome to ScopeLace</h1>
      <p className="mt-2 text-sm text-dim">
        Everything starts from a program: the targets you are authorized to test. Traffic outside them is refused
        before it is stored. Try a demo lab to see it working in a minute, or set up your own.
      </p>
      {/* One line on where it fits; the rail on the left already shows the steps. */}
      <ol aria-label="Where ScopeLace fits" className="mt-3 flex flex-wrap items-center gap-x-1.5 gap-y-1 text-xs text-dim">
        {['Traffic from your proxy, browser or a file', 'ScopeLace maps and ranks it, locally', 'You test from your own tools: ScopeLace never sends requests', 'Defects, retest and report'].map((t, i) => (
          <li key={t} className="flex items-center gap-1.5">
            {i > 0 && <span aria-hidden className="text-faint">→</span>}
            <span>{t}</span>
          </li>
        ))}
      </ol>
      {/* Value in the first minute: the sample is one click, before any setup. */}
      <StartChoices />
      <LabPicker />
      <div id="set-up" className="scroll-mt-4">
        <Panel title="Set up a program" className="mt-6">
          <SetupWizard />
        </Panel>
      </div>
      <details className="mt-6 rounded-xl border border-line bg-panel px-5 py-4">
        <summary className="cursor-pointer text-sm font-medium text-ink">Or load a scope file you already have</summary>
        <label className="mt-4 block text-sm text-dim">
          Load a file
          <input
            type="file"
            accept=".json,application/json"
            className="mt-1 block w-full text-sm text-dim file:mr-3 file:rounded-lg file:border file:border-line file:bg-raised file:px-3 file:py-1.5 file:text-ink"
            onChange={async (e) => {
              const f = e.target.files?.[0];
              if (f) setText(await f.text());
            }}
          />
        </label>
        <label className="mt-4 block text-sm text-dim">
          …or paste it
          <textarea
            value={text}
            onChange={(e) => setText(e.target.value)}
            rows={10}
            spellCheck={false}
            className="mt-1 w-full rounded-lg border border-line bg-raised p-3 font-mono text-xs text-ink"
            placeholder='{ "schemaVersion": 1, "id": "shoplab-local", ... }'
          />
        </label>
        <p className="mt-2 text-xs text-faint">Example: examples/scopes/shoplab.scope.json in the repository.</p>
        <div className="mt-4 flex items-center gap-3">
          <Button tone="primary" disabled={!text.trim() || create.isPending} onClick={() => create.mutate()}>
            Create program
          </Button>
        </div>
        <div className="mt-3">
          <ErrorNote error={create.error} />
        </div>
      </details>
    </div>
    </StartFrame>
  );
}
