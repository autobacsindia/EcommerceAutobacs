/**
 * The contact form's fields. Their class string is built from two concatenated
 * halves; a missing space at the join once glued `py-3` and `text-ink` into one
 * unknown class, so every field lost its padding and its text colour.
 */
import { fireEvent, render, screen } from '@testing-library/react';
import apiClient from '@/lib/api';
import ContactForm from './ContactForm';

jest.mock('@/context/AuthContext', () => ({ useAuth: () => ({ user: null }) }));
jest.mock('@/lib/api', () => ({ __esModule: true, default: { post: jest.fn() } }));

it('every field keeps its padding and text colour as separate classes', () => {
  render(<ContactForm />);
  const fields = [
    screen.getByLabelText(/name/i),
    screen.getByLabelText(/email/i),
    screen.getByLabelText(/subject/i),
    screen.getByLabelText(/message/i),
  ];
  for (const field of fields) {
    const classes = field.className.split(/\s+/);
    expect(classes).toEqual(expect.arrayContaining(['py-3', 'text-ink']));
    expect(classes.some((c) => /\d[a-z]+-/.test(c) && !c.includes('['))).toBe(false);
  }
});

const type = (label: RegExp, value: string) => fireEvent.change(screen.getByLabelText(label), { target: { value } });
const send = () => fireEvent.click(screen.getByRole('button', { name: 'Send message' }));

it('a mistyped email is explained and nothing is sent; the corrected form goes through once', async () => {
  const post = (apiClient.post as jest.Mock).mockResolvedValue({ data: { reference: 'ABI-1' } });
  render(<ContactForm />);
  type(/message/i, 'Does it fit?');
  type(/email/i, 'test@gmail');
  send();
  expect(screen.getByRole('alert')).toHaveTextContent('valid email address');
  expect(post).not.toHaveBeenCalled();

  type(/email/i, 'test@example.com');
  send();
  expect(await screen.findByText('ABI-1')).toBeInTheDocument();
  expect(post).toHaveBeenCalledTimes(1);
});

it('an empty message is explained', () => {
  (apiClient.post as jest.Mock).mockClear();
  render(<ContactForm />);
  type(/email/i, 'test@example.com');
  send();
  expect(screen.getByRole('alert')).toHaveTextContent('write your message');
  expect(apiClient.post).not.toHaveBeenCalled();
});
