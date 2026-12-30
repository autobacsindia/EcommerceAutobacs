/**
 * An order's journey, one row per product line, as steps an admin can read left
 * to right: Paid → New Order → In Stock → Payment Pending → Ordered From
 * Supplier → Dispatched → Delivered (or, from our own warehouse, New Order →
 * Our Warehouse → Dispatched). Out of stock / refund is a side branch, never a
 * step of the normal flow.
 *
 * Where each line IS comes from the server (`line.stage`, derived from the
 * workflow, parcels and cancellations — Back-end utils/teamWorkflow.js). This
 * file only lays the path out around it and pins who/when onto each step from
 * the workflow history. Pure: no I/O, no clock.
 */
import type { LineStage, WorkOrder } from '@/components/staff/work/types';

export type StepKey = 'paid' | LineStage;
export type StepState = 'done' | 'current' | 'upcoming' | 'skipped';

export type JourneyStep = {
  key: StepKey;
  label: string;
  state: StepState;
  /** When the line reached this step, and who moved it there (from the history). */
  at: string | null;
  by: string | null;
  team: string | null;
  note: string | null;
};

export type JourneyLine = {
  itemId: string;
  name: string;
  quantity: number;
  steps: JourneyStep[];
  /** Out of stock → customer decision → refund approval → cancelled. Null when the line never left the normal path. */
  branch: JourneyStep[] | null;
};

const LABEL: Record<StepKey, string> = {
  paid: 'Paid',
  stock_check: 'New Order',
  to_ship: 'In Stock',
  own_stock: 'Our Warehouse',
  payment_pending: 'Payment Pending',
  with_supplier: 'Ordered From Supplier',
  shipped: 'Dispatched',
  delivered: 'Delivered',
  customer_decision: 'Out of stock — ask customer',
  customer_payment: 'Product changed — customer to pay first',
  preorder_wait: 'Pre-order — do not buy yet',
  accounts_approval: 'Refund — waiting for accounts',
  // The server sends the real label ("Cancelled — refund not sent yet" / "Cancelled — refunded"):
  // a line is cancelled when Accounts approves, which is before any money has moved.
  cancelled: 'Cancelled',
  // The server sends the real label ("Returned — refund pending" / "Returned — refunded").
  returned: 'Returned',
};

const SUPPLIER_PATH: StepKey[] = ['paid', 'stock_check', 'to_ship', 'payment_pending', 'with_supplier', 'shipped', 'delivered'];
/** A pre-order's free-cancel window comes first; after it the line is an ordinary new order. */
const PRE_ORDER_PATH: StepKey[] = ['paid', 'preorder_wait', ...SUPPLIER_PATH.slice(1)];
const WAREHOUSE_PATH: StepKey[] = ['paid', 'stock_check', 'own_stock', 'shipped', 'delivered'];
const BRANCH: StepKey[] = ['customer_decision', 'accounts_approval', 'cancelled'];

/** The history actions that move a line INTO each step (Back-end services/teamWorkflowService.js). */
const ARRIVES_BY: Record<StepKey, string[]> = {
  paid: ['entered'],
  // A changed product starts again from New Order.
  stock_check: ['entered', 'customer_waits', 'stock_undone', 'decision_undone', 'product_changed', 'product_change_paid', 'product_change_absorbed'],
  // A changed supplier puts the item back to "to order" from the new one.
  to_ship: ['stock_in_stock', 'supplier_changed'],
  own_stock: ['stock_own_stock'],
  payment_pending: ['payment_pending'],
  with_supplier: ['stock_ordered'],
  shipped: ['shipped', 'shipped_own'], // narrowed per path in arrival()
  delivered: ['delivered'],
  customer_decision: ['stock_out_of_stock', 'refund_rejected', 'product_change_undone'],
  customer_payment: ['product_change_unpaid'],
  preorder_wait: ['entered'],
  accounts_approval: ['refund_requested'],
  cancelled: ['refund_approved', 'refund_sent'],
  returned: [], // a return is recorded on the order and its return, not in the team workflow history
};

type History = WorkOrder['history'];

/**
 * The latest history entry that moved this line into `key` (order-wide entries
 * count for every line). Dispatch is order-wide but path-specific: a warehouse
 * line leaves with "shipped_own", a supplier line with "shipped" — taking either
 * would stamp one parcel's time on the other line.
 */
function arrival(history: History, itemId: string, key: StepKey, viaWarehouse: boolean) {
  const codes = key === 'shipped' ? [viaWarehouse ? 'shipped_own' : 'shipped'] : ARRIVES_BY[key];
  // The API sends history newest first.
  return history.find((h) => h.code && codes.includes(h.code) && (!h.itemId || h.itemId === itemId)) ?? null;
}

/** Normal-path steps a line can pass by: paying the supplier straight from New Order never visits "In Stock". */
const SKIPPABLE = new Set<StepKey>(['to_ship', 'payment_pending', 'with_supplier']);

function step(history: History, itemId: string, key: StepKey, state: StepState, viaWarehouse = false): JourneyStep {
  const h = state === 'upcoming' ? null : arrival(history, itemId, key, viaWarehouse);
  return {
    key,
    label: LABEL[key],
    // Gone past with nothing recorded for it: skipped, not done.
    state: state === 'done' && !h && SKIPPABLE.has(key) ? 'skipped' : state,
    at: h?.at ?? null,
    by: h ? h.by : null,
    team: h?.team || null,
    note: h?.note || null,
  };
}

