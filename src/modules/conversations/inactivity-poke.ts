export interface InactivityPoke {
  poke(): void;
  bind(target: () => void): void;
}

const noop = (): void => undefined;

export const createInactivityPoke = (): InactivityPoke => {
  let target: () => void = noop;
  return {
    poke: () => {
      target();
    },
    bind: (next) => {
      target = next;
    },
  };
};

export const noopInactivityPoke: Pick<InactivityPoke, 'poke'> = { poke: noop };
