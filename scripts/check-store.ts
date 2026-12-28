// Saves, reads and deletes a made-up setup key in the real password store of this computer.
import { strict as assert } from "node:assert";
import { formatRecord } from "../src/services/account-records";
import { SystemSecretStore } from "../src/services/secret-store";

const store = new SystemSecretStore();
const accountId = crypto.randomUUID();
const secret = "JBSWY3DPEHPK3PXP";

assert.equal(await store.getSecret(accountId), undefined);
try {
  // A counter-based account saves its record again for every code.
  for (const record of [secret, formatRecord(secret, 0), formatRecord(secret, 1)]) {
    await store.saveSecret(accountId, record);
    assert.equal(await store.getSecret(accountId), record);
  }
} finally {
  await store.deleteSecret(accountId);
}
assert.equal(await store.getSecret(accountId), undefined);
console.log("The password store kept, changed and deleted a setup key.");
