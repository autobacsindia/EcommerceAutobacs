/**
 * The partnership application form: client checks, the payload, double-submit
 * protection, and the success / server-error / rate-limit states.
 */
import React from 'react';
import { render, screen, fireEvent, waitFor, act } from '@testing-library/react';
import PartnershipForm from './PartnershipForm';

const capture = jest.fn();
jest.mock('@/lib/analytics', () => ({ capture: (...a: unknown[]) => capture(...a) }));
const pushToGtm = jest.fn();
jest.mock('@/lib/gtm', () => ({ pushToGtm: (...a: unknown[]) => pushToGtm(...a) }));
const post = jest.fn();
jest.mock('@/lib/api', () => ({ __esModule: true, default: { post: (...a: unknown[]) => post(...a) } }));

beforeAll(() => { Element.prototype.scrollIntoView = jest.fn(); });
beforeEach(() => { post.mockReset(); capture.mockReset(); pushToGtm.mockReset(); });

const fill = (label: RegExp, value: string) =>
  fireEvent.change(screen.getByLabelText(label), { target: { value } });
const send = () => fireEvent.click(screen.getByRole('button', { name: /send application/i }));

function fillValid() {
  fill(/business name/i, 'Speed Garage');
  fill(/business type/i, 'garage');
  fill(/years in business/i, '6');
  fill(/contact person/i, 'Anil Kumar');
  fill(/mobile number/i, '98765 43210');
  fill(/^email/i, 'anil@speedgarage.test');
  fill(/^city/i, 'Kochi');
  fill(/^state/i, 'Kerala');
  fill(/brands or categories/i, 'Suspension, lighting');
  fill(/^message/i, 'We fit 40 cars a month.');
}

describe('PartnershipForm', () => {
  it('names every missing required field and sends nothing', () => {
    render(<PartnershipForm />);
    send();
    for (const msg of [/business name/i, /business type/i, /contact person/i, /10-digit indian mobile/i,
      /valid email/i, /your city/i, /your state/i, /whole number/i, /brands or categories interest/i]) {
      expect(screen.getAllByText(msg).length).toBeGreaterThan(0);
    }
    expect(post).not.toHaveBeenCalled();
  });

  it('rejects a malformed GSTIN but allows it blank', () => {
    render(<PartnershipForm />);
    fillValid();
    fill(/gstin/i, 'NOT-A-GSTIN');
    send();
    expect(screen.getByText(/doesn’t look like a gstin/i)).toBeInTheDocument();
    expect(post).not.toHaveBeenCalled();
  });

  it('sends the application with a submissionId and the honeypot, then shows success', async () => {
    post.mockResolvedValue({ success: true, message: 'ok' });
    render(<PartnershipForm />);
    fillValid();
    send();
    expect(await screen.findByText(/application received/i)).toBeInTheDocument();
    expect(post).toHaveBeenCalledTimes(1);
    const [url, body] = post.mock.calls[0];
    expect(url).toBe('/partnership');
    expect(body).toMatchObject({
      businessName: 'Speed Garage', businessType: 'garage', contactName: 'Anil Kumar',
      phone: '98765 43210', email: 'anil@speedgarage.test', city: 'Kochi', state: 'Kerala',
      gstin: '', yearsInBusiness: '6', interests: 'Suspension, lighting',
      message: 'We fit 40 cars a month.', website: '',
    });
    expect(body.submissionId).toMatch(/^[A-Za-z0-9-]{8,64}$/);
    expect(pushToGtm).toHaveBeenCalledWith({ event: 'generate_lead', form_name: 'partnership' });
  });

  it('a double click while sending makes one request', async () => {
    let resolve!: (v: unknown) => void;
    post.mockReturnValue(new Promise((r) => { resolve = r; }));
    render(<PartnershipForm />);
    fillValid();
    const form = screen.getByRole('button', { name: /send application/i }).closest('form') as HTMLFormElement;
    fireEvent.submit(form);
    fireEvent.submit(form);
    expect(await screen.findByRole('button', { name: /sending/i })).toBeDisabled();
    expect(post).toHaveBeenCalledTimes(1);
    await act(async () => { resolve({ success: true }); });
    expect(await screen.findByText(/application received/i)).toBeInTheDocument();
  });

  it('a retry after a network error reuses the same submissionId (server dedupes)', async () => {
    post.mockRejectedValueOnce(new Error('Network down')).mockResolvedValueOnce({ success: true });
    render(<PartnershipForm />);
    fillValid();
    send();
    expect(await screen.findByRole('alert')).toHaveTextContent(/network down/i);
    send();
    await screen.findByText(/application received/i);
    expect(post.mock.calls[0][1].submissionId).toBe(post.mock.calls[1][1].submissionId);
  });

  it('shows the server’s field errors against the fields', async () => {
    post.mockRejectedValue({ status: 400, rawData: { message: 'Please check the highlighted fields.', errors: { gstin: 'That GSTIN failed its check-digit test — please re-check it for a typo.' } } });
    render(<PartnershipForm />);
    fillValid();
    fill(/gstin/i, '27AAPFU0939F1ZX');
    send();
    expect(await screen.findByText(/check-digit test/i)).toBeInTheDocument();
    expect(screen.getByRole('alert')).toHaveTextContent(/highlighted fields/i);
    expect(screen.getByRole('button', { name: /send application/i })).not.toBeDisabled();
  });

  it('explains a rate limit in plain words with a phone number', async () => {
    post.mockRejectedValue({ status: 429, rawData: { message: 'Too many' } });
    render(<PartnershipForm />);
    fillValid();
    send();
    await waitFor(() => expect(screen.getByRole('alert')).toHaveTextContent(/too many attempts.*call us/i));
  });
});

describe('state dropdown', () => {
  it('lists real states only (no GST-only buckets) and no duplicates', () => {
    render(<PartnershipForm />);
    const options = [...(screen.getByLabelText(/^state/i) as HTMLSelectElement).options].map((o) => o.value).filter(Boolean);
    expect(options).toContain('Kerala');
    expect(options).not.toContain('Other Territory');
    expect(options).not.toContain('Centre Jurisdiction');
    expect(new Set(options).size).toBe(options.length);
  });
});
