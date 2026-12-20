import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import axios from 'axios';
import type {
  Appointment, Client, CompanySettings, DayOfWeek, ScheduleData, Technician, TimeWindow,
} from './types';
import {
  BLOB_FORMAT, CURRENT_SCHEMA_VERSION, migrateScheduleData, unwrapEnvelope,
} from './scheduleMigrations';
import { anonymizeSchedule, buildAnonymizationMap } from './anonymizer';
import { ConstraintValidator } from './constraintValidator';
import { findOpenSlots } from './corrections';
import { newAddOp } from './draft';
import { solveDraft, tentativeTechCaseOutside } from './draftSolver';
import { getCurrentData, installNativeAdapter, setCurrentData } from './nativeApi';

// A client or technician saved before availability existed has no availability field
// at all. Every record here is made up.

// Jun 2026: Jun 1 = Monday. The sessions below sit on Tue 2026-06-09.
const NOW = new Date('2026-06-01T09:00:00');
const SESSION_DATE = '2026-06-09';
const SETTINGS = {} as CompanySettings;

type Week = { [key in DayOfWeek]?: TimeWindow[] };
const NINE_TO_FIVE: TimeWindow[] = [{ start: '09:00', end: '17:00' }];
const WEEKDAYS: Week = {
  Monday: NINE_TO_FIVE, Tuesday: NINE_TO_FIVE, Wednesday: NINE_TO_FIVE,
  Thursday: NINE_TO_FIVE, Friday: NINE_TO_FIVE,
};

const legacyClient = (over: Partial<Client> = {}): Client =>
  ({ id: 'C1', name: 'Client One', ...over }) as Client;
const legacyTech = (over: Partial<Technician> = {}): Technician =>
  ({ id: 'T1', name: 'Tech One', isRBT: true, assignments: [], ...over }) as Technician;

const session = (over: Partial<Appointment> = {}): Appointment => ({
  id: 'A1', title: 'Direct', client: 'C1', technician: 'T1',
  startTime: `${SESSION_DATE}T10:00:00`, endTime: `${SESSION_DATE}T12:00:00`,
  isFixed: false, isBillable: true, type: 'client-session', status: 'scheduled', ...over,
});

const schedule = (over: Partial<ScheduleData> = {}): ScheduleData => ({
  id: 'S1', version: 2, clients: [], technicians: [], appointments: [],
  settings: SETTINGS, lastModified: '2026-06-01T09:00:00.000Z', ...over,
});

const envelope = (data: unknown, schemaVersion = CURRENT_SCHEMA_VERSION): string =>
  JSON.stringify({ blobFormat: BLOB_FORMAT, schemaVersion, gzip: false, data });

const conflictsOf = (data: ScheduleData) => new ConstraintValidator(data, NOW).validateSchedule();
const availabilityConflictsOf = (data: ScheduleData) =>
  conflictsOf(data).filter(c => c.type === 'availability-conflict');
const draftOf = (data: ScheduleData, appt: Appointment) =>
  solveDraft(data, [{ ...newAddOp(appt), id: 'OP1' }], NOW, SETTINGS);
const slotsOf = (data: ScheduleData, who: { clientId?: string; techId?: string }) =>
  findOpenSlots(data, { durationMinutes: 60, fromDate: NOW, ...who });

// The technician blackout makes the draft's first pass skip this session before it
// reads the client's availability, so the parent-training check is the first reader.
const parentTraining = session({ type: 'parent-training', title: 'Parent training' });
const parentTrainingSchedule = (client: Client): ScheduleData => schedule({
  clients: [client],
  technicians: [legacyTech({ availability: WEEKDAYS })],
  blackouts: [{ id: 'B1', entityType: 'technician', entityId: 'T1', entityName: 'Tech One', date: SESSION_DATE }],
});

