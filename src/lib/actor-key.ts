export interface ActorIdentity {
  userId: string;
  sessionId: string;
  isDemo: boolean;
}

export const actorKey = ({ userId, sessionId, isDemo }: ActorIdentity): string =>
  isDemo ? `session:${sessionId}` : userId;
