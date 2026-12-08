import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { render, screen, fireEvent } from '@testing-library/react';
import { HomeView, type HomeViewProps } from './HomeView';
import { EMPTY_AGENDA, type Agenda, type AgendaGap } from '../agenda';
import type { ScheduleData } from '../types';
import type { HomeTodo } from '../hooks/useHomeTodos';

// Fixed local weekdays: 2026-07-19 is a Sunday.
const SUNDAY = new Date(2026, 6, 19, 10);
const TUESDAY = new Date(2026, 6, 21, 10);
const FRIDAY = new Date(2026, 6, 24, 10);

// Synthetic, empty roster: no trends, so only the hero and the to-dos render data.
const data = { id: 's1', version: 1, clients: [], technicians: [], appointments: [], settings: {} } as unknown as ScheduleData;

const todo = (id: string): HomeTodo => ({ id, clientId: 'c1', text: `To-do ${id}`, done: false });

const gap = (id: string): AgendaGap => ({
  entity: 'client', id, name: `Client ${id}`, kind: 'behind', status: 'red', detail: 'detail', hoursToGo: 1,
});

const agendaWith = (gaps: AgendaGap[]): Agenda => ({
  gaps,
  targetProgress: { red: gaps.length, yellow: 0, attentionCount: gaps.length },
  metPct: gaps.length ? 50 : 100,
  activeCount: Math.max(gaps.length * 2, 1),
});

function setup(over: Partial<HomeViewProps> = {}) {
  const props: HomeViewProps = {
    data,
    now: TUESDAY,
    today: TUESDAY,
    conflictCount: 0,
    agenda: agendaWith([]),
    isCompliancePending: false,
    todos: [todo('1'), todo('2')],
    onAddTodo: vi.fn(),
    onStartSession: vi.fn(),
    onGo: vi.fn(),
    onMeetPace: vi.fn(),
    onReviewStaff: vi.fn(),
    onOpenActivity: vi.fn(),
    ...over,
  };
  const { rerender } = render(<HomeView {...props} />);
  return { ...props, rerender: (next: Partial<HomeViewProps>) => rerender(<HomeView {...props} {...next} />) };
}

const scrollSpy = vi.fn();
let originalScroll: typeof Element.prototype.scrollIntoView;

beforeEach(() => {
  // jsdom has no scrollIntoView, and src/test/setup.ts does not stub it.
  originalScroll = Element.prototype.scrollIntoView;
  scrollSpy.mockReset();
  Element.prototype.scrollIntoView = scrollSpy;
});

afterEach(() => {
  Element.prototype.scrollIntoView = originalScroll;
});

describe('HomeView with the CompliantBuild hero', () => {
  it('renders the hero first and keeps the trends and to-dos sections', () => {
    setup();
    expect(screen.getByRole('region', { name: 'Your compliant build' })).toBeInTheDocument();
    expect(screen.getByText(/This week/)).toBeInTheDocument();
    expect(screen.getByText(/^To do /)).toBeInTheDocument();
    expect(screen.getByText('To-do 1')).toBeInTheDocument();
  });

  it('drops the Sunday, Midweek and Friday picker', () => {
    setup();
    expect(screen.queryByRole('tab', { name: 'Midweek' })).not.toBeInTheDocument();
  });

  it('shows exactly one ritual, the one pickRitual picks: midweek on a quiet Tuesday', () => {
    setup({ today: TUESDAY });
    expect(screen.getByText('Accommodate a request')).toBeInTheDocument();
    expect(screen.queryByText('Review the coming week')).not.toBeInTheDocument();
    expect(screen.queryByText('Close out the week')).not.toBeInTheDocument();
  });

  it('shows the planning ritual on a Tuesday with three open items', () => {
    setup({ today: TUESDAY, conflictCount: 1, agenda: agendaWith([gap('a'), gap('b')]) });
    expect(screen.getByText('Review the coming week')).toBeInTheDocument();
    expect(screen.queryByText('Accommodate a request')).not.toBeInTheDocument();
  });

  it('picks the ritual from today, not the viewed calendar date', () => {
    setup({ now: SUNDAY, today: TUESDAY });
    expect(screen.getByText('Accommodate a request')).toBeInTheDocument();
  });

  it('on a Friday the trends open on month', () => {
    setup({ now: FRIDAY, today: FRIDAY });
    expect(screen.getByText('Close out the week')).toBeInTheDocument();
    expect(screen.getByRole('tab', { name: 'Month' })).toHaveAttribute('aria-selected', 'true');
  });

  it('on other days the trends open on week', () => {
    setup({ today: TUESDAY });
    expect(screen.getByRole('tab', { name: 'Week' })).toHaveAttribute('aria-selected', 'true');
  });

  it('a ritual to-dos item scrolls to the to-dos card', () => {
    const props = setup({ today: TUESDAY });
    fireEvent.click(screen.getByRole('button', { name: /2 to-dos open/ }));
    expect(scrollSpy).toHaveBeenCalledTimes(1);
    expect(scrollSpy.mock.contexts[0]).toHaveTextContent(/^To do /);
    expect(props.onGo).not.toHaveBeenCalled();
  });

  it('a ritual trends item scrolls to the trends and opens the month', () => {
    const props = setup({ today: SUNDAY, now: SUNDAY });
    fireEvent.click(screen.getByRole('button', { name: /Glance the month trends below/ }));
    expect(scrollSpy).toHaveBeenCalledTimes(1);
    expect(scrollSpy.mock.contexts[0]).toHaveTextContent(/This month/);
    expect(screen.getByRole('tab', { name: 'Month' })).toHaveAttribute('aria-selected', 'true');
    expect(props.onGo).not.toHaveBeenCalled();
  });

  it('passes other ritual actions to the app shell', () => {
    const props = setup({ today: TUESDAY });
    fireEvent.click(screen.getByRole('button', { name: 'Ask SAssi' }));
    expect(props.onGo).toHaveBeenCalledWith('assistant');
  });

  it('shows the checking state while compliance is pending', () => {
    setup({ agenda: EMPTY_AGENDA, isCompliancePending: true });
    expect(screen.getByText('Checking compliance')).toBeInTheDocument();
  });

  it('does not claim zero compliance flags in the ritual while compliance is pending', () => {
    setup({ today: SUNDAY, now: SUNDAY, agenda: EMPTY_AGENDA, isCompliancePending: true });
    expect(screen.getByRole('button', { name: /compliance flags still being checked/ })).toBeInTheDocument();
    expect(screen.queryByText(/No open conflicts or compliance flags/)).not.toBeInTheDocument();
  });

  it('keeps the trends window the user picked when the agenda changes the ritual', () => {
    const view = setup({ today: TUESDAY, agenda: agendaWith([]) });
    fireEvent.click(screen.getByRole('tab', { name: 'Month' }));
    // Three open gaps move the ritual from midweek to the planning ritual.
    view.rerender({ agenda: agendaWith([gap('a'), gap('b'), gap('c')]) });
    expect(screen.getByText('Review the coming week')).toBeInTheDocument();
    expect(screen.getByRole('tab', { name: 'Month' })).toHaveAttribute('aria-selected', 'true');
  });

  it('wires the gap actions and the Activity button through', () => {
    const props = setup({ agenda: agendaWith([gap('c9')]) });
    fireEvent.click(screen.getByRole('button', { name: 'Fix Client c9' }));
    expect(props.onMeetPace).toHaveBeenCalledWith('c9', 'behind');
    fireEvent.click(screen.getByRole('button', { name: /Activity/ }));
    expect(props.onOpenActivity).toHaveBeenCalledTimes(1);
  });
});
