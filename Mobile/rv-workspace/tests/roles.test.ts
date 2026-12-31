import { accessFor, canOpenOrders, NO_ACCESS, orderListLabel, roleLine } from '../src/lib/roles';
import type { Me, StaffProfile } from '../src/api/types';

const staff = (p: Partial<StaffProfile> & { team: StaffProfile['team'] }): Pick<Me, 'role' | 'staff'> => ({
  role: 'staff',
  staff: { teamLabel: p.team, isHead: false, canSell: false, ...p },
});

describe('accessFor mirrors the RV web menu', () => {
  test('nobody / customers / staff without a team get nothing', () => {
    expect(accessFor(null)).toEqual(NO_ACCESS);
    expect(accessFor({ role: 'customer', staff: null })).toEqual(NO_ACCESS);
    expect(accessFor({ role: 'staff', staff: null })).toEqual(NO_ACCESS);
    // A customer account carrying a stale staff object is still a customer.
    expect(accessFor({ role: 'customer', staff: staff({ team: 'sales', canSell: true }).staff })).toEqual(NO_ACCESS);
  });

  test('GTM head: own/team orders + paid lists + both lead sheets', () => {
    expect(accessFor(staff({ team: 'sales', isHead: true, canSell: true }))).toEqual({
      allowed: true, tasks: true, orderLists: ['mine', 'on_hold', 'processing', 'delivered'], websiteLeads: true, metaLeads: true,
      quotations: true, approvals: false, teamSummary: true,
      delays: true, payments: true, roavPoints: true, bankTransfers: true, googleReviews: true,
      workQueues: ['decisions'], returnQueues: ['mine', 'all'], extraCharges: true, payLater: true, suppliers: false, enquiries: false, siteErrors: false, featureSwitches: false, hotSoup: true,
      handover: true, extraReceived: false, gstInvoices: false, deliveryFees: false,
      refunds: false, paySupplier: true, supplierCredit: false, supplierRatings: false, supplierRate: false, paymentsDesk: false,
      newQuotation: true, customers: false, pastSales: true, salesRatings: true, supplierEdit: false,
      profile: true, myTeam: true, learning: true, priceTools: false, help: true, sprocket: true, marketing: false, partners: false, roavPointsAll: false, salesPlaybook: true,
      couriers: false, courierAdd: false, installers: false, installerSteps: true, installerDelete: false, trainingPaths: true, approvalsTab: true,
      followUps: true, calls: true, salesReport: true, salesCoupons: true, orderClaims: true,
      salesInbox: true, whatsappChats: true, whatsappHide: true, calendar: true, qrCoupons: true, qrEdit: false, productQuestions: true, allPayments: false, adminDesk: false,
    });
  });

  test('GTM lead sells: own orders, no paid lists', () => {
    const a = accessFor(staff({ team: 'sales', canSell: true }));
    expect(a.orderLists).toEqual(['mine', 'on_hold']);
    expect(a.websiteLeads && a.metaLeads).toBe(true);
    expect(a).toMatchObject({ quotations: true, approvals: false, teamSummary: false });
  });

  test('GTM executive: the same as a lead (the server sends canSell: true)', () => {
    expect(accessFor(staff({ team: 'sales', canSell: true, gtmRole: 'executive' })))
      .toEqual(accessFor(staff({ team: 'sales', canSell: true, gtmRole: 'lead' })));
    expect(accessFor(staff({ team: 'sales', canSell: true, gtmRole: 'executive' })).quotations).toBe(true);
  });

  test('customer support: leads only, no orders (the server refuses them)', () => {
    const a = accessFor(staff({ team: 'sales', canSell: false, gtmRole: 'support' }));
    expect(a.orderLists).toEqual([]);
    expect(a.websiteLeads).toBe(true);
    expect(a.quotations).toBe(false);
  });

  test('accounts approve payments and bank transfers; nobody else but the admin does', () => {
    expect(accessFor(staff({ team: 'accounts' })).approvals).toBe(true);
    for (const team of ['procurement', 'operations', 'sales', 'marketing', 'hr'] as const) {
      expect(accessFor(staff({ team, isHead: true, canSell: true })).approvals).toBe(false);
    }
  });

  test('team summary: any team head, never a member', () => {
    expect(accessFor(staff({ team: 'operations', isHead: true })).teamSummary).toBe(true);
    expect(accessFor(staff({ team: 'operations' })).teamSummary).toBe(false);
  });

  test.each(['accounts', 'procurement', 'operations'] as const)('%s: paid lists, no leads', (team) => {
    const a = accessFor(staff({ team }));
    expect(a.orderLists).toEqual(['processing', 'delivered']);
    expect(a.websiteLeads || a.metaLeads).toBe(false);
  });

  test('marketing head: Meta leads only; marketing member, developer, HR: tasks only', () => {
    // …and Customer decisions: out-of-stock website orders have no seller, so the marketing head answers them.
    expect(accessFor(staff({ team: 'marketing', isHead: true }))).toMatchObject({ metaLeads: true, websiteLeads: false, orderLists: [], workQueues: ['decisions'] });
    for (const team of ['marketing', 'developer', 'hr'] as const) {
      expect(accessFor(staff({ team }))).toEqual({
        allowed: true, tasks: true, orderLists: [], websiteLeads: false, metaLeads: false, quotations: false, approvals: false, teamSummary: false,
        delays: true, payments: true, roavPoints: false, bankTransfers: false, googleReviews: false,
        workQueues: [], returnQueues: [], extraCharges: false, payLater: false, suppliers: false, enquiries: false, siteErrors: team === 'developer' || team === 'marketing', featureSwitches: false, hotSoup: true,
        handover: true, extraReceived: team === 'marketing', gstInvoices: false, deliveryFees: false,
        refunds: false, paySupplier: true, supplierCredit: false, supplierRatings: false, supplierRate: false, paymentsDesk: false,
      newQuotation: false, customers: false, pastSales: false, salesRatings: false, supplierEdit: false,
        profile: true, myTeam: true, learning: true, priceTools: false, help: true, sprocket: true, marketing: team === 'marketing', partners: false, roavPointsAll: false, salesPlaybook: false,
        couriers: false, courierAdd: false, installers: false, installerSteps: false, installerDelete: false, trainingPaths: false, approvalsTab: false,
        followUps: false, calls: false, salesReport: false, salesCoupons: false, orderClaims: false,
        salesInbox: false, whatsappChats: false, whatsappHide: false, calendar: team === 'marketing', qrCoupons: team === 'marketing', qrEdit: team === 'marketing', productQuestions: false, allPayments: false, adminDesk: false,
      });
    }
  });

  test('admin: paid lists + leads (admin does not sell, so no "My orders")', () => {
    expect(accessFor({ role: 'admin', staff: null })).toEqual({
      allowed: true, tasks: true, orderLists: ['processing', 'delivered'], websiteLeads: true, metaLeads: true,
      quotations: true, approvals: true, teamSummary: true,
      delays: true, payments: true, roavPoints: false, bankTransfers: true, googleReviews: true,
      workQueues: ['procurement', 'deliveries', 'decisions', 'refunds'], returnQueues: ['all'],
      extraCharges: true, payLater: true, suppliers: true, enquiries: true, siteErrors: true, featureSwitches: true, hotSoup: false,
      handover: true, extraReceived: true, gstInvoices: true, deliveryFees: true,
      refunds: true, paySupplier: true, supplierCredit: true, supplierRatings: true, supplierRate: false, paymentsDesk: true,
      newQuotation: false, customers: true, pastSales: true, salesRatings: true, supplierEdit: true,
      profile: true, myTeam: false, learning: false, priceTools: true, help: true, sprocket: true, marketing: true, partners: true, roavPointsAll: true, salesPlaybook: true,
      couriers: true, courierAdd: true, installers: true, installerSteps: true, installerDelete: true, trainingPaths: false, approvalsTab: true,
      followUps: false, calls: true, salesReport: true, salesCoupons: false, orderClaims: true,
      salesInbox: false, whatsappChats: true, whatsappHide: true, calendar: true, qrCoupons: true, qrEdit: true, productQuestions: true, allPayments: false, adminDesk: true,
    });
  });
});