const WEEK_START = new Date('2026-06-07T00:00:00').getTime();
const caseLimitedTech = (over: Partial<Technician> = {}): Technician => legacyTech({
  assignments: [{ clientId: 'C1', hoursPerWeek: 10, billable: true, availability: { Monday: NINE_TO_FIVE } }],
  ...over,
});

describe('a record saved before availability existed: loading', () => {
  it("a legacy bare file's client without availability loads with an empty one", () => {
    const loaded = migrateScheduleData(schedule({ clients: [legacyClient()] }));
    expect(loaded.clients[0]).toStrictEqual({ id: 'C1', name: 'Client One', availabilityWindows: {} });
  });

  it('an envelope v4 client without availability loads with an empty one', () => {
    const loaded = unwrapEnvelope(envelope(schedule({ clients: [legacyClient()] }), 4));
    expect(loaded.clients[0].availabilityWindows).toStrictEqual({});
  });

  it('a technician without availability, or with null, loads with an empty one', () => {
    const loaded = migrateScheduleData(schedule({
      clients: [legacyClient({ availabilityWindows: null as unknown as Week })],
      technicians: [legacyTech(), legacyTech({ id: 'T2', availability: null as unknown as Week })],
    }));
    expect(loaded.technicians.map(t => t.availability)).toStrictEqual([{}, {}]);
    expect(loaded.clients[0].availabilityWindows).toStrictEqual({});
  });

  it('a file with no client or technician list still loads without a throw', () => {
    const { clients: _clients, technicians: _technicians, ...bare } = schedule();
    expect(migrateScheduleData(bare).clients).toBeUndefined();
    const fromEnvelope = unwrapEnvelope(envelope(bare));
    expect(fromEnvelope.clients).toBeUndefined();
    expect(fromEnvelope.technicians).toBeUndefined();
    const notRecords = [null, 'text', 5, true, [1]];
    const malformed = unwrapEnvelope(envelope({ ...bare, clients: notRecords, technicians: notRecords }));
    expect(malformed.clients).toStrictEqual(notRecords);
    expect(malformed.technicians).toStrictEqual(notRecords);
  });

  it('a present availability is kept as is', () => {
    const clients = [legacyClient({ availabilityWindows: { Monday: NINE_TO_FIVE }, notes: 'n' })];
    const technicians = [legacyTech({ availability: { Monday: NINE_TO_FIVE }, notes: 'n' })];
    const loaded = unwrapEnvelope(envelope(schedule({ clients, technicians })));
    expect(JSON.stringify(loaded.clients)).toBe(JSON.stringify(clients));
    expect(JSON.stringify(loaded.technicians)).toBe(JSON.stringify(technicians));
  });
});

describe('a client without availability that never went through the load', () => {
  const client = legacyClient();
  const technicians = [legacyTech({ availability: WEEKDAYS })];

  it('the conflict checker does not throw on a client without availability', () => {
    const data = schedule({ clients: [client], technicians, appointments: [session()] });
    expect(availabilityConflictsOf(data)).toStrictEqual([]);
  });

  it('the draft builder does not throw on such a client', () => {
    expect(draftOf(schedule({ clients: [client], technicians }), session()).grade).toBe('green');
  });

  it('the parent-training check does not throw on such a client', () => {
    const data = parentTrainingSchedule(legacyClient({ parentAvailableOutsideSessions: true }));
    // Red is the technician's blackout, not the missing availability.
    expect(draftOf(data, parentTraining).label).toBe('no in-week solution');
  });

  it('the open-slot finder does not throw on such a client', () => {
    expect(slotsOf(schedule({ clients: [client] }), { clientId: 'C1' })).toStrictEqual([]);
  });
});

