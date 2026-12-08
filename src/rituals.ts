// Weekly ritual tools (the Sunday plan, midweek accommodate and Friday close-out
// cards) plus the context-aware picker that folds the old static 3-ritual
// selector into ONE ritual that matches where the analyst is in the week AND in
// the build's progress. The P4 landing shows only the picked ritual; HomeView (until
// it's retired) still builds all three.

export type RitualKey = 'sunday' | 'midweek' | 'friday';
export type RitualAction = 'assistant' | 'week' | 'todos' | 'home';

export interface RitualItem {
  icon: string;
  text: string;
  action: RitualAction;
}

export interface Ritual {
  tag: string;
  title: string;
  items: RitualItem[];
  cta: string;
}

const plural = (n: number, word: string) => `${n} ${word}${n === 1 ? '' : 's'}`;

// The Sunday "clear" line. A null flag count means compliance is still being
// checked, so the line names only the conflicts and says the flags are pending.
function clearLine(conflicts: number, flags: number | null): string {
  if (flags === null) {
    const lead = conflicts > 0 ? `Clear ${plural(conflicts, 'conflict')}` : 'No open conflicts';
    return `${lead}; compliance flags still being checked`;
  }
  return conflicts + flags > 0
    ? `Clear ${plural(conflicts, 'conflict')} and ${plural(flags, 'compliance flag')}`
    : 'No open conflicts or compliance flags';
}

export function buildRituals(conflicts: number, flags: number | null, openTodos: number): Record<RitualKey, Ritual> {
  return {
    sunday: {
      tag: 'Sunday · 10 minutes',
      title: 'Review the coming week',
      items: [
        { icon: '⚠', text: clearLine(conflicts, flags), action: 'assistant' },
        { icon: '📅', text: "Confirm the drafted week fits everyone's targets", action: 'week' },
        { icon: '📈', text: 'Glance the month trends below', action: 'home' },
      ],
      cta: 'Start review',
    },
    midweek: {
      tag: 'Anytime · 5 minutes',
      title: 'Accommodate a request',
      items: [
        { icon: '💬', text: 'Ask SAssi to move or add a session', action: 'assistant' },
        { icon: '☑', text: `${plural(openTodos, 'to-do')} open: one can become a session`, action: 'todos' },
      ],
      cta: 'Ask SAssi',
    },
    friday: {
      tag: 'Friday · 10 minutes',
      title: 'Close out the week',
      items: [
        { icon: '📋', text: 'Review past sessions still marked scheduled', action: 'week' },
        { icon: '🔁', text: 'Convert delivered sessions to completed', action: 'week' },
        { icon: '📈', text: 'Check the month trends before the weekend', action: 'home' },
      ],
      cta: 'Start close-out',
    },
  };
}

// A pile of unresolved conflict/pace work pulls the analyst toward the planning
// ritual regardless of the day: there's a week to clear before anything else.
export const RITUAL_PLAN_THRESHOLD = 3;

export interface RitualContext {
  now: Date;
  /** Open conflicts + compliance gaps needing attention (the "N to clear"). */
  openItems: number;
}

// The ONE ritual to surface: progress first (a heavy backlog → plan/clear),
// otherwise temporal: the start of the week plans, the end wraps, the middle
// accommodates.
export function pickRitual(ctx: RitualContext): RitualKey {
  if (ctx.openItems >= RITUAL_PLAN_THRESHOLD) return 'sunday';
  const day = ctx.now.getDay(); // 0 = Sun … 6 = Sat
  if (day === 0 || day === 1) return 'sunday';   // Sun / Mon: plan the week
  if (day >= 4) return 'friday';                 // Thu / Fri / Sat: close out
  return 'midweek';                              // Tue / Wed: accommodate
}
