import type { CSSProperties } from 'react';
import type { Agenda, AgendaGap, GapKind } from '../agenda';
import type { Ritual, RitualAction } from '../rituals';
import { Button, ProgressMeter } from './ui';

// CompliantBuild: the hero at the top of Home. One meter (the share of active
// clients and staff on target), the gaps left in worst-first order, each with
// the one action that closes it, and the one ritual that fits today. Copy is
// sentence case, even toned, and carries no names beyond the roster labels the
// agenda already holds.

export interface CompliantBuildProps {
  agenda: Agenda;
  /** Compliance is still being computed (schedule loaded, cache not built yet). */
  isPending: boolean;
  /** The one ritual HomeView picked for today. */
  ritual: Ritual;
  onGo: (action: RitualAction) => void;
  /** Hand a case-scoped request to the dock: 'behind' adds, 'over' trims. */
  onMeetPace: (clientId: string, intent: 'behind' | 'over') => void;
  /** Open the compliance Issues view, one tap from the staff cards. */
  onReviewStaff: () => void;
  onOpenActivity?: () => void;
}

const KIND_COLOR: Record<GapKind, string> = {
  behind: 'var(--status-behind)',
  'off-pace': 'var(--status-pace)',
  'over-served': 'var(--status-over)',
};

const KIND_BG: Record<GapKind, string> = {
  behind: 'var(--status-behind-bg)',
  'off-pace': 'var(--status-pace-bg)',
  'over-served': 'var(--status-over-bg)',
};

const KIND_LABEL: Record<GapKind, string> = {
  behind: 'Behind',
  'off-pace': 'Off pace',
  'over-served': 'Over the cap',
};

const eyebrow: CSSProperties = {
  fontSize: 10.5, fontWeight: 800, letterSpacing: '.07em', textTransform: 'uppercase', color: 'var(--sage-600)',
};

const cardStyle: CSSProperties = {
  background: 'var(--white)', border: '1px solid var(--sage-200)', borderRadius: 'var(--radius-2xl)',
  padding: '22px 24px', boxShadow: 'var(--shadow-sm)',
};

function gapAction(g: AgendaGap, props: CompliantBuildProps): { label: string; run: () => void } {
  if (g.entity === 'tech') return { label: 'Review', run: props.onReviewStaff };
  if (g.kind === 'over-served') return { label: 'Trim', run: () => props.onMeetPace(g.id, 'over') };
  return { label: 'Fix', run: () => props.onMeetPace(g.id, 'behind') };
}

function GapCard({ g, props }: { g: AgendaGap; props: CompliantBuildProps }) {
  const action = gapAction(g, props);
  return (
    <li style={{ display: 'flex', alignItems: 'center', gap: 12, padding: '11px 14px', background: KIND_BG[g.kind], borderRadius: 'var(--radius-lg)', borderLeft: `4px solid ${KIND_COLOR[g.kind]}` }}>
      <div style={{ flex: 1, minWidth: 0 }}>
        <div style={{ display: 'flex', alignItems: 'baseline', gap: 8, flexWrap: 'wrap' }}>
          <span style={{ fontSize: 13.5, fontWeight: 800, color: 'var(--text-primary)' }}>{g.name}</span>
          <span style={{ fontSize: 10.5, fontWeight: 800, color: KIND_COLOR[g.kind], textTransform: 'uppercase', letterSpacing: '.05em' }}>{KIND_LABEL[g.kind]}</span>
        </div>
        <div style={{ fontSize: 12, color: 'var(--text-muted)', marginTop: 2 }}>{g.detail}</div>
      </div>
      <Button variant="secondary" size="sm" onClick={action.run} aria-label={`${action.label} ${g.name}`}>{action.label}</Button>
    </li>
  );
}

