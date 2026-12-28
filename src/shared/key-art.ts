export type Face = "ring" | "bar" | "minimal" | "code";
export const faces: readonly Face[] = ["ring", "bar", "minimal", "code"];

// Installed with both macOS and Windows, because Stream Deck draws keys with the computer's own fonts.
export const fonts = ["Arial", "Verdana", "Trebuchet MS", "Georgia", "Courier New", "Comic Sans MS", "Impact"];

export const defaultLook = {
  background: "#10181f",
  foreground: "#f4f9fa",
  accent: "#62e8c2",
  warning: "#ffb453",
  font: "Arial"
};
export type Look = typeof defaultLook;

type Name = { label?: string; title?: string };
type Frame = Look &
  Name & {
    face: Face;
    logo?: string;
    seconds: number;
    period: number;
    hotp?: boolean;
    lock?: boolean;
    locked?: boolean;
    code?: string;
    // One word that says how a press went.
    status?: string;
  };
// A frame with everything worked out that several faces need.
type Drawing = Frame & { name: string };

const center = 72;
const warningSeconds = 5;

// The title from Stream Deck, or else the account's name. A title of only spaces hides the name.
export const keyName = ({ title, label = "" }: Name) => (title ? title.trim() : label);

// Draws a key as an SVG picture.
export function keyArt(frame: Frame): string {
  const code = frame.locked ? undefined : frame.code;
  const status = frame.status ?? (frame.locked ? "Locked" : undefined);
  const hidesCode = frame.face === "code" && !code;
  const countsDown = !frame.locked && !frame.hotp && !hidesCode;
  const seconds = countsDown ? frame.seconds : Infinity;
  const drawing: Drawing = {
    ...frame,
    name: keyName(frame) || (frame.logo ? "" : "TOTP"),
    seconds,
    accent: seconds <= warningSeconds ? frame.warning : frame.accent
  };
  const body = drawBody(drawing, countsDown ? frame.face : "minimal", code, status);
  return `<svg xmlns="http://www.w3.org/2000/svg" width="144" height="144" viewBox="0 0 144 144"><rect width="144" height="144" fill="${frame.background}"/>${body}</svg>`;
}

function drawBody(drawing: Drawing, face: Face, code?: string, status?: string) {
  if (code) return face === "code" ? drawCodeFace(drawing, code) : drawRevealedCode(drawing, code);
  if (status) return drawStatus(drawing, status);
  if (face === "ring") return drawRingFace(drawing);
  if (face === "bar") return drawBarFace(drawing);
  return drawMinimalFace(drawing);
}

function drawCodeFace(drawing: Drawing, code: string) {
  const [start, end] = halves(code);
  return (
    (drawing.logo ? drawLogo(drawing, 5, 28) : drawText(drawing, drawing.name, { y: 27, size: 21 })) +
    drawText(drawing, start, { y: 72, size: 45 }) +
    drawText(drawing, end, { y: 113, size: 45, color: drawing.accent }) +
    drawBar(drawing)
  );
}

function drawRevealedCode(drawing: Drawing, code: string) {
  const [start, end] = halves(code);
  return (
    drawText(drawing, start, { y: 64, size: 54 }) + drawText(drawing, end, { y: 119, size: 54, color: drawing.accent })
  );
}

function drawStatus(drawing: Drawing, status: string) {
  const { logo, name, accent } = drawing;
  const top = logo && !name ? drawLogo(drawing, 10, 52) : drawText(drawing, name, { y: 49, size: 26 });
  return top + drawText(drawing, status, { y: 100, size: 38, color: accent });
}

function drawRingFace(drawing: Drawing) {
  const { logo, name, seconds, accent } = drawing;
  return (
    `<g fill="none" stroke-width="8"><circle cx="72" cy="72" r="63" ${trackStyle(drawing)}/>` +
    `<g stroke="${accent}" stroke-linecap="round">${ringArc(timeLeft(drawing))}</g></g>` +
    (logo ? drawLogo(drawing, 22, 42) : drawText(drawing, name, { y: 56, size: 24, maxWidth: 100 })) +
    drawText(drawing, String(seconds), { y: 110, size: 58, maxWidth: 90 })
  );
}

