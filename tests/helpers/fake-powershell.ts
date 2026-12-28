import { chmodSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";

// Lets a shell script play Windows PowerShell, in a folder of its own. Windows itself can't run it.
export function fakePowerShell() {
  const { platform, env } = process;
  const { SystemRoot } = env;
  const folder = mkdtempSync(join(tmpdir(), "totp-keys-"));
  const program = join(folder, "System32/WindowsPowerShell/v1.0/powershell.exe");
  mkdirSync(dirname(program), { recursive: true });
  return {
    folder,
    program,
    use(script: string) {
      writeFileSync(program, script);
      chmodSync(program, 0o755);
      env.SystemRoot = folder;
      Object.defineProperty(process, "platform", { value: "win32" });
    },
    remove() {
      Object.defineProperty(process, "platform", { value: platform });
      if (SystemRoot) env.SystemRoot = SystemRoot;
      else delete env.SystemRoot;
      rmSync(folder, { recursive: true });
    }
  };
}
