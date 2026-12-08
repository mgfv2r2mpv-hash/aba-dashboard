import { describe, it, expect } from 'vitest';
import type { Client, Technician, CompanySettings, ScheduleData } from './types';
import type {
  ClientCompliance, ClientComplianceMetrics, TechCompliance, TechComplianceMetrics,
} from './compliance';
import type { ComplianceCache } from './complianceCache';
import { computeAgenda, agendaFromReports, EMPTY_AGENDA, OVER_CAP_COUNTS_AS_MET, type AgendaGap } from './agenda';

// ── fixtures ─────────────────────────────────────────────────────────────────
// clientStatus / techStatus only read the metric fields exercised below, and
// agendaFromReports only reads client.id/name, tech.id/name/isRBT — so these
// partial literals stand in for the full roster shapes.
const client = (id: string, name = `Client ${id}`): Client =>
  ({ id, name, availabilityWindows: {} }) as Client;
const tech = (id: string, isRBT: boolean, name = `Tech ${id}`): Technician =>
  ({ id, name, isRBT, assignments: [], availability: {} }) as Technician;

const cm = (pct: number, hoursToGo: number, directHours = 10): ClientComplianceMetrics =>
  ({ directHours, supervisionHours: 0, requiredHours: 0, pct, hoursToGo });

const clientReport = (
  id: string,
  actual: { pct: number; hoursToGo: number },
  projected: { pct: number; hoursToGo: number },
  directHours = 10,
): ClientCompliance => ({
  client: client(id),
  actual: cm(actual.pct, actual.hoursToGo, directHours),
  projected: cm(projected.pct, projected.hoursToGo, directHours),
});

const tm = (companyHoursToGo: number, bacbHoursToGo?: number, directHours = 10): TechComplianceMetrics => ({
  directHours, supervisionHours: 0, pct: 0,
  companyRequiredPct: 5, companyRequiredHours: 0, companyHoursToGo,
  bacbRequiredHours: bacbHoursToGo != null ? 0 : undefined,
  bacbHoursToGo,
});

const techReport = (
  id: string, isRBT: boolean,
  actual: { company: number; bacb?: number },
  projected: { company: number; bacb?: number },
  directHours = 10,
): TechCompliance => ({
  tech: tech(id, isRBT),
  actual: tm(actual.company, actual.bacb, directHours),
  projected: tm(projected.company, projected.bacb, directHours),
});

const settings = (maxPct?: number): CompanySettings =>
  ({ supervisionDirectHoursPercent: 5, supervisionPreferredMinPercent: 15, supervisionMaxHoursPercent: maxPct }) as CompanySettings;

// Behind client: below floor now AND by projection → red.
const behindClient = (id: string, toGo = 1.2) => clientReport(id, { pct: 2, hoursToGo: toGo }, { pct: 3, hoursToGo: toGo });
// Over-served client: above the insurer cap, still projected past the floor → yellow.
const overClient = (id: string) => clientReport(id, { pct: 25, hoursToGo: 0 }, { pct: 25, hoursToGo: 0 });
// Off-pace tech: passes by projection but not yet in actuals → yellow.
const offPaceTech = (id: string) => techReport(id, false, { company: 1 }, { company: 0 });
// Behind tech (RBT): misses both thresholds by projection → red.
const behindTech = (id: string, toGo = 1) => techReport(id, true, { company: 2, bacb: 1 }, { company: toGo, bacb: 0.5 });