// ── ops parity: couriers, installers, set up training, the Approvals tab ──
describe('ops parity (RV web navFor + server guards)', () => {
  const ALL = ['sales', 'procurement', 'accounts', 'marketing', 'operations', 'developer', 'hr'] as const;

  test('courier partners: procurement, operations, accounts (navFor); only the first two add', () => {
    for (const team of ALL) {
      const a = accessFor(staff({ team }));
      expect(a.couriers).toBe(team === 'procurement' || team === 'operations' || team === 'accounts');
      expect(a.courierAdd).toBe(team === 'procurement' || team === 'operations');
    }
  });

  test('installers: operations only (adminOrTeams(operations)); delete is admin-only', () => {
    for (const team of ALL) {
      for (const isHead of [false, true]) {
        const a = accessFor(staff({ team, isHead }));
        expect(a.installers).toBe(team === 'operations');
        expect(a.installerDelete).toBe(false);
      }
    }
    expect(accessFor({ role: 'admin', staff: null })).toMatchObject({ installers: true, installerDelete: true });
  });

  test('set up training: any team head (canManageTeam), never a member', () => {
    for (const team of ALL) {
      expect(accessFor(staff({ team, isHead: true })).trainingPaths).toBe(true);
      expect(accessFor(staff({ team })).trainingPaths).toBe(false);
    }
  });

  test('Approvals tab: accounts and every team head, as navFor', () => {
    for (const team of ALL) {
      for (const isHead of [false, true]) {
        const a = accessFor(staff({ team, isHead }));
        expect(a.approvalsTab).toBe(team === 'accounts' || isHead);
      }
    }
    // The marketing head gets the tab, not accounts' money queues.
    expect(accessFor(staff({ team: 'marketing', isHead: true }))).toMatchObject({ approvalsTab: true, approvals: false });
  });

  test('NO_ACCESS has every flag off', () => {
    expect(NO_ACCESS).toMatchObject({ couriers: false, courierAdd: false, installers: false, installerDelete: false, trainingPaths: false, approvalsTab: false });
  });
});