function drawBarFace(drawing: Drawing) {
  const { logo, name, seconds } = drawing;
  return (
    (logo ? drawLogo(drawing, 6, 40) : drawText(drawing, name, { y: 36, size: 27 })) +
    drawText(drawing, String(seconds), { y: 108, size: 78 }) +
    drawBar(drawing)
  );
}

function drawMinimalFace(drawing: Drawing) {
  return drawMinimalCenter(drawing) + drawText(drawing, drawing.name, { y: 115, size: 31 });
}

function drawMinimalCenter(drawing: Drawing) {
  const { name, seconds, accent, logo } = drawing;
  if (seconds <= warningSeconds)
    return drawText(drawing, `${seconds}s`, { y: name ? 66 : 90, size: 54, color: accent });
  if (logo) return name ? drawLogo(drawing, 16, 66) : drawLogo(drawing, 22, 100);
  return drawPadlock(drawing);
}

// Open on a key that two taps can lock. The Code face shows it only while its code is hidden, so closed.
function drawPadlock({ accent, lock, face }: Drawing) {
  const isOpen = lock && face !== "code";
  return `<g fill="none" stroke="${accent}" stroke-width="5" stroke-linecap="round"><path d="M59 43V32a13 13 0 0 1 26 0${isOpen ? "" : "v11"}"/><rect x="51" y="41" width="42" height="32" rx="8"/><path d="M72 54v6"/></g>`;
}

function drawBar(drawing: Drawing) {
  const line = `stroke-linecap="round" stroke-width="9"`;
  const length = (118 * timeLeft(drawing)).toFixed(1);
  return `<path d="M13 128H131" ${trackStyle(drawing)} ${line}/><path d="M13 128h${length}" stroke="${drawing.accent}" ${line}/>`;
}

// The part of the ring that is left, from the top and clockwise.
function ringArc(left: number) {
  // An arc can't end where it starts, so a full ring is a circle.
  if (left === 1) return '<circle cx="72" cy="72" r="63"/>';
  const angle = left * Math.PI * 2;
  const x = (center + 63 * Math.sin(angle)).toFixed(2);
  const y = (center - 63 * Math.cos(angle)).toFixed(2);
  return `<path d="M72 9A63 63 0 ${left > 0.5 ? 1 : 0} 1 ${x} ${y}"/>`;
}

// Older SVG renderers only know the xlink form.
const drawLogo = ({ logo }: Drawing, y: number, size: number) =>
  `<image xmlns:xlink="http://www.w3.org/1999/xlink" xlink:href="${logo}" x="${center - size / 2}" y="${y}" width="${size}" height="${size}"/>`;

type TextStyle = { y: number; size: number; color?: string; maxWidth?: number };

// Draws one centered line. Long text is cut off, and wide text gets smaller until it fits.
function drawText(
  { font, foreground }: Drawing,
  text: string,
  { y, size, color = foreground, maxWidth = 128 }: TextStyle
) {
  const characters = Array.from(text);
  const line = characters.length > 12 ? `${characters.slice(0, 11).join("")}…` : text;
  const isKnownFont = fonts.includes(font);
  const width = isKnownFont ? textWidth(line) : textWidth(line) * 1.25;
  const fontSize = Math.min(size, Math.floor(maxWidth / width));
  const family = isKnownFont ? font : `'${font}'`;
  return `<text x="72" y="${y}" text-anchor="middle" font-family="${family}" font-size="${fontSize}" font-weight="bold" fill="${color}">${escapeXml(line)}</text>`;
}

// Rough letter widths, relative to the font size, that suit every font in the list.
function textWidth(text: string) {
  const letters = Array.from(text.normalize("NFD").replace(/\p{M}/gu, ""));
  return letters.reduce((width, letter) => width + letterWidth(letter), 0);
}

function letterWidth(letter: string) {
  if (/[il .]/.test(letter)) return 0.4;
  if (/[MWm@%]|[^\x20-\x7e]/.test(letter)) return 1;
  if (/[A-Zw]/.test(letter)) return 0.78;
  return 0.68;
}

const escapeXml = (text: string) => text.replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll(">", "&gt;");
const halves = (code: string) => [code.slice(0, code.length / 2), code.slice(code.length / 2)];
const timeLeft = ({ seconds, period }: Drawing) => Math.min(1, Math.max(0, seconds / period));
const trackStyle = ({ foreground }: Drawing) => `stroke="${foreground}" stroke-opacity=".12"`;
