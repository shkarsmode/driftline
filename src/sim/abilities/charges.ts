/**
 * Ability charges with sequential recharge, the way modern hero shooters do it:
 * charges refill one at a time, each taking `rechargeTime`. A charge can also be put on a
 * custom cooldown (distance-scaled grapple) by setting `pending` directly.
 */
export class Charges {
  count: number;
  /** Seconds left on the charge currently refilling (0 when full). */
  pending = 0;
  /** Duration of the refill in progress, for UI progress bars. */
  pendingTotal = 0;
  /** Hard lockout (no use at all) for a short time after misses or cancels. */
  lockout = 0;

  constructor(
    public max: number,
    public rechargeTime: number,
  ) {
    this.count = max;
  }

  get ready() {
    return this.count > 0 && this.lockout <= 0;
  }

  /** Fraction 0..1 of the refill in progress (1 when full). */
  get progress() {
    if (this.count >= this.max) return 1;
    return this.pendingTotal > 0 ? 1 - this.pending / this.pendingTotal : 0;
  }

  consume(cooldown = this.rechargeTime): boolean {
    if (!this.ready) return false;
    const wasFull = this.count >= this.max;
    this.count--;
    if (wasFull || this.pending <= 0) {
      this.pending = cooldown;
      this.pendingTotal = cooldown;
    }
    return true;
  }

  /** Replace the refill time of the charge that is refilling now (distance-scaled cooldowns). */
  setPending(seconds: number) {
    this.pending = seconds;
    this.pendingTotal = seconds;
  }

  tick(dt: number) {
    if (this.lockout > 0) this.lockout = Math.max(0, this.lockout - dt);
    if (this.count >= this.max) {
      this.pending = 0;
      return;
    }
    this.pending -= dt;
    if (this.pending <= 0) {
      this.count++;
      if (this.count < this.max) {
        this.pending += this.rechargeTime;
        this.pendingTotal = this.rechargeTime;
      } else {
        this.pending = 0;
      }
    }
  }

  refill() {
    this.count = this.max;
    this.pending = 0;
    this.pendingTotal = 0;
    this.lockout = 0;
  }
}