describe('agendaFromReports — typed gaps', () => {
  it('produces an empty agenda when nothing is off pace', () => {
    const ok = clientReport('c1', { pct: 30, hoursToGo: 0 }, { pct: 30, hoursToGo: 0 });
    expect(agendaFromReports([ok], [], settings())).toEqual({ ...EMPTY_AGENDA, activeCount: 1 });
  });

  it('labels a below-floor client as a "behind" red gap with the floor detail', () => {
    const { gaps, targetProgress } = agendaFromReports([behindClient('c1', 1.2)], [], settings());
    expect(gaps).toHaveLength(1);
    expect(gaps[0]).toMatchObject({ entity: 'client', id: 'c1', kind: 'behind', status: 'red', hoursToGo: 1.2 });
    expect(gaps[0].detail).toBe('Projected 3.0% vs 5% floor — 1.2h to go this month.');
    expect(targetProgress).toEqual({ red: 1, yellow: 0, attentionCount: 1 });
  });

  it('labels an over-cap client as an "over-served" yellow gap with the cap detail', () => {
    const { gaps, targetProgress } = agendaFromReports([overClient('c1')], [], settings(20));
    expect(gaps[0]).toMatchObject({ entity: 'client', kind: 'over-served', status: 'yellow' });
    expect(gaps[0].detail).toBe('Supervision at 25.0% — over the 20% insurer cap.');
    expect(targetProgress).toEqual({ red: 0, yellow: 1, attentionCount: 1 });
  });

  it('labels an on-track-but-not-met tech as an "off-pace" yellow gap', () => {
    const { gaps } = agendaFromReports([], [offPaceTech('t1')], settings());
    expect(gaps[0]).toMatchObject({ entity: 'tech', id: 't1', kind: 'off-pace', status: 'yellow' });
    expect(gaps[0].detail).toBe('0.0h of supervision to go for the company target.');
  });

  it('labels a missing-both-thresholds RBT as a "behind" red gap with the RBT detail', () => {
    const { gaps } = agendaFromReports([], [behindTech('t1', 1)], settings());
    expect(gaps[0]).toMatchObject({ entity: 'tech', kind: 'behind', status: 'red', hoursToGo: 1 });
    expect(gaps[0].detail).toBe('1.0h of supervision to go for the BACB floor / company target.');
  });

  it('skips gray (no-hours) and green (met) entities', () => {
    const gray = clientReport('c1', { pct: 0, hoursToGo: 0 }, { pct: 0, hoursToGo: 0 }, 0);
    const green = clientReport('c2', { pct: 30, hoursToGo: 0 }, { pct: 30, hoursToGo: 0 });
    expect(agendaFromReports([gray, green], [], settings()).gaps).toEqual([]);
  });

  it('orders worst-first: red before yellow, client before tech, bigger deficit first', () => {
    const gaps = agendaFromReports(
      [behindClient('cRedSmall', 1), behindClient('cRedBig', 3), overClient('cYellow')],
      [behindTech('tRed', 2), offPaceTech('tYellow')],
      settings(20),
    ).gaps;
    expect(gaps.map(g => g.id)).toEqual(['cRedBig', 'cRedSmall', 'tRed', 'cYellow', 'tYellow']);
  });

  it('keeps attentionCount equal to red + yellow and to gaps.length', () => {
    const { gaps, targetProgress } = agendaFromReports(
      [behindClient('c1'), overClient('c2')],
      [behindTech('t1'), offPaceTech('t2')],
      settings(20),
    );
    expect(targetProgress.attentionCount).toBe(gaps.length);
    expect(targetProgress.attentionCount).toBe(targetProgress.red + targetProgress.yellow);
    expect(targetProgress).toEqual({ red: 2, yellow: 2, attentionCount: 4 });
  });
});

// A green (on-target) client: above the preferred band, projected there too.
const greenClient = (id: string) => clientReport(id, { pct: 30, hoursToGo: 0 }, { pct: 30, hoursToGo: 0 });

describe('agenda meter (metPct)', () => {
  it('is 100 when nothing is active', () => {
    expect(agendaFromReports([], [], settings()).metPct).toBe(100);
    const gray = clientReport('c1', { pct: 0, hoursToGo: 0 }, { pct: 0, hoursToGo: 0 }, 0);
    expect(agendaFromReports([gray], [], settings()).metPct).toBe(100);
  });

  it('is 100 when every active entity meets target', () => {
    expect(agendaFromReports([greenClient('c1'), greenClient('c2')], [], settings()).metPct).toBe(100);
  });

  it('is the share of active entities on target (green ÷ active), rounded', () => {
    // 1 green + 1 behind → 1/2 = 50%
    expect(agendaFromReports([greenClient('c1'), behindClient('c2')], [], settings()).metPct).toBe(50);
    // 2 green + 1 off-pace tech → 2/3 ≈ 67%
    expect(agendaFromReports([greenClient('c1'), greenClient('c2')], [offPaceTech('t1')], settings()).metPct).toBe(67);
  });

  it('is 0 when every active entity is off pace', () => {
    expect(agendaFromReports([behindClient('c1')], [behindTech('t1')], settings()).metPct).toBe(0);
  });

  it('excludes gray (no-hours) entities from the meter denominator', () => {
    const gray = clientReport('gray', { pct: 0, hoursToGo: 0 }, { pct: 0, hoursToGo: 0 }, 0);
    // gray ignored → 1 green of 1 active = 100
    expect(agendaFromReports([greenClient('c1'), gray], [], settings()).metPct).toBe(100);
  });
});

