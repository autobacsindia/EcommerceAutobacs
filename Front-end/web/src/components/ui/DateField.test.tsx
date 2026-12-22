import { useState } from 'react';
import { fireEvent, render, screen, within } from '@testing-library/react';
import '@testing-library/jest-dom';
import { DateField, DateTimeField, DatePickerButton } from './DateField';
import { pressLikeABrowser } from '@/test-utils/pickDay';
import { autoSlash, dateInWords, formatDayFirst, parseDayFirst, rangeProblem } from '@/lib/dayFirstDate';

/** Types like a person: one character at a time, onto what the box shows now. */
function typeInto(el: HTMLElement, text: string) {
  for (const ch of text) fireEvent.change(el, { target: { value: (el as HTMLInputElement).value + ch } });
}

/**
 * 12 Dec 2026: on a US-English Windows PC a native date box read `08/12/2026` as
 * 12 August and a payout was refused. These boxes read day first everywhere.
 */

describe('dayFirstDate helpers', () => {
  it('reads day first, whatever the separator', () => {
    expect(parseDayFirst('08/12/2026')).toBe('2026-12-08');
    expect(parseDayFirst('8/12/2026')).toBe('2026-12-08');
    expect(parseDayFirst('08-12-2026')).toBe('2026-12-08');
    expect(parseDayFirst('08.12.2026')).toBe('2026-12-08');
    expect(parseDayFirst('08122026')).toBe('2026-12-08');
    expect(parseDayFirst('2026-12-08')).toBe('2026-12-08'); // year first: unambiguous
    expect(parseDayFirst('2026-02-31')).toBeNull();
  });

  it('refuses dates that are not real or not whole', () => {
    expect(parseDayFirst('31/02/2026')).toBeNull();
    expect(parseDayFirst('29/02/2025')).toBeNull();
    expect(parseDayFirst('29/02/2024')).toBe('2024-02-29');
    expect(parseDayFirst('12/13/2026')).toBeNull(); // US order: no 13th month
    expect(parseDayFirst('08/12/26')).toBeNull(); // two-digit year is ambiguous
    expect(parseDayFirst('08/12')).toBeNull();
    expect(parseDayFirst('')).toBeNull();
  });

  it('formats and words', () => {
    expect(formatDayFirst('2026-12-08')).toBe('08/12/2026');
    expect(dateInWords('2026-12-08')).toBe('8 December 2026');
    expect(formatDayFirst('nope')).toBe('');
  });

  it('adds slashes only while typing forwards', () => {
    expect(autoSlash('08', '0')).toBe('08/');
    expect(autoSlash('08/12', '08/1')).toBe('08/12/');
    expect(autoSlash('08', '08/')).toBe('08'); // backspace over the slash
  });

  it('explains a day outside the range', () => {
    expect(rangeProblem('2026-12-01', '2026-12-05')).toBe('Choose 5 December 2026 or later.');
    expect(rangeProblem('2026-12-09', undefined, '2026-12-08')).toBe('Choose 8 December 2026 or earlier.');
    expect(rangeProblem('2026-12-08', '2026-12-08', '2026-12-08')).toBe('');
  });
});

function Controlled({ initial = '', onValue, ...rest }: { initial?: string; onValue?: (v: string) => void; min?: string; max?: string; required?: boolean }) {
  const [v, setV] = useState(initial);
  return (
    <>
      <label htmlFor="d">Date paid</label>
      <DateField id="d" value={v} onChange={(next) => { setV(next); onValue?.(next); }} {...rest} />
      <output data-testid="value">{v}</output>
    </>
  );
}