/** Stages only the supplier route has: a line in one of these is on that route now, whatever it was before. */
const SUPPLIER_ONLY = new Set<StepKey>(['to_ship', 'payment_pending', 'with_supplier']);
/** History codes that set (or clear) which route a line takes, newest first in the history. */
const ROUTE_CODES = new Map<string, boolean | null>([
  ['stock_own_stock', true],
  ['stock_in_stock', false],
  ['stock_ordered', false],
  ['supplier_changed', false],
  ['payment_pending', false],
  ['stock_undone', null],
  ['decision_undone', null],
  ['product_changed', null],
  ['product_change_unpaid', null],
]);

/**
 * Which path to draw. The CURRENT stage decides first: a line marked "our
 * warehouse" and later moved to a supplier is on the supplier path now, and
 * drawing the warehouse path would leave its stage off the track (every step
 * blank). Only stages both paths share (New Order, Dispatched, Delivered) fall
 * back to the stock decision, then to the latest routing decision in the history.
 */
function isWarehouseLine(stage: LineStage, stock: string | null | undefined, history: History, itemId: string): boolean {
  if (stage === 'own_stock') return true;
  if (SUPPLIER_ONLY.has(stage)) return false;
  if (stock === 'own_stock') return true;
  if (stock === 'in_stock' || stock === 'ordered') return false;
  const last = history.find((h) => h.code && ROUTE_CODES.has(h.code) && h.itemId === itemId);
  return last ? ROUTE_CODES.get(last.code!) === true : false;
}

/**
 * The first step, from the PAYMENT, not from the order having reached the teams: an
 * order let ship before payment gets there unpaid. A part-shipped, even delivered,
 * order still reads "Not paid yet" until the money is confirmed; then "Paid", when it was.
 */
function paidStep(order: JourneyOrder, s: JourneyStep): JourneyStep {
  if (order.paymentStatus !== 'paid' && order.paymentStatus !== 'refunded') {
    return { ...s, label: 'Not paid yet', state: 'upcoming', at: null, by: null, team: null, note: s.note?.startsWith('Pre-order') ? 'Only the pre-order token is paid' : 'Ship before payment' };
  }
  return s.note?.startsWith('Ship before payment')
    ? { ...s, at: order.paidAt ?? null, by: null, team: null, note: 'Shipped before payment' }
    : s;
}

type JourneyOrder = Pick<WorkOrder, 'inWorkflow' | 'lines' | 'history' | 'paymentStatus' | 'paidAt'>;

export function buildJourney(order: JourneyOrder): JourneyLine[] {
  if (!order.inWorkflow) return [];
  const history = order.history || [];

  return order.lines.map((line) => {
    const stage: LineStage = line.stage ?? 'stock_check';
    const viaWarehouse = isWarehouseLine(stage, line.stock, history, line.itemId);
    // A returned line went the whole way to Delivered, then came back: its journey
    // stays, with Returned as the last step.
    const returned = stage === 'returned';
    const basePath = stage === 'preorder_wait' ? PRE_ORDER_PATH : viaWarehouse ? WAREHOUSE_PATH : SUPPLIER_PATH;
    const path: StepKey[] = returned ? [...basePath, 'returned'] : basePath;
    // Changed to a dearer product: out of stock, then waiting for the customer's money.
    const branchPath: StepKey[] = stage === 'customer_payment' ? ['customer_decision', 'customer_payment'] : BRANCH;
    const inBranch = branchPath.includes(stage);
    const wentOutOfStock = history.some((h) => h.code === 'stock_out_of_stock' && h.itemId === line.itemId);

    // On the branch, the normal path stopped at New Order.
    const at = inBranch ? path.indexOf('stock_check') : path.indexOf(stage);
    const finished = stage === 'delivered' || returned;
    const steps = path.map((key, i) => {
      if (inBranch) return step(history, line.itemId, key, i <= at ? 'done' : 'upcoming', viaWarehouse);
      // A stage this path does not know (a newer server stage): the line is in the
      // workflow — never draw a blank track.
      if (at < 0) return step(history, line.itemId, key, key === 'paid' ? 'done' : 'upcoming', viaWarehouse);
      if (i < at || (i === at && finished)) return step(history, line.itemId, key, 'done', viaWarehouse);
      return step(history, line.itemId, key, i === at ? 'current' : 'upcoming', viaWarehouse);
    });

    steps[0] = paidStep(order, steps[0]);

    let branch: JourneyStep[] | null = null;
    if (inBranch) {
      // A cancellation that never went through "out of stock" (an admin cancel)
      // is the last step alone, not a three-step story that did not happen.
      const keys = stage === 'cancelled' && !wentOutOfStock ? (['cancelled'] as StepKey[]) : branchPath;
      const b = keys.indexOf(stage);
      branch = keys.map((key, i) => step(history, line.itemId, key,
        i < b || (i === b && stage === 'cancelled') ? 'done' : i === b ? 'current' : 'upcoming'));
    }

    // Whether the refund has gone out is the server's call (Back-end teamWorkflow.returnedLabel).
    if (returned && line.stageLabel) steps[steps.length - 1] = { ...steps[steps.length - 1], label: line.stageLabel };
    // Same for a cancelled line (teamWorkflow.cancelledLabel): never "refunded" from the client.
    if (stage === 'cancelled' && line.stageLabel && branch?.length) {
      branch[branch.length - 1] = { ...branch[branch.length - 1], label: line.stageLabel };
    }

    return { itemId: line.itemId, name: line.name, quantity: line.quantity, steps, branch };
  });
}
