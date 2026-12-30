/**
 * Demo data for the work sections (EXPO_PUBLIC_WS_MOCK=1): made-up approvals,
 * quotations, problems and notifications, in memory. Nothing is sent anywhere.
 * Amounts are fixed demo figures, never worked out here.
 */
import { ApiError } from './http';
import type {
  BankTransfer, InboxItem, PaymentRequest, Problem, ProblemRow, Quotation, WorkApi,
} from './work';
import { OVERDUE_REASONS } from '../lib/overdue';
import { mockWorkOrder, setMockWorkOrder } from './mock';
import type { Frame, WorkOrder } from './types';

const wait = (ms = 200) => new Promise((r) => setTimeout(r, ms));
const ago = (h: number) => new Date(Date.now() - h * 3600_000).toISOString();
const ahead = (h: number) => new Date(Date.now() + h * 3600_000).toISOString();

function quote(id: string, n: number, over: Partial<Quotation>): Quotation {
  return {
    id, number: `Q-2026-${n}`, version: 1, status: 'open', hold: null,
    customer: { name: 'Customer', phone: '+91 98450 00000', city: 'Bengaluru' },
    items: [{ name: 'Item', variantLabel: null, quantity: 1, price: 10000, listPrice: 10000, custom: false }],
    subtotal: 10000, discount: null, totalAmount: 10000,
    approval: { state: 'not_needed', percent: null, threshold: 10, priceKey: null, reason: null, requestedByName: null, requestedAt: null, decidedByName: null, decidedAt: null },
    notes: '', validUntil: ahead(24 * 6), salesPerson: 'Rahul (GTM)', orderId: null, createdAt: ago(5),
    ...over,
  };
}

/** Quotations the demo "server" saved from the quotation form (salesMock); they win over the fixed ones. */
const savedQuotations = new Map<string, Quotation>();
export function mockSaveQuotation(q: Quotation): void {
  savedQuotations.set(q.id, q);
}

const demoFile = (f: Frame) => ({ url: f.uri, name: f.name || 'photo.jpg', mime: f.mimeType, size: f.size ?? 0, kind: f.mimeType.split('/')[0], canRemove: true });

