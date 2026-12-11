import { describe, expect, it } from 'vitest';
import { OFFLINE_REQUEUE, type PresenceStatus } from '../../../src/config/conversations.js';
import { createLogger } from '../../../src/config/logger.js';
import {
  createPresenceTracker,
  type PresenceMember,
  type PresenceState,
} from '../../../src/modules/presence/presence.tracker.js';
import { createFakeTimers } from '../../helpers/fake-timers.js';

const member = (organizationId = 'org-1', membershipId = 'm-1'): PresenceMember => ({
  membershipId,
  organizationId,
  userId: `user-${membershipId}`,
});

const flush = () =>
  new Promise<void>((resolve) => {
    setImmediate(resolve);
  });

const setup = (chosen: Record<string, PresenceStatus> = {}) => {
  const published: { membershipId: string; status: PresenceState }[] = [];
  const touched: { membershipId: string; at: Date }[] = [];
  const saved: Record<string, PresenceStatus> = { ...chosen };
  const offline: string[] = [];
  const fake = createFakeTimers();
  let now = new Date('2026-06-01T12:00:00.000Z');
  const tracker = createPresenceTracker({
    store: {
      loadChosen: (target) => Promise.resolve(saved[target.membershipId] ?? 'online'),
      saveChosen: (target, status) => {
        saved[target.membershipId] = status;
        return Promise.resolve();
      },
      touchLastSeen: (target, at) => {
        touched.push({ membershipId: target.membershipId, at });
        return Promise.resolve();
      },
    },
    publish: (target, status) => {
      published.push({ membershipId: target.membershipId, status });
    },
    clock: () => now,
    timers: fake.timers,
    logger: createLogger({ level: 'silent' }),
  });
  tracker.onOffline((target) => {
    offline.push(target.membershipId);
  });
  return {
    tracker,
    published,
    touched,
    saved,
    offline,
    fake,
    advance: (ms: number) => {
      now = new Date(now.getTime() + ms);
    },
  };
};

describe('presence tracker', () => {
  it('RF-HUM-07 joining an organization makes the member online for the organization room', async () => {
    const { tracker, published } = setup();

    tracker.join(member());
    await flush();

    expect(published).toEqual([{ membershipId: 'm-1', status: 'online' }]);
    expect(tracker.statusOf('m-1')).toBe('online');
    expect(tracker.countOnline('org-1')).toBe(1);
  });

  it('RF-HUM-07 away is kept across reconnects and restarts', async () => {
    const first = setup();
    first.tracker.join(member());
    await flush();
    expect(await first.tracker.choose(member(), 'away')).toBe(true);

    first.tracker.close(member());
    await flush();
    first.fake.fire();
    await flush();
    first.tracker.join(member());
    await flush();
    expect(first.tracker.statusOf('m-1')).toBe('away');

    const restarted = setup({ 'm-1': first.saved['m-1'] ?? 'online' });
    restarted.tracker.join(member());
    await flush();
    expect(restarted.tracker.statusOf('m-1')).toBe('away');
    expect(restarted.published).toEqual([{ membershipId: 'm-1', status: 'away' }]);
  });

  it('RF-HUM-07 a member without sockets for 2 minutes becomes offline', async () => {
    const { tracker, published, fake, offline } = setup();
    tracker.join(member());
    await flush();

    tracker.close(member());
    await flush();

    expect(fake.scheduledDelays()).toEqual([OFFLINE_REQUEUE.graceMs]);
    expect(tracker.statusOf('m-1')).toBe('online');
    expect(published).toHaveLength(1);

    fake.fire();
    await flush();

    expect(tracker.statusOf('m-1')).toBe('offline');
    expect(published.at(-1)).toEqual({ membershipId: 'm-1', status: 'offline' });
    expect(offline).toEqual(['m-1']);
    expect(tracker.countOnline('org-1')).toBe(0);
  });

  it('RF-HUM-07 a reconnect within 2 minutes broadcasts nothing', async () => {
    const { tracker, published, fake, offline } = setup();
    tracker.join(member());
    await flush();
    tracker.close(member());
    await flush();

    tracker.join(member());
    await flush();

    expect(fake.active()).toHaveLength(0);
    expect(published).toEqual([{ membershipId: 'm-1', status: 'online' }]);
    expect(offline).toEqual([]);
    expect(tracker.statusOf('m-1')).toBe('online');
  });

  it('RF-HUM-07 with two sockets the member goes offline only after both close', async () => {
    const { tracker, fake } = setup();
    tracker.join(member());
    tracker.join(member());
    await flush();

    tracker.close(member());
    await flush();
    expect(fake.active()).toHaveLength(0);

    tracker.close(member());
    await flush();
    expect(fake.active()).toHaveLength(1);
    fake.fire();
    await flush();

    expect(tracker.statusOf('m-1')).toBe('offline');
  });

  it('RF-HUM-07 last_seen_at is written on the first connect and when the last socket closes', async () => {
    const { tracker, touched, advance } = setup();

    tracker.join(member());
    await flush();
    advance(60_000);
    tracker.join(member());
    await flush();
    advance(60_000);
    tracker.close(member());
    await flush();
    expect(touched).toHaveLength(1);
    advance(60_000);
    tracker.close(member());
    await flush();

    expect(touched.map((entry) => entry.at.toISOString())).toEqual([
      '2026-06-01T12:00:00.000Z',
      '2026-06-01T12:03:00.000Z',
    ]);
  });

  it('RF-HUM-07 presence is per membership across organizations', async () => {
    const { tracker, published } = setup();
    tracker.join(member('org-1', 'm-1'));
    tracker.join(member('org-2', 'm-2'));
    await flush();

    expect(await tracker.choose(member('org-1', 'm-1'), 'away')).toBe(true);

    expect(tracker.statusOf('m-1')).toBe('away');
    expect(tracker.statusOf('m-2')).toBe('online');
    expect(tracker.countOnline('org-1')).toBe(0);
    expect(tracker.countOnline('org-2')).toBe(1);
    expect(published.at(-1)).toEqual({ membershipId: 'm-1', status: 'away' });
  });

  it('RF-WID-06 counting online members ignores away ones', async () => {
    const { tracker } = setup({ 'm-2': 'away' });
    tracker.join(member('org-1', 'm-1'));
    tracker.join(member('org-1', 'm-2'));
    await flush();

    expect(tracker.countOnline('org-1')).toBe(1);
  });

  it('RF-HUM-07 choosing a status without a joined socket changes nothing', async () => {
    const { tracker, saved } = setup();

    expect(await tracker.choose(member(), 'away')).toBe(false);
    expect(saved).toEqual({});
  });

  it('RF-HUM-07 choosing the current status broadcasts nothing', async () => {
    const { tracker, published } = setup();
    tracker.join(member());
    await flush();

    await tracker.choose(member(), 'online');

    expect(published).toHaveLength(1);
  });
});
