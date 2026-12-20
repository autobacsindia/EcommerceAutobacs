/**
 * Support requests and consultation bookings — the website's /support,
 * /contact and /consultation pages. A signed-in customer's ticket is linked to
 * the account by the server (from the session, never from the body).
 */
import { api } from './client';
import { toTicket, toTicketMessage, type Ticket, type TicketMessage } from '../account/supportRules';
import { consultationBody, contactBody, type ConsultationForm, type ContactForm } from '../account/formRules';

export async function fetchMyTickets(signal?: AbortSignal): Promise<Ticket[]> {
  const res = await api.get<{ data?: unknown[] }>('/support/tickets/mine', signal);
  return (res.data ?? []).map(toTicket).filter((t): t is Ticket => t !== null);
}

export async function fetchTicket(reference: string, signal?: AbortSignal): Promise<{ ticket: Ticket; messages: TicketMessage[] }> {
  const res = await api.get<{ data?: { ticket?: unknown; messages?: unknown[] } }>(
    `/support/tickets/mine/${encodeURIComponent(reference)}`,
    signal,
  );
  const ticket = toTicket(res.data?.ticket);
  if (!ticket) throw new Error('This request could not be found.');
  return { ticket, messages: (res.data?.messages ?? []).map(toTicketMessage).filter((m): m is TicketMessage => m !== null) };
}

export async function replyToTicket(reference: string, message: string): Promise<void> {
  await api.post(`/support/tickets/mine/${encodeURIComponent(reference)}/reply`, { message: message.trim() });
}

/** Opens a ticket. Resolves with its reference (e.g. "TKT-1234") and the server's sentence. */
export async function openTicket(form: ContactForm, orderId?: string | null): Promise<{ reference: string; message: string }> {
  const res = await api.post<{ message?: string; data?: { reference?: string } }>('/support/tickets', contactBody(form, orderId));
  const reference = res.data?.reference ?? '';
  if (!reference) throw new Error('Your message did not go through. Please try again.');
  return { reference, message: res.message ?? `We've opened request ${reference} and will reply shortly.` };
}

export async function bookConsultation(form: ConsultationForm): Promise<void> {
  const res = await api.post<{ success?: boolean; message?: string }>('/consultation', consultationBody(form));
  if (res.success === false) throw new Error(res.message || 'Your request did not go through. Please try again.');
}