test('labels', () => {
  expect(orderListLabel('mine', staff({ team: 'sales', isHead: true }))).toBe('Team orders');
  expect(orderListLabel('mine', staff({ team: 'sales' }))).toBe('My orders');
  expect(orderListLabel('processing', null)).toBe('Processing');
  expect(roleLine({ role: 'admin', staff: null })).toBe('Admin');
  expect(roleLine(staff({ team: 'sales', roleLabel: 'GTM lead' }))).toBe('GTM lead');
  expect(roleLine({ role: 'staff', staff: { team: 'accounts', teamLabel: 'Accounts', isHead: true } })).toBe('Accounts · Head');
});

describe('every-team pages (same as the RV web menu)', () => {
  test('My delays and Payments: every team, and the admin', () => {
    for (const team of ['sales', 'procurement', 'accounts', 'marketing', 'operations', 'developer', 'hr'] as const) {
      expect(accessFor(staff({ team }))).toMatchObject({ delays: true, payments: true });
    }
    expect(accessFor({ role: 'admin', staff: null })).toMatchObject({ delays: true, payments: true });
  });

  test('Roav Points: GTM only (own points); the admin has none of their own', () => {
    expect(accessFor(staff({ team: 'sales', gtmRole: 'executive' })).roavPoints).toBe(true);
    // Bank transfers (navFor): accounts, or a GTM seller (canSell) — not a GTM member who cannot sell.
    expect(accessFor(staff({ team: 'accounts' })).bankTransfers).toBe(true);
    expect(accessFor(staff({ team: 'sales', canSell: true })).bankTransfers).toBe(true);
    expect(accessFor(staff({ team: 'sales', canSell: false })).bankTransfers).toBe(false);
    expect(accessFor(staff({ team: 'operations', isHead: true })).bankTransfers).toBe(false);
    expect(accessFor(staff({ team: 'marketing', isHead: true })).roavPoints).toBe(false);
    expect(accessFor({ role: 'admin', staff: null }).roavPoints).toBe(false);
  });

  test('Google reviews: GTM, the marketing head and the admin — not marketing members', () => {
    expect(accessFor(staff({ team: 'sales' })).googleReviews).toBe(true);
    // Claims: only GTM sellers send them; the marketing head decides.
    expect(accessFor(staff({ team: 'sales', canSell: true })).orderClaims).toBe(true);
    expect(accessFor(staff({ team: 'sales' })).orderClaims).toBe(false);
    expect(accessFor(staff({ team: 'marketing', isHead: true })).orderClaims).toBe(true);
    expect(accessFor(staff({ team: 'marketing' })).orderClaims).toBe(false);
    expect(accessFor(staff({ team: 'marketing', isHead: true })).googleReviews).toBe(true);
    expect(accessFor(staff({ team: 'marketing' })).googleReviews).toBe(false);
    expect(accessFor(staff({ team: 'operations', isHead: true })).googleReviews).toBe(false);
  });
});

