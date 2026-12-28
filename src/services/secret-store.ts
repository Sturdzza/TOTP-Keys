import { isAccountId } from "../shared/settings";
import * as linux from "../system/linux";
import { startKeychainTool } from "../system/mac";
import { keepScriptWaiting, ProcessFailure, run, runScript } from "../system/process";
import { isLinux, isMac } from "../system/system";
import { type CredentialOperation, serviceName } from "../system/types";
import * as windows from "../system/windows";

export interface SecretStore {
  getSecret(accountId: string): Promise<string | undefined>;
  saveSecret(accountId: string, secret: string): Promise<void>;
  deleteSecret(accountId: string): Promise<void>;
}

// Keeps setup keys in the password store of the operating system.
export class SystemSecretStore implements SecretStore {
  async getSecret(accountId: string) {
    return runCredential("get", accountId).catch(ignoreMissing);
  }

  async saveSecret(accountId: string, secret: string) {
    if (!/^(?:hotp:\d{1,16}:)?[A-Z2-7]{2,512}$/.test(secret)) throw new Error("Invalid secret");
    await runCredential("save", accountId, secret);
  }

  async deleteSecret(accountId: string) {
    await runCredential("delete", accountId).catch(ignoreMissing);
  }
}

// Gets the scripts ready that a tap needs. Every tap reads a secret, and a counter-based one also saves it.
export function prepareSecretStore(savesCounters: boolean) {
  // The Mac's own tool starts fast enough.
  if (isMac()) return;
  keepScriptWaiting(credentialScript("get"));
  if (savesCounters) keepScriptWaiting(credentialScript("save"));
}

async function runCredential(operation: CredentialOperation, accountId: string, secret?: string) {
  if (!isAccountId(accountId)) throw new Error("Invalid account reference");
  const account = `${serviceName}:${accountId}`;
  if (isMac()) {
    // The tool asks for the secret twice.
    const input = secret && `${secret}\n${secret}\n`;
    return run(startKeychainTool(operation, account), { input });
  }
  const lines = secret ? [account, secret] : [account];
  // The scripts end their answer with a line break. Waiting for PowerShell to close as well would delay every tap.
  const answer = await runScript(credentialScript(operation), lines, { doneMarker: "\n" });
  return answer.trimEnd();
}

const credentialScript = (operation: CredentialOperation) => (isLinux() ? linux : windows).credentialScript(operation);

function ignoreMissing(error: unknown): undefined {
  if (!(error instanceof ProcessFailure) || error.reason !== "missing") throw error;
}
