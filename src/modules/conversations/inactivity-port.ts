export interface InactivityPort {
  poke(): void;
  bind(target: () => void): void;
}

export const createInactivityPort = (): InactivityPort => {
  let target: () => void = () => undefined;
  return {
    poke: () => {
      target();
    },
    bind: (next) => {
      target = next;
    },
  };
};