describe('team queues follow the RV web menu', () => {
  test('procurement: To do + Deliveries, supplier returns, suppliers, enquiries', () => {
    expect(accessFor(staff({ team: 'procurement' }))).toMatchObject({
      workQueues: ['procurement', 'deliveries'], returnQueues: ['supplier_pickup', 'supplier', 'all'], suppliers: true, supplierEdit: true, enquiries: true, extraCharges: false,
    });
  });
  test('operations: Deliveries + the return steps, nothing about money', () => {
    expect(accessFor(staff({ team: 'operations' }))).toMatchObject({
      workQueues: ['deliveries'], returnQueues: ['review', 'pickup', 'inspect', 'mine', 'all'], suppliers: false, supplierEdit: false, extraCharges: false, payLater: false,
    });
  });
  test('accounts: refunds, returned-item refunds, extra charges, pay later, suppliers', () => {
    expect(accessFor(staff({ team: 'accounts' }))).toMatchObject({
      workQueues: ['refunds'], returnQueues: ['refund', 'all'], extraCharges: true, payLater: true, suppliers: true, supplierEdit: false, enquiries: false,
    });
  });
  test('GTM lead: customer decisions + own returns + extra charges; pay later is the head only', () => {
    expect(accessFor(staff({ team: 'sales', canSell: true }))).toMatchObject({ workQueues: ['decisions'], returnQueues: ['mine'], extraCharges: true, payLater: false });
    expect(accessFor(staff({ team: 'sales', gtmRole: 'support' }))).toMatchObject({ workQueues: [], returnQueues: [], extraCharges: false });
  });
});

describe('panel parity batch 1 (RV web navFor + the server checks)', () => {
  const teams = ['sales', 'procurement', 'accounts', 'marketing', 'operations', 'developer', 'hr'] as const;

  test('Handover: every team and the admin', () => {
    for (const team of teams) expect(accessFor(staff({ team })).handover).toBe(true);
    expect(accessFor({ role: 'admin', staff: null }).handover).toBe(true);
    expect(NO_ACCESS.handover).toBe(false);
  });

  test('Extra payments received: accounts and the marketing team (head or not), the admin — nobody else', () => {
    expect(accessFor(staff({ team: 'accounts' })).extraReceived).toBe(true);
    expect(accessFor(staff({ team: 'marketing' })).extraReceived).toBe(true);
    expect(accessFor(staff({ team: 'marketing', isHead: true })).extraReceived).toBe(true);
    for (const team of ['sales', 'procurement', 'operations', 'developer', 'hr'] as const) {
      expect(accessFor(staff({ team, isHead: true, canSell: true })).extraReceived).toBe(false);
    }
    expect(accessFor({ role: 'admin', staff: null }).extraReceived).toBe(true);
  });

  test('GST invoices: accounts and the admin only (a GTM head with the paid lists does not get them)', () => {
    expect(accessFor(staff({ team: 'accounts' })).gstInvoices).toBe(true);
    for (const team of ['sales', 'procurement', 'operations', 'marketing', 'developer', 'hr'] as const) {
      expect(accessFor(staff({ team, isHead: true, canSell: true })).gstInvoices).toBe(false);
    }
    expect(accessFor({ role: 'admin', staff: null }).gstInvoices).toBe(true);
  });

  test('Delivery fees: procurement (members too) and the admin only', () => {
    expect(accessFor(staff({ team: 'procurement' })).deliveryFees).toBe(true);
    for (const team of ['sales', 'accounts', 'operations', 'marketing', 'developer', 'hr'] as const) {
      expect(accessFor(staff({ team, isHead: true })).deliveryFees).toBe(false);
    }
    expect(accessFor({ role: 'admin', staff: null }).deliveryFees).toBe(true);
  });

  test('a customer gets none of them', () => {
    expect(accessFor({ role: 'customer', staff: null })).toMatchObject({ handover: false, extraReceived: false, gstInvoices: false, deliveryFees: false });
  });
});

