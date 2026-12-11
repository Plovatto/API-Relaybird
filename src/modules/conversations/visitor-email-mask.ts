const MASK = '•••';

export const maskVisitorEmail = (email: string): string => {
  const at = email.lastIndexOf('@');
  const dot = email.lastIndexOf('.');
  if (at < 1 || dot < at + 2 || dot === email.length - 1) return MASK;
  return `${email.charAt(0)}${MASK}@${email.charAt(at + 1)}${MASK}${email.slice(dot)}`;
};
