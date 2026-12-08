export const only = <T>(rows: readonly T[]): T => {
  const [row] = rows;
  if (row === undefined) {
    throw new Error('expected at least one row');
  }
  return row;
};
