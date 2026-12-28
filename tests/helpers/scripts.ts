// Tests run the real scripts, with stand-ins only for the screen, the keyboard, the clipboard and the password store.
// Nothing here types, copies or stores.

export type Swap = [from: string | RegExp, to: string];

// Puts stand-ins in a script. Fails if the script no longer contains what they replace.
export function swap(script: string, ...swaps: Swap[]) {
  return swaps.reduce((changed, [from, to]) => {
    const next = changed.replace(from, () => to);
    if (next === changed) throw new Error(`The script no longer contains ${from}`);
    return next;
  }, script);
}

const reportedWords = /FOCUS_CHANGED|CODE_EXPIRED|KEY_HELD|HELPER_READY|NOT_INSTALLED|CREDENTIAL_NOT_FOUND/;

// Returns what a program prints. Of its errors, only the word that the plugin looks for.
export async function runProgram(command: string[], input: string, env: Record<string, string> = {}) {
  const child = Bun.spawn(command, { stdin: new Blob([input]), stderr: "pipe", env: { ...process.env, ...env } });
  const [out, err] = await Promise.all([new Response(child.stdout).text(), new Response(child.stderr).text()]);
  return { out: out.replaceAll("\r", ""), err: reportedWords.exec(err)?.[0] ?? err };
}
