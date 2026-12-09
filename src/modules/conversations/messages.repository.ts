import { v7 as uuidv7 } from 'uuid';
import type { Database } from '../../database/client.js';
import { messages, type Message } from '../../database/schema/index.js';
import { scoped } from '../../database/scoped.js';
import type { SystemMessageKey } from './system-messages.js';

export interface NewSystemMessage {
  conversationId: string;
  key: SystemMessageKey;
  now: Date;
}

export const insertSystemMessage = async (
  db: Database,
  organizationId: string,
  { conversationId, key, now }: NewSystemMessage,
): Promise<Message> => {
  const [row] = await scoped(db, organizationId).insert(messages, [
    {
      id: uuidv7(),
      conversationId,
      authorType: 'system',
      content: key,
      status: 'final',
      createdAt: now,
    },
  ]);
  if (!row) throw new Error('System message insert returned no row');
  return row;
};
