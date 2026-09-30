export class TokenBucket {
  private tokens: number;
  private last: number;
  constructor(private ratePerSec: number, private burst: number, now: number = Date.now()) {
    this.tokens = burst;
    this.last = now;
  }
  take(now: number = Date.now(), cost = 1): boolean {
    const elapsed = Math.max(0, now - this.last) / 1000;
    this.tokens = Math.min(this.burst, this.tokens + elapsed * this.ratePerSec);
    this.last = now;
    if (this.tokens < cost) return false;
    this.tokens -= cost;
    return true;
  }
}

export type BucketName = 'mouse_move' | 'input' | 'auto_type' | 'control' | 'heartbeat';

const SPEC: Record<BucketName, [number, number]> = {
  mouse_move: [40, 60],
  input: [25, 40],
  auto_type: [0.5, 3],
  control: [5, 10],
  heartbeat: [0.1, 3],
};

export class SessionBuckets {
  private buckets = new Map<BucketName, TokenBucket>();
  constructor(now?: number) {
    for (const [name, [rate, burst]] of Object.entries(SPEC)) {
      this.buckets.set(name as BucketName, new TokenBucket(rate, burst, now));
    }
  }
  allow(name: BucketName, now?: number): boolean {
    return this.buckets.get(name)!.take(now);
  }
}
