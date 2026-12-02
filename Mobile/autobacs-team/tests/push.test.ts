/**
 * Notification taps. Tasks moved to RV Workspace, but the server still sends
 * task pushes to this app: a tap must land on Home with the "open in RV
 * Workspace" note — never a missing screen, never an unchecked path.
 */
import { pushTarget, workspaceTaskUrl } from '../src/push/routes';

const ID = '0123456789abcdef01234567';

describe('task push taps (tasks live in RV Workspace now)', () => {
  test('a task push opens Home with the moved-to-Workspace note and the task id', () => {
    expect(pushTarget({ path: `/tasks/${ID}` })).toBe(`/?moved=tasks&task=${ID}`);
    expect(pushTarget({ path: '/tasks' })).toBe('/?moved=tasks');
  });
  test('crafted task paths are still refused', () => {
    expect(pushTarget({ path: '/tasks/../face/check' })).toBeNull();
    expect(pushTarget({ path: '/tasks/123' })).toBeNull();
    expect(pushTarget({ path: `/tasks/${ID}?x=1` })).toBeNull();
    expect(pushTarget({ path: `/jobs/${ID}` })).toBeNull();
  });
  test('HR screens still open directly', () => {
    expect(pushTarget({ path: '/leave' })).toBe('/leave');
    expect(pushTarget({ path: '/payslips' })).toBe('/payslips');
  });
  test('RV Workspace link: the task, or its task list for a bad id', () => {
    expect(workspaceTaskUrl(ID)).toBe(`rvworkspace://tasks/${ID}`);
    expect(workspaceTaskUrl('nope')).toBe('rvworkspace://tasks');
    expect(workspaceTaskUrl(undefined)).toBe('rvworkspace://tasks');
  });
});
