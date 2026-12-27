/** A fixed number of places. Who finds none free waits, first come, first served. */
export function createPlaces(count: number) {
  let free = count;
  const waiting: (() => void)[] = [];

  async function take(): Promise<void> {
    if (free > 0) {
      free--;
      return;
    }
    await new Promise<void>((resolve) => waiting.push(resolve));
  }

  function giveBack(): void {
    const next = waiting.shift();
    // The next one gets this place directly.
    if (next) next();
    else free++;
  }

  return {
    /** Runs the task once a place is free, and frees the place however the task ends. */
    async use(task: () => Promise<void>): Promise<void> {
      await take();
      try {
        await task();
      } finally {
        giveBack();
      }
    },
  };
}