describe('the same four do not throw on a technician without availability', () => {
  const clients = [legacyClient({ availabilityWindows: WEEKDAYS })];

  it('the conflict checker', () => {
    const data = schedule({ clients, technicians: [legacyTech()], appointments: [session()] });
    // Unlike a client, a technician with no windows that day is a real conflict.
    expect(availabilityConflictsOf(data)).toHaveLength(1);
  });

  it('the draft builder', () => {
    expect(draftOf(schedule({ clients, technicians: [legacyTech()] }), session()).grade).toBe('green');
  });

  it('the per-case check', () => {
    const data = schedule({ clients, technicians: [caseLimitedTech()], appointments: [session()] });
    expect(tentativeTechCaseOutside(data, [WEEK_START])).toStrictEqual(['A1']);
  });

  it('the open-slot finder', () => {
    expect(slotsOf(schedule({ technicians: [legacyTech()] }), { techId: 'T1' })).toStrictEqual([]);
  });
});

describe('a record without availability is judged exactly like one with an empty availability', () => {
  const missing = { client: legacyClient(), tech: caseLimitedTech() };
  const empty = {
    client: legacyClient({ availabilityWindows: {} }),
    tech: caseLimitedTech({ availability: {} }),
  };
  const dataFor = (r: typeof missing, appointments: Appointment[] = []) =>
    schedule({ clients: [r.client], technicians: [r.tech], appointments });

  it('same conflicts', () => {
    const conflicts = conflictsOf(dataFor(missing, [session()]));
    expect(conflicts).toStrictEqual(conflictsOf(dataFor(empty, [session()])));
    expect(conflicts.some(c => c.type === 'availability-conflict')).toBe(true);
  });

  it('same open slots', () => {
    for (const who of [{ clientId: 'C1' }, { techId: 'T1' }, { clientId: 'C1', techId: 'T1' }]) {
      expect(slotsOf(dataFor(missing), who)).toStrictEqual(slotsOf(dataFor(empty), who));
    }
  });

  it('same draft result', () => {
    const verdict = (data: ScheduleData, appt: Appointment) => {
      const { resolved, ...rest } = draftOf(data, appt);
      return { ...rest, appointments: resolved?.appointments };
    };
    expect(verdict(dataFor(missing), session())).toStrictEqual(verdict(dataFor(empty), session()));

    const flagged = { parentAvailableOutsideSessions: true };
    expect(verdict(parentTrainingSchedule(legacyClient(flagged)), parentTraining))
      .toStrictEqual(verdict(parentTrainingSchedule(legacyClient({ ...flagged, availabilityWindows: {} })), parentTraining));
  });
});

describe('what an old record sends to the model', () => {
  it('a loaded legacy client and technician reach the anonymized schedule as an id token and an empty availability, nothing more', () => {
    const loaded = migrateScheduleData(schedule({ clients: [legacyClient()], technicians: [legacyTech()] }));
    const anon = anonymizeSchedule(loaded, buildAnonymizationMap(loaded));
    expect(anon.clients).toStrictEqual([{ id: 'CLIENT_1', availabilityWindows: {} }]);
    // isRBT and assignments were always sent; availability is the only new key.
    expect(anon.technicians).toStrictEqual([{ id: 'TECH_1', isRBT: true, assignments: [], availability: {} }]);
  });
});

describe('the add-client API', () => {
  const originalAdapter = axios.defaults.adapter;
  beforeEach(() => {
    installNativeAdapter();
    setCurrentData(schedule());
  });
  afterEach(() => { axios.defaults.adapter = originalAdapter; });

  it('the add-client API stores an empty availability when the body has none', async () => {
    const { data } = await axios.post('/api/admin/clients', { id: 'C9', name: 'Client Nine' });
    const expected = { id: 'C9', name: 'Client Nine', availabilityWindows: {} };
    expect(getCurrentData()?.clients).toStrictEqual([expected]);
    expect(data.client).toStrictEqual(expected);
  });

  it('the add-client API keeps an availability the body has', async () => {
    const body = { id: 'C9', name: 'Client Nine', availabilityWindows: { Monday: NINE_TO_FIVE } };
    await axios.post('/api/admin/clients', body);
    expect(getCurrentData()?.clients).toStrictEqual([body]);
  });
});
