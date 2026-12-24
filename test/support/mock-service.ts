import { NotAppliedError, type LookupResult, type ServiceRequest } from "../../src/actions/service.ts";
import { LocalService, type LocalServiceOptions } from "../../src/services/local.ts";
import type { Receipt } from "../../src/store/actions.ts";

export type MockOptions = LocalServiceOptions;

/** lose_answer: applied, then no answer. lose_request: never arrives. hang: applied, never answers. */
export type Fault = "lose_answer" | "lose_request" | "hang" | "unavailable" | "refuse";

/** The local service, with faults. */
export class MockService extends LocalService {
  /** One per call, first to last. */
  faults: Fault[] = [];
  lookupDown = false;

  constructor(path: string, options: MockOptions = {}, name = "delivery") { super(name, path, options); }

  override async send({ idempotencyKey: key, payload }: ServiceRequest): Promise<Receipt> {
    const fault = this.faults.shift();
    if (fault === "lose_request") throw new Error("connection reset");
    if (fault === "unavailable") throw new NotAppliedError("503 try later", { retryable: true });
    if (fault === "refuse") throw new NotAppliedError("422 unknown product", { retryable: false });
    const receipt = this.apply(key, payload);
    if (fault === "lose_answer") throw new Error("socket hang up");
    if (fault === "hang") return new Promise(() => {});
    return receipt;
  }

  override find(key: string): LookupResult {
    if (this.lookupDown) throw new Error("lookup is unavailable");
    return super.find(key);
  }
}
