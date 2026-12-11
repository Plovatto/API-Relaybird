import { DEMO_SOCKETS_PER_SESSION, DEMO_SOCKETS_TOTAL } from '../config/demo.js';
import { SOCKET_MAX_CONNECTIONS_PER_USER } from '../config/limits.js';
import type { ActorIdentity } from '../lib/actor-key.js';
import { createConnectionLimiter, type ConnectionLimiter } from './connection-limiter.js';

const DEMO_TOTAL_KEY = 'demo';

export const createStaffConnectionLimiter = (): ConnectionLimiter<ActorIdentity> => {
  const perUser = createConnectionLimiter(SOCKET_MAX_CONNECTIONS_PER_USER);
  const perDemoSession = createConnectionLimiter(DEMO_SOCKETS_PER_SESSION);
  const demoTotal = createConnectionLimiter(DEMO_SOCKETS_TOTAL);
  return {
    acquire: ({ userId, sessionId, isDemo }) => {
      if (!isDemo) return perUser.acquire(userId);
      const releaseSession = perDemoSession.acquire(sessionId);
      if (!releaseSession) return null;
      const releaseTotal = demoTotal.acquire(DEMO_TOTAL_KEY);
      if (!releaseTotal) {
        releaseSession();
        return null;
      }
      return () => {
        releaseSession();
        releaseTotal();
      };
    },
  };
};
