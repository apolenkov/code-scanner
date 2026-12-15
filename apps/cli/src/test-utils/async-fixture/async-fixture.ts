// Sequential async iteration for test fixtures without loop statements.
export const forEachSequential = async <T>(
  items: readonly T[],
  action: (item: T, index: number) => Promise<void>,
): Promise<void> => {
  const run = async (index: number): Promise<void> => {
    if (index >= items.length) return;
    await action(items[index] as T, index);
    await run(index + 1);
  };
  await run(0);
};
