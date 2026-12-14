/**
 * The patient on a HOSxP screen that draws the HN as a picture: the server names the visit this PC opened last (vn_lock).
 * Poll current() only while such a screen is open, and reset() when it is not: a lock can outlive its screen.
 */
export const ASK_MS = 3000;
/** Without an answer for this long the patient may have changed: show nobody rather than the previous one. */
export const STALE_MS = 10_000;

export class LockedHn {
  private hn: string | null | undefined;
  private askedAt = -Infinity;
  private answeredAt = 0;
  private asking = false;
  private session = 0;

  private ask: () => Promise<string | null | undefined>;

  /** ask: HN, null = no open visit; undefined = no answer. */
  constructor(ask: () => Promise<string | null | undefined>) {
    this.ask = ask;
  }

  /** Last known HN; null = nobody, undefined = not known yet. */
  current(now = Date.now()): string | null | undefined {
    if (this.askedAt === -Infinity) this.answeredAt = now;
    if (!this.asking && now - this.askedAt >= ASK_MS) void this.refresh(now);
    return now - this.answeredAt > STALE_MS ? null : this.hn;
  }

  reset() {
    this.session++; // an answer still on its way belongs to the closed screen
    this.hn = undefined;
    this.askedAt = -Infinity;
    this.asking = false;
  }

  private async refresh(now: number) {
    const session = this.session;
    this.asking = true;
    this.askedAt = now;
    const hn = await this.ask().catch(() => undefined);
    if (session !== this.session) return;
    this.asking = false;
    if (hn === undefined) return;
    this.hn = hn;
    this.answeredAt = now;
  }
}
