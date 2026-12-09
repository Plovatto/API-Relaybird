import { describe, expect, it, vi } from 'vitest';
import { createLateBoundRealtimeHub } from '../../src/sockets/realtime-hub.js';

describe('late-bound realtime hub', () => {
  it('ignores events until a target is bound and delegates afterwards', () => {
    const hub = createLateBoundRealtimeHub();
    const publishToOrganization = vi.fn();

    expect(() => {
      hub.publishToOrganization('org-1', 'probe', { n: 1 });
    }).not.toThrow();

    hub.bind({ publishToOrganization });
    hub.publishToOrganization('org-1', 'probe', { n: 2 });

    expect(publishToOrganization).toHaveBeenCalledOnce();
    expect(publishToOrganization).toHaveBeenCalledWith('org-1', 'probe', { n: 2 });
  });
});
