import { Handle, type Node, type NodeProps, Position } from '@xyflow/react';
import { BadgeCheck, Bug, CircleSlash, Crosshair, Flag, FlagOff, FolderTree, Globe, Layers, Lightbulb, Lock, Plug, Server, ShieldAlert, Waypoints, type LucideIcon } from 'lucide-react';
import { cn, METHOD_COLOR } from '../ui';
import { type CardMarks, CardMarksView, GlanceView, marksStyle } from './insight';
import { NODE_H, NODE_W } from './layout';

export type CardTone = 'program' | 'host' | 'segment' | 'endpoint' | 'locked' | 'hub' | 'focus' | 'leaf' | 'lead' | 'finding' | 'confirmed' | 'domain' | 'service' | 'stack' | 'tls' | 'goal' | 'met' | 'dropped' | 'ruled-out';

export type CardData = {
  title: string;
  subtitle?: string | undefined;
  method?: string | undefined;
  tone: CardTone;
  badge?: string | undefined;
  marks?: CardMarks | undefined;
  /** Card width; defaults to NODE_W. */
  width?: number | undefined;
  /** Extra text the graph search matches, such as the whole path behind a shortened title. */
  search?: string | undefined;
};
export type CardNode = Node<CardData, 'card'>;

/** Stripe colour and icon per kind of node; endpoints take their method's colour. */
const KIND: Record<CardTone, { color: string; icon?: LucideIcon }> = {
  program: { color: 'var(--color-accent)', icon: Crosshair },
  host: { color: 'var(--color-steel)', icon: Server },
  segment: { color: 'var(--color-faint)', icon: FolderTree },
  endpoint: { color: 'var(--color-info)' },
  locked: { color: 'var(--color-faint)', icon: Lock },
  hub: { color: 'var(--color-violet)', icon: Waypoints },
  focus: { color: 'var(--color-accent)' },
  leaf: { color: 'var(--color-faint)' },
  lead: { color: 'var(--color-warn)', icon: Lightbulb },
  finding: { color: 'var(--color-rose)', icon: Bug },
  confirmed: { color: 'var(--color-bad)', icon: BadgeCheck },
  domain: { color: 'var(--color-accent)', icon: Globe },
  service: { color: 'var(--color-info)', icon: Plug },
  stack: { color: 'var(--color-violet)', icon: Layers },
  tls: { color: 'var(--color-warn)', icon: ShieldAlert },
  goal: { color: 'var(--color-accent)', icon: Flag },
  met: { color: 'var(--color-good)', icon: Flag },
  dropped: { color: 'var(--color-faint)', icon: FlagOff },
  'ruled-out': { color: 'var(--color-faint)', icon: CircleSlash },
};

const MONO_TONES: CardTone[] = ['endpoint', 'segment', 'host', 'locked', 'focus', 'leaf', 'domain', 'service'];

export function CardNodeView({ data }: NodeProps<CardNode>) {
  const kind = KIND[data.tone];
  const color = data.method ? (METHOD_COLOR[data.method] ?? kind.color) : kind.color;
  const Icon = kind.icon;
  const locked = data.tone === 'locked';
  return (
    <div
      className={cn(
        'graph-card relative flex items-center gap-2.5 overflow-hidden rounded-md border pr-3 pl-3.5 text-left',
        locked ? 'border-dashed border-line-hot opacity-70' : data.tone === 'program' || data.tone === 'focus' ? 'border-accent/70' : 'border-line',
      )}
      style={{ width: data.width ?? NODE_W, height: NODE_H, ...marksStyle(data.marks) }}
    >
      <span className="absolute inset-y-0 left-0 w-[3px]" style={{ background: color }} aria-hidden />
      <Handle type="target" position={Position.Left} />
      {Icon && (
        <span
          className="lod-detail grid h-7 w-7 shrink-0 place-items-center rounded-sm border"
          style={{ color, borderColor: `color-mix(in oklab, ${color} 40%, transparent)`, background: `color-mix(in oklab, ${color} 10%, transparent)` }}
        >
          <Icon className="h-3.5 w-3.5" aria-label={locked ? 'Out of scope' : undefined} aria-hidden={!locked} />
        </span>
      )}
      <div className="min-w-0 flex-1">
        <div className="flex items-center gap-1.5 text-[13px] font-semibold text-ink">
          {data.method && (
            <span className="lod-title shrink-0 font-mono text-[10.5px] font-semibold" style={{ color }}>
              {data.method}
            </span>
          )}
          <span className={cn('lod-title truncate', MONO_TONES.includes(data.tone) && 'font-mono text-xs')}>{data.title}</span>
          <span className="lod-detail contents"><CardMarksView marks={data.marks} /></span>
          {data.badge && (
            <span className="lod-detail ml-auto shrink-0 rounded-sm border border-line bg-raised px-1.5 font-mono text-[10px] text-dim">{data.badge}</span>
          )}
        </div>
        {(data.subtitle || data.marks?.glance) && (
          <div className="lod-detail mt-0.5 flex items-center gap-1.5">
            <span className="min-w-0 truncate font-mono text-[10.5px] text-dim">{data.subtitle}</span>
            <GlanceView glance={data.marks?.glance} hideUsers={Boolean(data.marks?.dots)} />
          </div>
        )}
      </div>
      <Handle type="source" position={Position.Right} />
    </div>
  );
}

export const nodeTypes = { card: CardNodeView };