describe('the money screens (RV web navFor + team/payments)', () => {
  const others = ['sales', 'procurement', 'operations', 'marketing', 'developer', 'hr'] as const;

  test('Refunds (cancelled orders + returned items): accounts and the admin only', () => {
    expect(accessFor(staff({ team: 'accounts' })).refunds).toBe(true);
    for (const team of others) {
      expect(accessFor(staff({ team, isHead: true, canSell: true })).refunds).toBe(false);
    }
    expect(accessFor({ role: 'admin', staff: null }).refunds).toBe(true);
  });

  test('"Pay a supplier" (not for one order): every team, like expenses', () => {
    for (const team of ['accounts', ...others] as const) {
      expect(accessFor(staff({ team })).paySupplier).toBe(true);
    }
    expect(accessFor({ role: 'admin', staff: null }).paySupplier).toBe(true);
  });

  test('Supplier credit (and supplier money on an order): accounts and procurement', () => {
    expect(accessFor(staff({ team: 'accounts' })).supplierCredit).toBe(true);
    expect(accessFor(staff({ team: 'procurement' })).supplierCredit).toBe(true);
    for (const team of ['sales', 'operations', 'marketing', 'developer', 'hr'] as const) {
      expect(accessFor(staff({ team, isHead: true, canSell: true })).supplierCredit).toBe(false);
    }
    expect(accessFor({ role: 'admin', staff: null }).supplierCredit).toBe(true);
  });

  test('accounts\u2019 payment filters (To approve / With admin / On hold): accounts and the admin; procurement approves nothing', () => {
    expect(accessFor(staff({ team: 'accounts' }))).toMatchObject({ paymentsDesk: true, approvals: true });
    expect(accessFor(staff({ team: 'procurement', isHead: true }))).toMatchObject({ paymentsDesk: false, approvals: false, refunds: false });
    expect(accessFor({ role: 'admin', staff: null }).paymentsDesk).toBe(true);
  });

  test('a customer gets none of them', () => {
    expect(accessFor({ role: 'customer', staff: null })).toMatchObject({ refunds: false, paySupplier: false, supplierCredit: false, paymentsDesk: false });
  });
});

describe('panel parity batch 4 (returns work, suppliers)', () => {
  test('returns tabs follow RV web tabsFor: website orders for the marketing head, All for the working teams and the GTM head', () => {
    expect(accessFor(staff({ team: 'marketing', isHead: true })).returnQueues).toEqual(['website']);
    expect(accessFor(staff({ team: 'marketing' })).returnQueues).toEqual([]);
    expect(accessFor(staff({ team: 'sales', canSell: true })).returnQueues).toEqual(['mine']);
    expect(accessFor(staff({ team: 'sales', isHead: true, canSell: true })).returnQueues).toEqual(['mine', 'all']);
    for (const team of ['developer', 'hr'] as const) expect(accessFor(staff({ team })).returnQueues).toEqual([]);
  });
  test('adding a supplier is procurement and the admin; accounts only reads', () => {
    expect(accessFor(staff({ team: 'procurement' }))).toMatchObject({ suppliers: true, supplierEdit: true });
    expect(accessFor(staff({ team: 'accounts' }))).toMatchObject({ suppliers: true, supplierEdit: false });
    expect(accessFor(staff({ team: 'operations' }))).toMatchObject({ suppliers: false, supplierEdit: false });
    expect(accessFor({ role: 'admin', staff: null })).toMatchObject({ suppliers: true, supplierEdit: true });
  });
});

