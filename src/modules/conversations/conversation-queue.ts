export const createConversationQueue = () => {
  const tails = new Map<string, Promise<unknown>>();

  const run = <T>(conversationId: string, job: () => Promise<T>): Promise<T> => {
    const previous = tails.get(conversationId) ?? Promise.resolve();
    const result = previous.then(job);
    const tail = result.then(
      () => undefined,
      () => undefined,
    );
    tails.set(conversationId, tail);
    void tail.then(() => {
      if (tails.get(conversationId) === tail) tails.delete(conversationId);
    });
    return result;
  };

  return { run, size: () => tails.size };
};

export type ConversationQueue = ReturnType<typeof createConversationQueue>;