describe('agenda activeCount', () => {
  it('is 0 in the empty agenda', () => {
    expect(EMPTY_AGENDA.activeCount).toBe(0);
  });

  it('counts clients and techs with hours, on target or not, and excludes gray entities', () => {
    const gray = clientReport('gray', { pct: 0, hoursToGo: 0 }, { pct: 0, hoursToGo: 0 }, 0);
    const grayTech = techReport('tg', false, { company: 0 }, { company: 0 }, 0);
    const agenda = agendaFromReports(
      [greenClient('c1'), behindClient('c2'), overClient('c3'), gray],
      [offPaceTech('t1'), grayTech],
      settings(20),
    );
    expect(agenda.activeCount).toBe(4);
  });
});

// On target under a 20% insurer cap: past the preferred band, under the cap.
const inBandClient = (id: string) => clientReport(id, { pct: 17, hoursToGo: 0 }, { pct: 17, hoursToGo: 0 });

describe('agenda meter, the over-cap rule (D2, the user\'s call)', () => {
  it('keeps today\'s rule by default: an over-cap client counts as off target', () => {
    expect(OVER_CAP_COUNTS_AS_MET).toBe(false);
    const agenda = agendaFromReports([inBandClient('c1'), overClient('c2')], [], settings(20));
    expect(agenda.metPct).toBe(50);
  });

  it('counts an over-cap client as on target when the rule is switched on (D2 a)', () => {
    const agenda = agendaFromReports(
      [inBandClient('c1'), overClient('c2')], [], settings(20), { overCapCountsAsMet: true },
    );
    expect(agenda.metPct).toBe(100);
  });

  it('keeps the over-served gap card under either rule', () => {
    for (const overCapCountsAsMet of [false, true]) {
      const agenda = agendaFromReports([overClient('c1')], [], settings(20), { overCapCountsAsMet });
      expect(agenda.gaps).toHaveLength(1);
      expect(agenda.gaps[0]).toMatchObject({ kind: 'over-served', status: 'yellow' });
      expect(agenda.targetProgress.attentionCount).toBe(1);
    }
  });

  it('still counts a below-floor client as off target with the rule switched on', () => {
    const agenda = agendaFromReports(
      [inBandClient('c1'), behindClient('c2')], [], settings(20), { overCapCountsAsMet: true },
    );
    expect(agenda.metPct).toBe(50);
  });
});

describe('agenda meter, never 100 while an entity is off target', () => {
  it('floors to 99 when rounding would show 100 with one entity off target', () => {
    // 200 on target and 1 behind: 200/201 = 99.5%, which rounds to 100.
    const greens = Array.from({ length: 200 }, (_, i) => greenClient(`g${i}`));
    const agenda = agendaFromReports([...greens, behindClient('b1')], [], settings());
    expect(agenda.metPct).toBe(99);
  });

  it('shows 100 when every active entity is on target', () => {
    const greens = Array.from({ length: 200 }, (_, i) => greenClient(`g${i}`));
    expect(agendaFromReports(greens, [], settings()).metPct).toBe(100);
  });
});

describe('computeAgenda — cache wrapper', () => {
  const data = { settings: settings(20) } as ScheduleData;

  it('returns the empty agenda for a null cache', () => {
    expect(computeAgenda(null, data)).toEqual(EMPTY_AGENDA);
  });

  it('delegates to agendaFromReports over the cache report values', () => {
    const cache = {
      period: { start: new Date(0), end: new Date(0), label: '' },
      now: new Date(0),
      clients: new Map([['c1', behindClient('c1')]]),
      techs: new Map([['t1', offPaceTech('t1')]]),
    } as ComplianceCache;
    expect(computeAgenda(cache, data)).toEqual(
      agendaFromReports([behindClient('c1')], [offPaceTech('t1')], data.settings),
    );
  });
});