// The meter shows agenda.metPct as given. The agenda keeps it under 100 while
// anything is off target, and only the over-cap switch (D2) decides whether an
// over-served client still counts as off target beside its Trim card.
function Meter({ agenda }: { agenda: Agenda }) {
  const left = agenda.gaps.length;
  const pct = agenda.metPct;
  return (
    <div style={{ margin: '14px 0 4px' }}>
      <div style={{ display: 'flex', alignItems: 'baseline', gap: 10 }}>
        <div style={{ fontSize: 30, fontWeight: 800, color: 'var(--text-primary)', lineHeight: 1 }}>{pct}%</div>
        <div style={{ fontSize: 12.5, color: 'var(--text-muted)' }}>on target</div>
        <div style={{ marginLeft: 'auto', fontSize: 12.5, fontWeight: 700, color: left > 0 ? 'var(--text-body)' : 'var(--sage-700)' }}>
          {left === 0 ? 'All clear' : `${left} ${left === 1 ? 'gap' : 'gaps'} left`}
        </div>
      </div>
      <ProgressMeter value={pct} max={100} color="var(--status-met)" trackColor="var(--sage-100)" ariaLabel="Share on target" style={{ marginTop: 10 }} />
    </div>
  );
}

function Status({ agenda, isPending }: { agenda: Agenda; isPending: boolean }) {
  const note = (text: string) => (
    <div role="status" style={{ margin: '14px 0 4px', fontSize: 13.5, fontWeight: 700, color: 'var(--text-muted)' }}>{text}</div>
  );
  if (isPending) return note('Checking compliance');
  if (agenda.activeCount === 0) return note('No active cases or staff this month');
  return <Meter agenda={agenda} />;
}

function RitualCard({ ritual, onGo }: { ritual: Ritual; onGo: (a: RitualAction) => void }) {
  return (
    <div style={{ marginTop: 18, paddingTop: 16, borderTop: '1px solid var(--sage-100)' }}>
      <div style={eyebrow}>{ritual.tag}</div>
      <h2 style={{ margin: '3px 0 0', fontSize: 18, fontWeight: 800, color: 'var(--text-primary)' }}>{ritual.title}</h2>
      <div style={{ display: 'flex', flexDirection: 'column', gap: 8, margin: '12px 0' }}>
        {ritual.items.map((it, i) => (
          <button
            key={i}
            type="button"
            onClick={() => onGo(it.action)}
            style={{ display: 'flex', alignItems: 'center', gap: 10, textAlign: 'left', padding: '11px 14px', minHeight: 'var(--tap-target)', background: 'var(--sage-50)', border: '1px solid var(--sage-100)', borderRadius: 'var(--radius-lg)', cursor: 'pointer', fontSize: 13.5, color: 'var(--text-body)', fontFamily: 'var(--font-sans)', fontWeight: 600 }}
          >
            <span aria-hidden="true" style={{ fontSize: 15 }}>{it.icon}</span>{it.text}
            <span aria-hidden="true" style={{ marginLeft: 'auto', color: 'var(--sage-500)' }}>→</span>
          </button>
        ))}
      </div>
      <Button variant="primary" size="lg" onClick={() => onGo(ritual.items[0].action)}>{ritual.cta}</Button>
    </div>
  );
}

export function CompliantBuild(props: CompliantBuildProps) {
  const { agenda, isPending, ritual, onGo, onOpenActivity } = props;
  const showGaps = !isPending && agenda.gaps.length > 0;
  return (
    <section aria-label="Your compliant build" style={cardStyle}>
      <div style={{ display: 'flex', alignItems: 'center', gap: 12 }}>
        <div style={{ ...eyebrow, flex: 1 }}>Your compliant build</div>
        {onOpenActivity && (
          <Button variant="ghost" size="sm" onClick={onOpenActivity} title="Committed changes and undo">
            🕘 Activity
          </Button>
        )}
      </div>
      <Status agenda={agenda} isPending={isPending} />
      {showGaps && (
        <ul style={{ listStyle: 'none', margin: '14px 0 0', padding: 0, display: 'flex', flexDirection: 'column', gap: 8 }}>
          {agenda.gaps.map(g => <GapCard key={`${g.entity}-${g.id}`} g={g} props={props} />)}
        </ul>
      )}
      <RitualCard ritual={ritual} onGo={onGo} />
    </section>
  );
}

export default CompliantBuild;
