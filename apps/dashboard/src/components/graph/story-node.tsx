import { Handle, type Node, type NodeProps, Position } from '@xyflow/react';
import { BadgeCheck, CircleSlash, Flag, FlagOff, Lightbulb, Route, type LucideIcon } from 'lucide-react';
import { cn, METHOD_COLOR } from '../ui';

/*
 * A taller card for maps that tell a story from left to right (the goal map):
 * what it is on top, the text on up to two lines, and where it stands at the
 * bottom, like an index card on a wall.
 */

export type StoryKind = 'goal' | 'met' | 'dropped' | 'endpoint' | 'idea' | 'confirmed' | 'ruled-out';
export const STORY_W = 250;
export const STORY_H = 104;

export const STORY_KIND: Record<StoryKind, { label: string; color: string; icon: LucideIcon }> = {
  goal: { label: 'Goal', color: 'var(--color-accent)', icon: Flag },
  met: { label: 'Goal · met', color: 'var(--color-good)', icon: Flag },
  dropped: { label: 'Goal · dropped', color: 'var(--color-faint)', icon: FlagOff },
  endpoint: { label: 'Endpoint', color: 'var(--color-info)', icon: Route },
  idea: { label: 'Idea to check', color: 'var(--color-violet)', icon: Lightbulb },
  confirmed: { label: 'Confirmed', color: 'var(--color-bad)', icon: BadgeCheck },
  'ruled-out': { label: 'Ruled out', color: 'var(--color-faint)', icon: CircleSlash },
};

export type StoryData = {
  kind: StoryKind;
  /** Overrides the kind's label (QA: "Defect"). */
  label?: string | undefined;
  title: string;
  method?: string | undefined;
  detail?: string | undefined;
  chip?: { text: string; tone: 'good' | 'warn' | 'bad' | 'dim' | 'accent' } | undefined;
  /** Shown top right, e.g. "TC-4" or "#12". */
  ref?: string | undefined;
  /** Filled bar, 0–1, for goals. */
  progress?: number | undefined;
};
export type StoryNode = Node<StoryData, 'story'>;

const CHIP: Record<NonNullable<StoryData['chip']>['tone'], string> = {
  good: 'border-good/50 bg-good/10 text-good',
  warn: 'border-warn/50 bg-warn/10 text-warn',
  bad: 'border-bad/50 bg-bad/10 text-bad',
  dim: 'border-line bg-raised text-dim',
  accent: 'border-accent/50 bg-accent/10 text-accent',
};

export function StoryNodeView({ data }: NodeProps<StoryNode>) {
  const k = STORY_KIND[data.kind];
  const Icon = k.icon;
  return (
    <div className="graph-card flex flex-col overflow-hidden rounded-lg border border-line text-left shadow-sm" style={{ width: STORY_W, height: STORY_H }}>
      <Handle type="target" position={Position.Left} />
      <div className="flex items-center gap-1.5 px-2.5 pt-2 text-[11px] font-medium" style={{ color: k.color }}>
        <span className="grid h-5 w-5 place-items-center rounded" style={{ background: `color-mix(in oklab, ${k.color} 14%, transparent)` }}><Icon className="h-3 w-3" aria-hidden /></span>
        {data.label ?? k.label}
        {data.ref && <span className="ml-auto font-mono text-[10px] text-faint">{data.ref}</span>}
      </div>
      <div className={cn('lod-title mt-1 line-clamp-2 px-2.5 text-[12.5px] font-medium leading-snug text-ink', data.method && 'break-all font-mono text-[11.5px]')}>
        {data.method && <span className="mr-1 font-semibold" style={{ color: METHOD_COLOR[data.method] ?? k.color }}>{data.method}</span>}
        {data.title}
      </div>
      <div className="lod-detail mt-auto flex items-center gap-1.5 px-2.5 pb-2">
        {data.chip && <span className={cn('shrink-0 rounded border px-1.5 text-[10px] font-medium', CHIP[data.chip.tone])}>{data.chip.text}</span>}
        {data.detail && <span className="min-w-0 truncate text-[10.5px] text-dim">{data.detail}</span>}
      </div>
      {data.progress !== undefined && (
        <div className="h-1 w-full bg-raised" aria-hidden><div className="h-full" style={{ width: `${Math.round(data.progress * 100)}%`, background: k.color }} /></div>
      )}
      <Handle type="source" position={Position.Right} />
    </div>
  );
}

export const storyNodeTypes = { story: StoryNodeView };
