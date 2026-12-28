import { element } from "./page";

const result = element("code-result");
const code = element("code");
const timeLeft = element("code-time-left");
const button = element("show-code");
let timer: ReturnType<typeof setInterval>;

export const isCodeShown = () => !result.hidden;

export function hideCode() {
  clearInterval(timer);
  result.hidden = true;
  code.textContent = timeLeft.textContent = "";
  button.textContent = element("hotp").checked ? "Show next code" : "Show current code";
}

export function showCode(text: string, expires: number) {
  // Set once, so a screen reader doesn't repeat it every second.
  code.textContent = text;
  button.textContent = "Hide code";
  result.hidden = false;
  const update = () => {
    const seconds = Math.ceil((expires - Date.now()) / 1000);
    if (seconds > 0) timeLeft.textContent = ` · ${seconds}s`;
    else hideCode();
  };
  timer = setInterval(update, 250);
  update();
}