describe('team and tools (batch 5) mirror navFor', () => {
  const teams: StaffProfile['team'][] = ['sales', 'procurement', 'accounts', 'marketing', 'operations', 'developer', 'hr'];

  test('every team: profile, my team, past members, lessons, training, help', () => {
    for (const team of teams) {
      for (const isHead of [false, true]) {
        expect(accessFor(staff({ team, isHead }))).toMatchObject({ profile: true, myTeam: true, learning: true, help: true, sprocket: true });
      }
    }
  });

  test('price and shipping calculators: procurement only among the teams', () => {
    for (const team of teams) {
      expect(accessFor(staff({ team })).priceTools).toBe(team === 'procurement');
      expect(accessFor(staff({ team, isHead: true })).priceTools).toBe(team === 'procurement');
    }
  });

  test('admin: profile, help and the calculators; team pages stay on the admin panel of RV web', () => {
    expect(accessFor({ role: 'admin', staff: null })).toMatchObject({ profile: true, help: true, priceTools: true, myTeam: false, learning: false });
  });

  test('nobody signed in or a customer gets none of them', () => {
    expect(NO_ACCESS).toMatchObject({ profile: false, myTeam: false, learning: false, priceTools: false, help: false, sprocket: false });
  });
});

describe('panel parity batch 8 (marketing, supplier partners)', () => {
  const teams = ['sales', 'procurement', 'accounts', 'marketing', 'operations', 'developer', 'hr'] as const;

  test('Marketing: the marketing team (member and head) and the admin — nobody else', () => {
    for (const team of teams) {
      for (const isHead of [false, true]) {
        expect(accessFor(staff({ team, isHead, canSell: true })).marketing).toBe(team === 'marketing');
      }
    }
    expect(accessFor({ role: 'admin', staff: null }).marketing).toBe(true);
    expect(accessFor({ role: 'customer', staff: null }).marketing).toBe(false);
  });

  test('Feature switches: only the Developer head (and the admin, read-only)', () => {
    for (const team of teams) {
      expect(accessFor(staff({ team })).featureSwitches).toBe(false);
      expect(accessFor(staff({ team, isHead: true })).featureSwitches).toBe(team === 'developer');
    }
  });

  test('Website errors: developers, and marketing for its read-only list', () => {
    for (const team of teams) {
      expect(accessFor(staff({ team })).siteErrors).toBe(team === 'developer' || team === 'marketing');
    }
  });

  test('Supplier ratings: procurement gives them, the admin reads, nobody else sees them', () => {
    for (const team of ['sales', 'accounts', 'operations', 'marketing', 'developer', 'hr', 'procurement'] as const) {
      const mine = team === 'procurement';
      expect(accessFor(staff({ team, isHead: true, canSell: true }))).toMatchObject({ supplierRatings: mine, supplierRate: mine });
    }
    expect(accessFor({ role: 'admin', staff: null })).toMatchObject({ supplierRatings: true, supplierRate: false });
    expect(accessFor({ role: 'customer', staff: null })).toMatchObject({ supplierRatings: false, supplierRate: false });
  });

  test('Supplier partners: procurement and the admin — accounts read suppliers but not partners', () => {
    for (const team of teams) {
      expect(accessFor(staff({ team, isHead: true, canSell: true })).partners).toBe(team === 'procurement');
    }
    expect(accessFor(staff({ team: 'accounts' }))).toMatchObject({ suppliers: true, partners: false });
    expect(accessFor({ role: 'admin', staff: null }).partners).toBe(true);
    expect(accessFor({ role: 'customer', staff: null }).partners).toBe(false);
  });
});

describe('canOpenOrders: the order screen exists for everyone the router sends there', () => {
  test('the marketing head (Customer decisions queue, no order list) can open an order', () => {
    const a = accessFor(staff({ team: 'marketing', isHead: true }));
    expect(a.orderLists).toEqual([]);
    expect(canOpenOrders(a)).toBe(true);
  });
  test('a marketing member, developer or nobody cannot', () => {
    expect(canOpenOrders(accessFor(staff({ team: 'marketing' })))).toBe(false);
    expect(canOpenOrders(accessFor(staff({ team: 'developer' })))).toBe(false);
    expect(canOpenOrders(NO_ACCESS)).toBe(false);
  });
  test('order-list teams and the admin can', () => {
    expect(canOpenOrders(accessFor(staff({ team: 'accounts' })))).toBe(true);
    expect(canOpenOrders(accessFor({ role: 'admin', staff: null }))).toBe(true);
  });
});

