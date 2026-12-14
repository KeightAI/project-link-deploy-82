// Serializes the worker's heavy steps: the whole deploy pipeline and each
// validation (clone + install + tsc). Both run untrusted builds with a 1GB
// heap cap, so two at once could exhaust the 2GB VM, and an OOM kill in the
// middle of `sst deploy` leaves a stale state lock. LLM calls do not take
// this lock, so generation keeps moving while a deploy runs.
class Mutex {
  private locked = false;
  private waiters: (() => void)[] = [];

  get isLocked(): boolean {
    return this.locked;
  }

  async runExclusive<T>(fn: () => Promise<T>): Promise<T> {
    await this.acquire();
    try {
      return await fn();
    } finally {
      this.release();
    }
  }

  private acquire(): Promise<void> {
    if (!this.locked) {
      this.locked = true;
      return Promise.resolve();
    }
    // FIFO; the lock passes straight to the next waiter on release.
    return new Promise((resolve) => this.waiters.push(resolve));
  }

  private release(): void {
    const next = this.waiters.shift();
    if (next) next();
    else this.locked = false;
  }
}

export const heavyWorkLock = new Mutex();
