import { describe, it, expect } from 'vitest';
import { pickRitual, buildRituals, RITUAL_PLAN_THRESHOLD } from './rituals';

// Fixed weekdays (local time). 2026-07: the 19th is a Sunday.
const sunday = new Date(2026, 6, 19, 9, 0);
const monday = new Date(2026, 6, 20, 9, 0);
const tuesday = new Date(2026, 6, 21, 9, 0);
const wednesday = new Date(2026, 6, 22, 9, 0);
const thursday = new Date(2026, 6, 23, 9, 0);
const friday = new Date(2026, 6, 24, 9, 0);
const saturday = new Date(2026, 6, 25, 9, 0);

describe('pickRitual, context-aware selection', () => {
  it('plans (sunday) at the start of the week when the backlog is light', () => {
    expect(pickRitual({ now: sunday, openItems: 0 })).toBe('sunday');
    expect(pickRitual({ now: monday, openItems: 2 })).toBe('sunday');
  });

  it('accommodates (midweek) on Tue/Wed', () => {
    expect(pickRitual({ now: tuesday, openItems: 0 })).toBe('midweek');
    expect(pickRitual({ now: wednesday, openItems: 2 })).toBe('midweek');
  });

  it('closes out (friday) from Thu through Sat', () => {
    expect(pickRitual({ now: thursday, openItems: 0 })).toBe('friday');
    expect(pickRitual({ now: friday, openItems: 1 })).toBe('friday');
    expect(pickRitual({ now: saturday, openItems: 0 })).toBe('friday');
  });

  it('lets a heavy backlog override the day and pull toward planning', () => {
    expect(pickRitual({ now: wednesday, openItems: RITUAL_PLAN_THRESHOLD })).toBe('sunday');
    expect(pickRitual({ now: friday, openItems: 5 })).toBe('sunday');
    // just under the threshold stays temporal
    expect(pickRitual({ now: friday, openItems: RITUAL_PLAN_THRESHOLD - 1 })).toBe('friday');
  });
});

describe('buildRituals', () => {
  it('builds all three rituals with singular/plural copy', () => {
    const r = buildRituals(1, 0, 1);
    expect(Object.keys(r)).toEqual(['sunday', 'midweek', 'friday']);
    expect(r.sunday.items[0].text).toContain('1 conflict and 0 compliance flags');
    expect(r.midweek.items[1].text).toContain('1 to-do open');
  });

  it('reports a clean slate when nothing is open', () => {
    const r = buildRituals(0, 0, 0);
    expect(r.sunday.items[0].text).toBe('No open conflicts or compliance flags');
  });
});

describe('buildRituals while compliance is pending', () => {
  it('does not claim zero compliance flags while they are still being checked', () => {
    const r = buildRituals(0, null, 0);
    expect(r.sunday.items[0].text).toBe('No open conflicts; compliance flags still being checked');
  });

  it('still names the open conflicts', () => {
    expect(buildRituals(2, null, 0).sunday.items[0].text).toBe('Clear 2 conflicts; compliance flags still being checked');
  });
});