export function createMockWorkApi(): WorkApi {
  let inbox: InboxItem[] = [
    { id: 'n1', kind: 'assigned', task: { id: 't1', code: 'T-118', title: 'Call back Mr. Iyer about the Hilux bumper' }, project: null, by: { id: 'u2', name: 'Priya (Head)' }, text: 'gave you this task', read: false, at: ago(0.4), canOpen: true },
    { id: 'n2', kind: 'comment', task: { id: 't2', code: 'T-117', title: 'Order AB-10421 — courier pickup' }, project: null, by: { id: 'u3', name: 'Arun' }, text: '“Courier says pickup at 4 pm.”', read: false, at: ago(2), canOpen: true },
    { id: 'n3', kind: 'due', task: { id: 't3', code: 'T-109', title: 'Send GST invoice to Shree Motors' }, project: null, by: null, text: 'is due today', read: true, at: ago(20), canOpen: true },
  ];

  let problems: Problem[] = [
    {
      id: 'p1', title: 'Courier app shows “delivered” but customer has not received', status: 'trying', statusLabel: 'Trying fixes',
      by: 'Demo Staff', mine: true, teamLabel: 'Operations', attemptCount: 1, createdAt: ago(30), updatedAt: ago(3), resolvedAt: null, canEdit: true,
      description: 'Happened twice this week with the same courier in Pune.', resolution: '',
      attempts: [{ id: 'a1', text: 'Called courier hub, raised a trace request.', outcome: 'partly', outcomeLabel: 'Partly', by: 'Demo Staff', at: ago(3) }], files: [],
    },
    {
      id: 'p2', title: 'Payment link expired before the customer paid', status: 'resolved', statusLabel: 'Solved',
      by: 'Rahul', mine: false, teamLabel: 'GTM', attemptCount: 2, createdAt: ago(120), updatedAt: ago(70), resolvedAt: ago(70), canEdit: false,
      description: '', resolution: 'Send a fresh link from the order page — the old one cannot be reused.', attempts: [], files: [],
      resolutionPreview: 'Send a fresh link from the order page — the old one cannot be reused.',
    },
  ];

  let quotations: Quotation[] = [
    quote('q1', 311, {
      customer: { name: 'Karthik Rao', phone: '+91 98450 11122', city: 'Mysuru' },
      items: [
        { name: 'Bushwacker Pocket Style Fender Flares', variantLabel: 'Thar 2023', quantity: 1, price: 42500, listPrice: 48000, custom: false },
        { name: 'Fitting at partner garage', variantLabel: null, quantity: 1, price: 2500, listPrice: null, custom: true },
      ],
      subtotal: 50500, discount: { percent: 11, reason: 'Repeat customer' }, totalAmount: 45000,
      approval: { state: 'pending', percent: 11.5, threshold: 10, priceKey: 'k1', reason: 'Repeat customer, matching a dealer quote', requestedByName: 'Rahul', requestedAt: ago(1), decidedByName: null, decidedAt: null, canDecide: true },
    }),
    quote('q2', 309, {
      customer: { name: 'Sneha Pillai', phone: '+91 99000 22211', city: 'Kochi' },
      items: [{ name: 'Rhino-Rack Pioneer Platform', variantLabel: '1528 × 1236', quantity: 1, price: 68900, listPrice: 68900, custom: false }],
      subtotal: 68900, totalAmount: 68900, status: 'on_hold',
      hold: { until: ahead(26), note: 'Checking with spouse', by: 'Rahul', due: false },
    }),
    quote('q4', 312, {
      customer: { name: 'Demo Spares', phone: '+91 98000 00401', city: 'Kochi' }, salesPerson: null,
      items: [{ name: 'Sheet for car door', variantLabel: null, quantity: 250, price: 180, listPrice: 180, custom: false }],
      subtotal: 45000, totalAmount: 45000,
      partner: { companyName: 'Demo Spares', note: 'Need these before the 5th, please.', requestedAt: ago(2), unclaimed: true, shared: false, sharedAt: null, sharedByName: null },
    }),
    quote('q3', 305, { customer: { name: 'Faizal Khan', phone: '+91 97400 33344', city: 'Bengaluru' }, status: 'accepted', orderId: 'o1' }),
  ];

  let payments: PaymentRequest[] = [
    {
      id: 'pr1', number: 'PR-0412', kind: 'supplier', statusLabel: 'Waiting for approval', teamLabel: 'Procurement', requestedBy: 'Vikram',
      amount: 38250, category: 'supplier', categoryLabel: 'Supplier payment', description: 'Advance for 2 × fender flare kits',
      payee: { name: 'India Motor Stores', method: 'bank' }, order: { id: 'o1', number: 'AB-10421' }, itemNames: ['Fender flares'],
      margin: null, rev: 3, createdAt: ago(4), can: { approve: true, decline: true },
    },
    {
      id: 'pr2', number: 'PR-0409', kind: 'expense', statusLabel: 'Waiting for approval', teamLabel: 'Operations', requestedBy: 'Arun',
      amount: 1850, category: 'courier', categoryLabel: 'Courier', description: 'Porter to Whitefield for an urgent delivery',
      payee: { name: 'Arun', method: 'upi' }, order: { id: 'o2', number: 'AB-10418' }, itemNames: [],
      margin: { below: true, pct: 6.2, minPct: 12, reason: 'Customer was promised free delivery' }, rev: 1, createdAt: ago(9), can: { approve: true, decline: true },
    },
  ];

  let transfers: BankTransfer[] = [
    {
      id: 'bt1', orderId: 'o3', orderNumber: 'AB-10425', customer: { name: 'Meera Nair', city: 'Chennai' }, salesPerson: 'Rahul',
      amount: 45000, reference: 'UTR 4021 7781 2231', paidOn: new Date().toISOString().slice(0, 10), note: 'NEFT from HDFC',
      status: 'pending', statusLabel: 'Waiting for accounts', recordedBy: 'Rahul', recordedAt: ago(1.5), files: [{ id: 'f1', name: 'screenshot.jpg' }],
      can: { confirm: true, reject: true },
    },
  ];

  const page = <T,>(rows: T[]) => ({ rows, nextCursor: null as string | null });
  const row = (p: Problem): ProblemRow => p;
  const find = <T extends { id: string }>(list: T[], id: string) => {
    const hit = list.find((x) => x.id === id);
    if (!hit) throw new ApiError('Not found.', 404);
    return hit;
  };
  const noOrder = (): WorkOrder => {
    throw new ApiError('Parcel updates are not in the demo. Use a test backend.', 409);
  };

  return {
    async taskSummary() {
      await wait();
      return { late: 2, today: 3, inbox: inbox.filter((i) => !i.read).length, assignedComments: 1, inProgress: 4, doneWeek: 9, approvals: 1 };
    },
    async teamOverview() {
      await wait(300);
      return {
        team: 'sales',
        counts: { open: 23, late: 4, today: 6, nextWeek: 8, noDate: 3, unassigned: 2, doneWeek: 31 },
        capped: false,
        byStatus: [
          { status: 'todo', label: 'To do', count: 11 },
          { status: 'in_progress', label: 'In progress', count: 9 },
          { status: 'waiting', label: 'Waiting', count: 3 },
        ],
        people: [
          { id: 'u1', name: 'Rahul', open: 8, late: 2 },
          { id: 'u2', name: 'Divya', open: 6, late: 1 },
          { id: 'u3', name: 'Imran', open: 5, late: 1 },
          { id: 'u4', name: 'Neha', open: 2, late: 0 },
        ],
        morePeople: 0,
        late: [
          { id: 't9', code: 'T-101', title: 'Follow up Shree Motors B2B quote', dueOn: '2026-11-28' },
          { id: 't8', code: 'T-099', title: 'Collect GST number from Karthik Rao', dueOn: '2026-11-29' },
        ],
      };
    },

    async inbox({ unread }) {
      await wait();
      const items = unread ? inbox.filter((i) => !i.read) : inbox;
      return { items, nextCursor: null, unread: inbox.filter((i) => !i.read).length };
    },
    async inboxRead(id) {
      await wait(100);
      inbox = inbox.map((i) => (i.id === id ? { ...i, read: true } : i));
    },
    async inboxReadAll() {
      await wait(150);
      inbox = inbox.map((i) => ({ ...i, read: true }));
    },

    async problems({ tab, filters, q = filters?.q }) {
      await wait();
      const word = q?.trim().toLowerCase();
      const rows = problems
        .filter((p) => (tab === 'mine' ? p.mine : tab === 'solved' ? p.status === 'resolved' : true))
        .filter((p) => !word || p.title.toLowerCase().includes(word))
        .map(row);
      const { nextCursor } = page(rows);
      return { problems: rows, nextCursor };
    },
    async problem(id) {
      await wait();
      return find(problems, id);
    },
    async createProblem({ title, description, files = [] }) {
      await wait(250);
      const p: Problem = {
        id: `p${problems.length + 1}`, title: title.trim(), status: 'open', statusLabel: 'Open', by: 'Demo Staff', mine: true,
        teamLabel: 'GTM', attemptCount: 0, createdAt: new Date().toISOString(), updatedAt: new Date().toISOString(), resolvedAt: null,
        canEdit: true, description: description.trim(), resolution: '', attempts: [], files: files.map(demoFile),
      };
      problems = [p, ...problems];
      return p;
    },
    async addAttempt(id, { text, outcome }) {
      await wait(200);
      const p = find(problems, id);
      const label = outcome === 'worked' ? 'Worked' : outcome === 'partly' ? 'Partly' : 'Did not work';
      const next: Problem = {
        ...p, status: p.status === 'open' ? 'trying' : p.status, statusLabel: p.status === 'open' ? 'Trying fixes' : p.statusLabel,
        attempts: [...p.attempts, { id: `a${Date.now()}`, text, outcome, outcomeLabel: label, by: 'Demo Staff', at: new Date().toISOString() }],
        attemptCount: p.attemptCount + 1,
      };
      problems = problems.map((x) => (x.id === id ? next : x));
      return next;
    },
    async resolveProblem(id, resolution) {
      await wait(200);
      const p = find(problems, id);
      const next: Problem = { ...p, status: 'resolved', statusLabel: 'Solved', resolution, resolvedAt: new Date().toISOString() };
      problems = problems.map((x) => (x.id === id ? next : x));
      return next;
    },
    async reopenProblem(id) {
      await wait(200);
      const p = find(problems, id);
      const next: Problem = { ...p, status: 'trying', statusLabel: 'Trying fixes', resolvedAt: null };
      problems = problems.map((x) => (x.id === id ? next : x));
      return next;
    },

    async updateProblem(id, { title, description }) {
      await wait(200);
      if (!title.trim()) throw new ApiError('Give the problem a title.', 400);
      const next: Problem = { ...find(problems, id), title: title.trim(), description: description.trim() };
      problems = problems.map((x) => (x.id === id ? next : x));
      return next;
    },
    async removeProblemFile(id, url) {
      await wait(200);
      const p = find(problems, id);
      const next: Problem = { ...p, files: p.files.filter((f) => f.url !== url) };
      problems = problems.map((x) => (x.id === id ? next : x));
      return next;
    },
    async addProblemFiles(id, files) {
      await wait(400);
      const p = find(problems, id);
      if (p.files.length + files.length > 20) throw new ApiError('A problem can hold up to 20 files.', 400);
      const next: Problem = { ...p, files: [...p.files, ...files.map(demoFile)] };
      problems = problems.map((x) => (x.id === id ? next : x));
      return next;
    },

    async quotations({ tab, filters, q = filters?.q }) {
      await wait();
      const word = q?.trim().toLowerCase();
      const rows = [...savedQuotations.values(), ...quotations.filter((x) => !savedQuotations.has(x.id))]
        .filter((x) => (!tab || tab === 'all' ? true : tab === 'carkart' ? !!x.partner?.unclaimed && x.status === 'open' : tab === 'approval' ? x.approval.state === 'pending' : tab === 'open' ? x.status === 'open' : x.status === tab))
        .filter((x) => !word || `${x.number} ${x.customer.name}`.toLowerCase().includes(word));
      return { quotations: rows, nextCursor: null };
    },
    async quotation(id) {
      await wait();
      return savedQuotations.get(id) ?? find(quotations, id);
    },
    async decideDiscount(id, { decision }) {
      await wait(250);
      const x = find(quotations, id);
      const next: Quotation = {
        ...x,
        approval: { ...x.approval, state: decision === 'approve' ? 'approved' : 'rejected', decidedByName: 'Demo Staff', decidedAt: new Date().toISOString(), canDecide: false },
      };
      quotations = quotations.map((y) => (y.id === id ? next : y));
      return next;
    },

    async quotationPdf() {
      await wait();
      throw new ApiError('The PDF is not in the demo. Use a test backend.', 409);
    },

    async payments() {
      await wait();
      return { requests: payments, nextCursor: null, summary: { count: payments.length, capped: false } };
    },
    async decidePayment(r) {
      await wait(250);
      payments = payments.filter((p) => p.id !== r.id);
    },
    async bankTransfers(_cursor, status = 'pending') {
      await wait();
      const rows = status === 'all' ? transfers : transfers.filter((t) => t.status === status);
      return { transfers: rows, nextCursor: null, summary: { count: rows.length } };
    },
    async confirmTransfer(id) {
      await wait(250);
      transfers = transfers.filter((t) => t.id !== id);
    },
    async rejectTransfer(id) {
      await wait(250);
      transfers = transfers.filter((t) => t.id !== id);
    },

    addParcelStep: async () => noOrder(),
    setParcelEta: async () => noOrder(),
    markDelivered: async () => noOrder(),
    async giveOverdueReason(orderId, shipmentId, input) {
      await wait();
      const o = mockWorkOrder(orderId);
      const given = { code: input.code, label: OVERDUE_REASONS.find((r) => r.value === input.code)!.label, note: input.note.trim(), by: 'Demo Staff', at: new Date().toISOString() };
      const next = { ...o, parcels: o.parcels.map((p) => (p.id !== shipmentId ? p : {
        ...p,
        overdueReason: { ...given, text: given.note ? `${given.label} — ${given.note}` : given.label },
        overdueReasonHistory: [{ ...given, forDate: input.expectedDate }, ...(p.overdueReasonHistory ?? [])],
      })) };
      setMockWorkOrder(next);
      return next;
    },
    undoDelivered: async () => noOrder(),
  };
}
