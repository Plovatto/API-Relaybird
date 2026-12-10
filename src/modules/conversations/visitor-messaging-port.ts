import { VISITOR_ACTION_RATE_LIMIT, VISITOR_MESSAGE_RATE_LIMIT } from '../../config/widget.js';
import type { Clock } from '../../lib/clock.js';
import { createKeyedEventLimiter, type KeyedEventLimiter } from '../../sockets/event-limiter.js';
import {
  rejectVisitorMessage,
  type VisitorMessageHandler,
} from '../../sockets/visitor-namespace.js';

export interface VisitorMessagingPort {
  messageLimiter: KeyedEventLimiter;
  actionLimiter: KeyedEventLimiter;
  handleMessage: VisitorMessageHandler;
  bind(target: VisitorMessageHandler): void;
}

export const createVisitorMessagingPort = (clock: Clock): VisitorMessagingPort => {
  let target: VisitorMessageHandler = rejectVisitorMessage;
  return {
    messageLimiter: createKeyedEventLimiter(VISITOR_MESSAGE_RATE_LIMIT, clock),
    actionLimiter: createKeyedEventLimiter(VISITOR_ACTION_RATE_LIMIT, clock),
    handleMessage: (input) => target(input),
    bind: (next) => {
      target = next;
    },
  };
};
