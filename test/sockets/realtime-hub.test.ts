import { describe, expect, it, vi } from 'vitest';
import { createLateBoundRealtimeHub, noopRealtimeHub } from '../../src/sockets/realtime-hub.js';

describe('late-bound realtime hub', () => {
  it('ignores events until a target is bound and delegates afterwards', () => {
    const hub = createLateBoundRealtimeHub();
    const publishToOrganization = vi.fn();

    expect(() => {
      hub.publishToOrganization('org-1', 'probe', { n: 1 });
    }).not.toThrow();

    hub.bind({ ...noopRealtimeHub, publishToOrganization });
    hub.publishToOrganization('org-1', 'probe', { n: 2 });

    expect(publishToOrganization).toHaveBeenCalledOnce();
    expect(publishToOrganization).toHaveBeenCalledWith('org-1', 'probe', { n: 2 });
  });

  it('delegates session, member, organization and visitor revocations to the bound target', () => {
    const hub = createLateBoundRealtimeHub();
    const disconnectSessions = vi.fn();
    const detachMember = vi.fn();
    const closeOrganization = vi.fn();
    const disconnectVisitors = vi.fn();

    hub.disconnectSessions(['s-0']);
    hub.bind({
      ...noopRealtimeHub,
      disconnectSessions,
      detachMember,
      closeOrganization,
      disconnectVisitors,
    });
    hub.disconnectSessions(['s-1', 's-2']);
    hub.detachMember('user-1', 'org-1');
    hub.closeOrganization('org-1');
    hub.disconnectVisitors('org-1');

    expect(disconnectSessions).toHaveBeenCalledExactlyOnceWith(['s-1', 's-2']);
    expect(detachMember).toHaveBeenCalledExactlyOnceWith('user-1', 'org-1');
    expect(closeOrganization).toHaveBeenCalledExactlyOnceWith('org-1');
    expect(disconnectVisitors).toHaveBeenCalledExactlyOnceWith('org-1');
  });
});