describe('DateField', () => {
  it('typing 08/12/2026 sends 2026-12-08 and shows it in words', () => {
    render(<Controlled />);
    typeInto(screen.getByLabelText('Date paid'), '08122026');
    expect(screen.getByLabelText('Date paid')).toHaveValue('08/12/2026');
    expect(screen.getByTestId('value')).toHaveTextContent('2026-12-08');
    expect(screen.getByText('8 December 2026')).toBeInTheDocument();
  });

  it('accepts typed slashes too', () => {
    render(<Controlled />);
    typeInto(screen.getByLabelText('Date paid'), '8/12/2026');
    expect(screen.getByTestId('value')).toHaveTextContent('2026-12-08');
    expect(screen.getByLabelText('Date paid')).toHaveValue('8/12/2026');
  });

  it('does not double the slash when the user types it after the auto one', () => {
    render(<Controlled />);
    typeInto(screen.getByLabelText('Date paid'), '08/12/2026');
    expect(screen.getByLabelText('Date paid')).toHaveValue('08/12/2026');
    expect(screen.getByTestId('value')).toHaveTextContent('2026-12-08');
  });

  it('shows an existing ISO value day first', () => {
    render(<Controlled initial="2026-08-12" />);
    expect(screen.getByLabelText('Date paid')).toHaveValue('12/08/2026');
    expect(screen.getByText('12 August 2026')).toBeInTheDocument();
  });

  it('rejects a date that is not real: sends empty, says why, blocks the form', () => {
    const seen: string[] = [];
    render(<Controlled onValue={(v) => seen.push(v)} />);
    const box = screen.getByLabelText('Date paid');
    typeInto(box, '31022026');
    fireEvent.blur(box);
    expect(screen.getByTestId('value')).toHaveTextContent('');
    expect(seen.every((v) => v === '')).toBe(true);
    expect(screen.getByText(/Not a real date/)).toBeInTheDocument();
    expect(box).toHaveAttribute('aria-invalid', 'true');
    expect((box as HTMLInputElement).validity.valid).toBe(false);
  });

  it('blocks a day after max (form validity) but still reports it, like a native box', () => {
    render(<Controlled max="2026-12-12" />);
    const box = screen.getByLabelText('Date paid');
    typeInto(box, '13122026');
    expect(screen.getByText('Choose 12 December 2026 or earlier.')).toBeInTheDocument();
    expect((box as HTMLInputElement).validity.valid).toBe(false);
  });

  it('a value reset by the parent replaces the typed text', () => {
    function Resettable() {
      const [v, setV] = useState('2026-12-08');
      return (<><DateField aria-label="d" value={v} onChange={setV} /><button type="button" onClick={() => setV('')}>reset</button></>);
    }
    render(<Resettable />);
    fireEvent.click(screen.getByText('reset'));
    expect(screen.getByLabelText('d')).toHaveValue('');
  });

  it('the calendar picks a day and shows it day first', () => {
    render(<Controlled initial="2026-12-01" />);
    fireEvent.click(screen.getByRole('button', { name: 'Open calendar' }));
    const dialog = screen.getByRole('dialog', { name: 'Choose a date' });
    expect(dialog).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: '8 December 2026' }));
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    expect(screen.getByLabelText('Date paid')).toHaveValue('08/12/2026');
    expect(screen.getByTestId('value')).toHaveTextContent('2026-12-08');
  });

  it('the calendar moves by keyboard and disables days outside min/max', () => {
    render(<Controlled initial="2026-12-08" min="2026-12-05" max="2026-12-20" />);
    fireEvent.click(screen.getByRole('button', { name: 'Open calendar' }));
    expect(screen.getByRole('button', { name: '4 December 2026' })).toBeDisabled();
    expect(screen.getByRole('button', { name: '21 December 2026' })).toBeDisabled();
    expect(screen.getByRole('button', { name: '8 December 2026' })).toHaveFocus();
    fireEvent.keyDown(screen.getByRole('button', { name: '8 December 2026' }), { key: 'ArrowRight' });
    expect(screen.getByRole('button', { name: '9 December 2026' })).toHaveFocus();
    fireEvent.click(screen.getByRole('button', { name: '9 December 2026' }));
    expect(screen.getByTestId('value')).toHaveTextContent('2026-12-09');
  });

  it('Escape closes the calendar without changing the date', () => {
    render(<Controlled initial="2026-12-08" />);
    fireEvent.click(screen.getByRole('button', { name: 'Open calendar' }));
    fireEvent.keyDown(screen.getByRole('dialog'), { key: 'Escape' });
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    expect(screen.getByTestId('value')).toHaveTextContent('2026-12-08');
  });

  it('posts the ISO value under its name in a form', () => {
    const { container } = render(<form><DateField aria-label="d" name="paidAt" defaultValue="2026-12-08" /></form>);
    const hidden = container.querySelector('input[type="hidden"][name="paidAt"]') as HTMLInputElement;
    expect(hidden.value).toBe('2026-12-08');
    expect(screen.getByLabelText('d')).toHaveValue('08/12/2026');
  });
});

