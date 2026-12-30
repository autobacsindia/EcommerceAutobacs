/** The words for each order status, without colours, so rules files can use them under `node --test`. */
const LABELS: Record<string, string> = {
  awaiting_payment: 'Awaiting payment',
  processing: 'Processing',
  shipped: 'Shipped',
  delivered: 'Delivered',
  returned: 'Returned',
  cancelled: 'Cancelled',
};

export function orderStatusLabel(code: string): string {
  if (LABELS[code]) return LABELS[code];
  const words = code.replace(/_/g, ' ');
  return words.charAt(0).toUpperCase() + words.slice(1);
}
