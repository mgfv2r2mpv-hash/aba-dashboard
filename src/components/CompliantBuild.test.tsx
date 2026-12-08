import { describe, it, expect, vi } from 'vitest';
import { render, screen, fireEvent, within } from '@testing-library/react';
import { CompliantBuild, type CompliantBuildProps } from './CompliantBuild';
import { EMPTY_AGENDA, type Agenda, type AgendaGap } from '../agenda';
import { buildRituals } from '../rituals';

// Synthetic roster labels only.
const gap = (over: Partial<AgendaGap>): AgendaGap => ({
  entity: 'client', id: 'c1', name: 'Client A', kind: 'behind', status: 'red',
  detail: 'detail', hoursToGo: 1, ...over,
});

const behindClient = gap({ id: 'c1', name: 'Client A', kind: 'behind', status: 'red', detail: 'Client A detail' });
const behindTech = gap({ entity: 'tech', id: 't1', name: 'Tech A', kind: 'behind', status: 'red', detail: 'Tech A detail' });
const overClient = gap({ id: 'c2', name: 'Client B', kind: 'over-served', status: 'yellow', detail: 'Client B detail' });
const offPaceTech = gap({ entity: 'tech', id: 't2', name: 'Tech B', kind: 'off-pace', status: 'yellow', detail: 'Tech B detail' });

const agendaOf = (gaps: AgendaGap[], metPct: number, activeCount: number): Agenda => ({
  gaps,
  targetProgress: {
    red: gaps.filter(g => g.status === 'red').length,
    yellow: gaps.filter(g => g.status === 'yellow').length,
    attentionCount: gaps.length,
  },
  metPct,
  activeCount,
});

const rituals = buildRituals(0, 0, 2);

function setup(over: Partial<CompliantBuildProps> = {}) {
  const props: CompliantBuildProps = {
    agenda: agendaOf([behindClient, behindTech, overClient, offPaceTech], 60, 10),
    isPending: false,
    ritual: rituals.midweek,
    onGo: vi.fn(),
    onMeetPace: vi.fn(),
    onReviewStaff: vi.fn(),
    onOpenActivity: vi.fn(),
    ...over,
  };
  render(<CompliantBuild {...props} />);
  return props;
}

describe('CompliantBuild, the meter', () => {
  it('shows metPct and the gap count', () => {
    setup();
    expect(screen.getByText('Your compliant build')).toBeInTheDocument();
    expect(screen.getByText('60%')).toBeInTheDocument();
    expect(screen.getByText('4 gaps left')).toBeInTheDocument();
    expect(screen.getByRole('progressbar', { name: 'Share on target' })).toHaveAttribute('aria-valuenow', '60');
  });

  it('says "1 gap left" for a single gap', () => {
    setup({ agenda: agendaOf([behindClient], 99, 200) });
    expect(screen.getByText('1 gap left')).toBeInTheDocument();
  });

  it('never shows 100% while a gap is left', () => {
    // A stale or hand-built agenda that claims 100 with a gap still open.
    setup({ agenda: agendaOf([behindClient], 100, 200) });
    expect(screen.queryByText('100%')).not.toBeInTheDocument();
    expect(screen.getByText('99%')).toBeInTheDocument();
  });
});

describe('CompliantBuild, gap cards', () => {
  it('renders gap cards in agenda order with Fix, Trim and Review labels', () => {
    setup();
    const cards = screen.getAllByRole('listitem');
    expect(cards.map(c => within(c).getByRole('heading').textContent)).toEqual(['Client A', 'Tech A', 'Client B', 'Tech B']);
    expect(cards.map(c => within(c).getByRole('button').textContent)).toEqual(['Fix', 'Review', 'Trim', 'Review']);
    expect(within(cards[2]).getByText('Client B detail')).toBeInTheDocument();
  });

  it('Fix calls onMeetPace with behind, Trim with over, Review calls onReviewStaff', () => {
    const props = setup();
    const cards = screen.getAllByRole('listitem');
    fireEvent.click(within(cards[0]).getByRole('button', { name: 'Fix' }));
    expect(props.onMeetPace).toHaveBeenLastCalledWith('c1', 'behind');
    fireEvent.click(within(cards[2]).getByRole('button', { name: 'Trim' }));
    expect(props.onMeetPace).toHaveBeenLastCalledWith('c2', 'over');
    fireEvent.click(within(cards[1]).getByRole('button', { name: 'Review' }));
    fireEvent.click(within(cards[3]).getByRole('button', { name: 'Review' }));
    expect(props.onReviewStaff).toHaveBeenCalledTimes(2);
    expect(props.onMeetPace).toHaveBeenCalledTimes(2);
  });
});

describe('CompliantBuild, the ritual card', () => {
  it('renders exactly the one ritual it is given', () => {
    setup({ ritual: rituals.friday });
    expect(screen.getByText('Close out the week')).toBeInTheDocument();
    expect(screen.queryByText('Accommodate a request')).not.toBeInTheDocument();
    expect(screen.queryByText('Review the coming week')).not.toBeInTheDocument();
  });

  it('routes a ritual item and the call to action through onGo', () => {
    const props = setup({ ritual: rituals.midweek });
    fireEvent.click(screen.getByRole('button', { name: /2 to-dos open/ }));
    expect(props.onGo).toHaveBeenLastCalledWith('todos');
    fireEvent.click(screen.getByRole('button', { name: 'Ask SAssi' }));
    expect(props.onGo).toHaveBeenLastCalledWith('assistant');
  });
});

describe('CompliantBuild, empty states', () => {
  it('says all clear only with active entities and no gaps', () => {
    setup({ agenda: agendaOf([], 100, 5) });
    expect(screen.getByText('All clear')).toBeInTheDocument();
    expect(screen.getByText('100%')).toBeInTheDocument();
    expect(screen.queryAllByRole('listitem')).toHaveLength(0);
  });

  it('shows a checking state, not all clear, while compliance is pending', () => {
    setup({ agenda: EMPTY_AGENDA, isPending: true });
    expect(screen.getByText('Checking compliance')).toBeInTheDocument();
    expect(screen.queryByText('All clear')).not.toBeInTheDocument();
    expect(screen.queryByRole('progressbar')).not.toBeInTheDocument();
  });

  it('with no active entities it says none are active, not all clear', () => {
    setup({ agenda: EMPTY_AGENDA });
    expect(screen.getByText('No active cases or staff this month')).toBeInTheDocument();
    expect(screen.queryByText('All clear')).not.toBeInTheDocument();
    expect(screen.queryByRole('progressbar')).not.toBeInTheDocument();
  });
});

describe('CompliantBuild, the header', () => {
  it('the Activity button opens the activity log', () => {
    const props = setup();
    fireEvent.click(screen.getByRole('button', { name: /Activity/ }));
    expect(props.onOpenActivity).toHaveBeenCalledTimes(1);
  });

  it('hides the Activity button without a handler', () => {
    setup({ onOpenActivity: undefined });
    expect(screen.queryByRole('button', { name: /Activity/ })).not.toBeInTheDocument();
  });
});
