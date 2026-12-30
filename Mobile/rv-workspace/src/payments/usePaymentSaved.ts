import { useQueryClient } from '@tanstack/react-query';
import type { PayDetail } from '../api';
import { ALL_PAYMENTS_KEY, APPROVALS_KEY, COURIERS_KEY, HOME_KEY, MY_PAYMENTS_KEY, PAY_BATCH_KEY, REIMBURSEMENTS_KEY, SUPPLIER_BILLS_KEY, SUPPLIER_CREDIT_KEY, WORK_QUEUE_KEY } from '../work/keys';

/** After any payment write: the opened payment shows the server's answer, and every list that carries it reads again. */
export function usePaymentSaved() {
  const qc = useQueryClient();
  return (next?: PayDetail) => {
    if (next) qc.setQueryData(['payment-request', next.id], next);
    // The payments box on a task or project that this payment may be linked to.
    void qc.invalidateQueries({ predicate: (x) => (x.queryKey[0] === 'task' || x.queryKey[0] === 'job') && x.queryKey[2] === 'money' });
    return Promise.all([
      ['payment-request'], ['supplier'], // one correction can change every payment of the same transfer
      MY_PAYMENTS_KEY, APPROVALS_KEY, HOME_KEY, COURIERS_KEY, SUPPLIER_CREDIT_KEY, SUPPLIER_BILLS_KEY, ALL_PAYMENTS_KEY, WORK_QUEUE_KEY, PAY_BATCH_KEY, REIMBURSEMENTS_KEY, ['order'], ['orders'],
    ].map((queryKey) => qc.invalidateQueries({ queryKey })));
  };
}
