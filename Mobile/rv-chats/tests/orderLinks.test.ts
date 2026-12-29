import { webOrderUrl, workspaceOrderUrl } from '../src/lib/orderLinks';

test('an order opens in RV Workspace, or on the panel the person uses', () => {
  expect(workspaceOrderUrl('o1')).toBe('rvworkspace://orders/o1');
  expect(webOrderUrl('https://api.example.com/api/v1', 'o1', false)).toBe('https://example.com/team/orders/o1');
  expect(webOrderUrl('https://api.example.com/api/v1', 'o1', true)).toBe('https://example.com/admin/orders?order=o1');
});

test('a local or test server has no website to open', () => {
  expect(webOrderUrl('http://10.0.0.5:8080/api/v1', 'o1', false)).toBeNull();
  expect(webOrderUrl('https://x.up.railway.app/api/v1', 'o1', false)).toBeNull();
});
