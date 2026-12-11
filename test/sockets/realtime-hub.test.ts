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

describe('late-bound realtime hub visitor and presence operations', () => {
  it('RNF-12 counts no sockets until a target is bound', () => {
    const hub = createLateBoundRealtimeHub();

    expect(hub.countSockets()).toEqual({ staff: 0, visitor: 0 });
    hub.bind({ ...noopRealtimeHub, countSockets: () => ({ staff: 2, visitor: 5 }) });

    expect(hub.countSockets()).toEqual({ staff: 2, visitor: 5 });
  });

  it('RF-WID-06 counts no organization sockets until a target is bound', () => {
    const hub = createLateBoundRealtimeHub();
    const countOrganizationSockets = vi.fn(() => 3);

    expect(hub.countOrganizationSockets('org-1')).toBe(0);
    hub.bind({ ...noopRealtimeHub, countOrganizationSockets });

    expect(hub.countOrganizationSockets('org-1')).toBe(3);
    expect(countOrganizationSockets).toHaveBeenCalledExactlyOnceWith('org-1');
  });

  it('RF-WID-06 counts no online members until a target is bound', () => {
    const hub = createLateBoundRealtimeHub();
    const countOnlineMembers = vi.fn(() => 2);

    expect(hub.countOnlineMembers('org-1')).toBe(0);
    hub.bind({ ...noopRealtimeHub, countOnlineMembers });

    expect(hub.countOnlineMembers('org-1')).toBe(2);
    expect(countOnlineMembers).toHaveBeenCalledExactlyOnceWith('org-1');
  });

  it('RN-18 delegates events for one visitor to the bound target', () => {
    const hub = createLateBoundRealtimeHub();
    const publishToVisitor = vi.fn();

    hub.publishToVisitor('visitor-0', 'typing', { isTyping: true });
    hub.bind({ ...noopRealtimeHub, publishToVisitor });
    hub.publishToVisitor('visitor-1', 'typing', { isTyping: true, by: 'ai' });

    expect(publishToVisitor).toHaveBeenCalledExactlyOnceWith('visitor-1', 'typing', {
      isTyping: true,
      by: 'ai',
    });
  });
});
