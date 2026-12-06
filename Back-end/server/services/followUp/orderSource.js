/**
 * Orders as a follow-up source — the adapter every other "hot soup" source
 * (services/hotSoup/sources/*) copies. A source tells the engine:
 *
 *   subject    the FollowUpDelay `subject` its rows carry
 *   department where the heat board files it
 *   alerts     'ladder' (this engine sends remind/due/head/admin) or 'external'
 *              (the item has its own deadline alerts — recorded, never re-sent)
 *   page({ after, limit })   open items, keyset-paged and bounded
 *   cursor(doc)              the keyset position after `doc`
 *   steps(doc, cfg, now)     what the item is waiting on: [{ key, stage, team,
 *                            acceptTeams, itemKind, itemId, itemName, enteredAt,
 *                            dueAt, remindAt, candidate }]
 *   refOf(doc) / rowRef(row) the item's id, from a document / from its row
 *   rowFields(step, doc)     the subject-specific fields of a new row
 *   links(row, role)         where the item opens in the panel
 */
import orderRepository from '../../repositories/orderRepository.js';
import { orderNumber } from '../invoiceService.js';
import { followUpSteps } from './steps.js';
import { orderHref } from './channels.js';

export const orderSource = Object.freeze({
  subject: 'order',
  department: 'orders',
  label: 'Orders',
  alerts: 'ladder',
  page: ({ after, limit }) => orderRepository.findOpenWorkflowPage({ after, limit }),
  cursor: (doc) => ({ enteredAt: doc.workflow.enteredAt, id: doc._id }),
  steps: (doc, cfg) => followUpSteps(doc, cfg),
  refOf: (doc) => doc._id,
  rowRef: (row) => row.order,
  rowFields: (step, doc) => ({ subject: 'order', order: doc._id, orderNumber: orderNumber(doc) }),
  link: (row, role) => orderHref(row.order, role, row.stage),
});