describe('DateField calendar icon (22 Dec 2026: could not be clicked in Tasks)', () => {
  /** The Tasks quick-add / sub-task pattern: the box shows while focused or filled. */
  function ChipThenBox() {
    const [dating, setDating] = useState(false);
    const [day, setDay] = useState('');
    return dating || day
      ? <DateField aria-label="Due date" value={day} onChange={setDay} onBlur={() => setDating(false)} autoFocus={!day} />
      : <button type="button" onClick={() => setDating(true)}>Add dates</button>;
  }

  it('pressing the icon keeps the focus in the box, opens the calendar, and the picked day sticks', () => {
    render(<><ChipThenBox /><button type="button">Elsewhere</button></>);
    fireEvent.click(screen.getByRole('button', { name: 'Add dates' }));
    const box = screen.getByLabelText('Due date');
    expect(box).toHaveFocus();
    pressLikeABrowser(screen.getByRole('button', { name: 'Open calendar' }));
    expect(screen.getByLabelText('Due date')).toBeInTheDocument();
    const calendar = screen.getByRole('dialog', { name: 'Choose a date' });
    fireEvent.change(within(calendar).getByLabelText('Year'), { target: { value: '2030' } });
    fireEvent.change(within(calendar).getByLabelText('Month'), { target: { value: '3' } });
    // Focus moves into the calendar: still inside the field, so the box stays.
    const day = within(calendar).getByRole('button', { name: dateInWords('2030-03-15') });
    day.focus();
    expect(screen.getByLabelText('Due date')).toBeInTheDocument();
    pressLikeABrowser(day);
    expect(screen.getByLabelText('Due date')).toHaveValue('15/03/2030');
    expect(screen.queryByRole('dialog', { name: 'Choose a date' })).toBeNull();
  });

  it('leaving the field for something else still tells the parent', () => {
    const onBlur = jest.fn();
    render(<><DateField aria-label="Due" value="" onChange={() => {}} onBlur={onBlur} /><button type="button">Elsewhere</button></>);
    const box = screen.getByLabelText('Due');
    box.focus();
    fireEvent.blur(box, { relatedTarget: screen.getByRole('button', { name: 'Open calendar' }) });
    expect(onBlur).not.toHaveBeenCalled();
    fireEvent.blur(box, { relatedTarget: screen.getByRole('button', { name: 'Elsewhere' }) });
    expect(onBlur).toHaveBeenCalledTimes(1);
  });
});

describe('DateTimeField', () => {
  it('combines a day-first date and a time into YYYY-MM-DDTHH:mm', () => {
    const seen: string[] = [];
    function C() {
      const [v, setV] = useState('');
      return <DateTimeField aria-label="Starts" value={v} onChange={(n) => { setV(n); seen.push(n); }} />;
    }
    render(<C />);
    typeInto(screen.getByLabelText('Starts'), '08122026');
    expect(seen.at(-1) ?? '').toBe(''); // no time yet
    fireEvent.change(screen.getByLabelText('Time'), { target: { value: '15:30' } });
    expect(seen.at(-1)).toBe('2026-12-08T15:30');
    expect(screen.getByText('8 December 2026, 3:30 pm')).toBeInTheDocument();
  });

  it('a pasted ISO date-time fills both boxes at once', () => {
    const seen: string[] = [];
    render(<DateTimeField aria-label="Starts" value="" onChange={(n) => seen.push(n)} />);
    fireEvent.change(screen.getByLabelText('Starts'), { target: { value: '2026-12-08T15:30' } });
    expect(seen).toEqual(['2026-12-08T15:30']);
    expect(screen.getByLabelText('Starts')).toHaveValue('08/12/2026');
    expect(screen.getByLabelText('Time')).toHaveValue('15:30');
  });

  it('shows an existing value', () => {
    render(<DateTimeField aria-label="Ends" value="2026-08-12T09:05" onChange={() => {}} />);
    expect(screen.getByLabelText('Ends')).toHaveValue('12/08/2026');
    expect(screen.getByLabelText('Time')).toHaveValue('09:05');
  });
});

describe('DatePickerButton', () => {
  it('opens the calendar and sends the picked day', () => {
    const onPick = jest.fn();
    render(<DatePickerButton aria-label="Set due date" value="2026-12-01" onPick={onPick}>Due</DatePickerButton>);
    fireEvent.click(screen.getByRole('button', { name: 'Set due date' }));
    fireEvent.click(screen.getByRole('button', { name: '15 December 2026' }));
    expect(onPick).toHaveBeenCalledWith('2026-12-15');
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
  });

  it('offers Clear only when asked and a day is set', () => {
    const onClear = jest.fn();
    render(<DatePickerButton aria-label="Start date" value="2026-12-01" onPick={() => {}} onClear={onClear}>x</DatePickerButton>);
    fireEvent.click(screen.getByRole('button', { name: 'Start date' }));
    fireEvent.click(screen.getByRole('button', { name: 'Clear' }));
    expect(onClear).toHaveBeenCalled();
  });

  it('a click inside the calendar does not reach the card underneath', () => {
    const onCard = jest.fn();
    render(
      <div onClick={onCard}>
        <DatePickerButton aria-label="Due" value="2026-12-01" onPick={() => {}}>Due</DatePickerButton>
      </div>,
    );
    fireEvent.click(screen.getByRole('button', { name: 'Due' }));
    fireEvent.click(screen.getByRole('button', { name: '3 December 2026' }));
    expect(onCard).not.toHaveBeenCalled();
  });
});
