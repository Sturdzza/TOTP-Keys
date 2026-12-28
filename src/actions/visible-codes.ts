import { exclusive, parseRecord } from "../services/account-records";
import { generateTotp } from "../services/one-time-code";
import type { Options } from "../shared/settings";

const prepareAheadMs = 300_000;
const retryMs = 30_000;

type Codes = Map<number, string>;

// The codes of a key that always shows its code. It keeps the codes of the next few minutes, so it rarely has to read
// the setup key and never keeps it. Codes are numbered by their period since 1970.
export class VisibleCodes {
  private codes: Codes = new Map();
  // The codes that are being replaced, or nothing if no read is running.
  private replacing?: Codes;
  private nextReadAt = 0;

  constructor(
    private readonly options: Options,
    private readonly readRecord: () => Promise<string | undefined>,
    private readonly onReady: () => void
  ) {}

  // Returns the code for this time, if it is ready, and prepares the next ones early enough.
  codeAt(time: number) {
    const period = Math.floor(time / this.periodMs);
    const isReading = this.replacing === this.codes;
    if (!this.codes.has(period + 1) && !isReading && performance.now() >= this.nextReadAt) void this.prepare();
    return this.codes.get(period);
  }

  // Drops the codes. The next question reads the setup key again.
  clear() {
    this.codes = new Map();
    this.nextReadAt = 0;
  }

  // Drops the codes for good.
  close() {
    this.codes = new Map();
    this.nextReadAt = Infinity;
  }

  private get periodMs() {
    return this.options.period * 1000;
  }

  private async prepare() {
    const old = this.codes;
    this.replacing = old;
    // One key at a time, because each read starts a process.
    const codes = await exclusive("visible codes", async () => {
      if (this.codes !== old) return new Map();
      return this.makeCodes(await this.readRecord());
    }).catch(() => undefined);
    // Dropped while reading.
    if (this.codes !== old) return;

    this.replacing = undefined;
    if (codes?.size) this.codes = codes;
    // Without a usable setup key, only clear() starts a new try. A store that failed is asked again.
    else this.nextReadAt = codes ? Infinity : performance.now() + retryMs;
    this.onReady();
  }

  private makeCodes(record = ""): Codes {
    const { secret, counter } = parseRecord(record);
    const codes: Codes = new Map();
    if (!secret || counter !== undefined) return codes;
    const first = Math.floor(Date.now() / this.periodMs);
    const count = Math.max(2, Math.ceil(prepareAheadMs / this.periodMs));
    for (let period = first; period < first + count; period++)
      codes.set(period, generateTotp({ ...this.options, secret, timestamp: period * this.periodMs }));
    return codes;
  }
}
