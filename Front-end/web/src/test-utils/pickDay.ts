import { fireEvent, screen, within } from '@testing-library/react';
import { dateInWords } from '@/lib/dayFirstDate';

/**
 * Picks `iso` (YYYY-MM-DD) from a `DatePickerButton`: opens its calendar, moves to
 * the month and year, clicks the day — what a person does.
 */
export function pickDay(trigger: HTMLElement, iso: string) {
  fireEvent.click(trigger);
  const dialog = screen.getByRole('dialog', { name: 'Choose a date' });
  const [year, month] = iso.split('-').map(Number);
  fireEvent.change(within(dialog).getByLabelText('Year'), { target: { value: String(year) } });
  fireEvent.change(within(dialog).getByLabelText('Month'), { target: { value: String(month) } });
  fireEvent.click(within(dialog).getByRole('button', { name: dateInWords(iso) }));
}