describe('GTM lead pages (RV web navFor + the server guards)', () => {
  const ADMIN = { role: 'admin' as const, staff: null };
  test('Follow-ups: every GTM member (support included); nobody else, not the admin', () => {
    for (const gtmRole of ['head', 'lead', 'executive', 'support'] as const) {
      expect(accessFor(staff({ team: 'sales', gtmRole, isHead: gtmRole === 'head', canSell: gtmRole !== 'support' })).followUps).toBe(true);
    }
    for (const team of ['accounts', 'procurement', 'operations', 'marketing', 'developer', 'hr'] as const) {
      expect(accessFor(staff({ team, isHead: true })).followUps).toBe(false);
    }
    expect(accessFor(ADMIN).followUps).toBe(false);
  });

  test('Calls: GTM (own calls; the head sees everyone) and the admin (canSeeCalls)', () => {
    expect(accessFor(staff({ team: 'sales', canSell: false, gtmRole: 'support' })).calls).toBe(true);
    expect(accessFor(staff({ team: 'marketing', isHead: true })).calls).toBe(false);
    expect(accessFor(staff({ team: 'accounts' })).calls).toBe(false);
    expect(accessFor(ADMIN).calls).toBe(true);
  });

  test('Sales team report: the GTM head and the admin only — not GTM members, not other heads', () => {
    expect(accessFor(staff({ team: 'sales', isHead: true, canSell: true })).salesReport).toBe(true);
    expect(accessFor(staff({ team: 'sales', canSell: true })).salesReport).toBe(false);
    expect(accessFor(staff({ team: 'operations', isHead: true })).salesReport).toBe(false);
    expect(accessFor(ADMIN).salesReport).toBe(true);
  });

  test('Sales coupons: GTM sellers only (canSell) — not support, not the admin', () => {
    expect(accessFor(staff({ team: 'sales', canSell: true, gtmRole: 'executive' })).salesCoupons).toBe(true);
    expect(accessFor(staff({ team: 'sales', canSell: false, gtmRole: 'support' })).salesCoupons).toBe(false);
    expect(accessFor(staff({ team: 'marketing', isHead: true, canSell: true })).salesCoupons).toBe(false);
    expect(accessFor(ADMIN).salesCoupons).toBe(false);
  });

  test('Sales inbox: every GTM member (support included); not other teams, not the admin (no admin page)', () => {
    for (const gtmRole of ['head', 'lead', 'executive', 'support'] as const) {
      expect(accessFor(staff({ team: 'sales', gtmRole, isHead: gtmRole === 'head', canSell: gtmRole !== 'support' })).salesInbox).toBe(true);
    }
    for (const team of ['accounts', 'procurement', 'operations', 'marketing', 'developer', 'hr'] as const) {
      expect(accessFor(staff({ team, isHead: true })).salesInbox).toBe(false);
    }
    expect(accessFor(ADMIN).salesInbox).toBe(false);
  });

  test('WhatsApp chats: GTM and the admin (canSeeChats); hiding: the GTM head and the admin (canHideChats)', () => {
    expect(accessFor(staff({ team: 'sales', canSell: false, gtmRole: 'support' })).whatsappChats).toBe(true);
    expect(accessFor(staff({ team: 'sales', canSell: true })).whatsappHide).toBe(false);
    expect(accessFor(staff({ team: 'sales', isHead: true, canSell: true })).whatsappHide).toBe(true);
    expect(accessFor(staff({ team: 'marketing', isHead: true }))).toMatchObject({ whatsappChats: false, whatsappHide: false });
    expect(accessFor(staff({ team: 'accounts', isHead: true }))).toMatchObject({ whatsappChats: false, whatsappHide: false });
    expect(accessFor(ADMIN)).toMatchObject({ whatsappChats: true, whatsappHide: true });
  });
});
