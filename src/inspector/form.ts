import { defaultLook, type Face, fonts, keyArt, keyName, type Look } from "../shared/key-art";
import { defaultOptions, type Options, parseLook, parseOptions, type Settings } from "../shared/settings";
import { hideCode } from "./code-view";
import { counterField, element, needsSetupKey, setupKeyField, state } from "./page";
import { hintText } from "./texts";

const colors = ["background", "foreground", "accent", "warning"] as const;
const fontList = element<HTMLSelectElement>("font");
export const fontNameField = element("font-name");
const faceButtons = Array.from(document.querySelectorAll<HTMLInputElement>("#faces input"));

fontList.replaceChildren(...fonts.map((name) => new Option(name)), new Option("Other…", ""));

const selectedFace = () => faceButtons.find((button) => button.checked)?.value as Face;
export const usesOtherFont = () => !fontList.value;

export function selectedLook(): Look {
  const { background, foreground, accent, warning } = Object.fromEntries(
    colors.map((name) => [name, element(name).value])
  );
  const font = fontList.value || fontNameField.value.trim() || defaultLook.font;
  return { background, foreground, accent, warning, font };
}

export function fillLook(look: Look) {
  for (const name of colors) element(name).value = look[name];
  const isListed = fonts.includes(look.font);
  fontList.value = isListed ? look.font : "";
  fontNameField.value = isListed ? "" : look.font;
}

// What the fields say, without checking it.
export function readFields(): Settings {
  const { saved, logo, isMultiAction } = state;
  const hotp = element("hotp").checked;
  const tap = element("tap").value;
  const hold = element("hold").value;
  return {
    label: saved.label ?? "",
    title: saved.title,
    face: selectedFace(),
    logo,
    copy: tap === "copy",
    enter: tap === "enter",
    reveal: hold === "show",
    holdEnter: hold === "enter",
    holdCopy: hold === "copy",
    lock: element("lock").checked,
    locked: !isMultiAction && saved.locked,
    hotp,
    digits: Number(element("digits").value) as Options["digits"],
    algorithm: element("algorithm").value as Options["algorithm"],
    period: hotp ? defaultOptions.period : element("period").valueAsNumber,
    typeDelayMs: element("delay").valueAsNumber,
    ...(element("shared-look").checked ? {} : selectedLook())
  };
}

// Shows the settings of the key in all fields.
export function fillForm(settings: Settings, isSetupKeyMissing = false) {
  state.saved = settings;
  state.isSetupKeyMissing = isSetupKeyMissing;
  const options = parseOptions(settings);
  const ownLook = parseLook(settings);
  state.logo = options.logo;
  for (const button of faceButtons) button.checked = button.value === options.face;
  element("tap").value = tapChoice(options);
  element("hold").value = holdChoice(options);
  element("lock").checked = options.lock;
  element("hotp").checked = options.hotp;
  element("digits").value = String(options.digits);
  element("algorithm").value = options.algorithm;
  element("period").value = String(options.period);
  element("delay").value = String(options.typeDelayMs);
  element("shared-look").checked = !ownLook;
  fillLook(ownLook ?? state.theme);
  setupKeyField.value = "";
  counterField.value = "0";
  element("confirm-removal").hidden = true;
  hideCode();
  refreshForm();
}

function tapChoice({ copy, enter }: Options) {
  if (copy) return "copy";
  return enter ? "enter" : "type";
}

function holdChoice({ holdEnter, holdCopy, reveal }: Options) {
  if (holdEnter) return "enter";
  if (holdCopy) return "copy";
  return reveal ? "show" : "same";
}

// Updates everything that depends on the fields. While they are invalid, the last pictures and texts stay.
export function refreshForm() {
  showFittingRows();
  refreshKeyPicture();
  const options = validOptions();
  if (!options) return;
  for (const button of faceButtons) {
    const face = button.value as Face;
    const image = button.nextElementSibling as HTMLImageElement;
    image.src = keyPicture({ ...options, face, locked: false }, Math.round(options.period * 0.7));
  }
  element("heading").textContent = keyName(options) || (state.saved.accountId ? "TOTP" : "Set up key");
  element("hint").textContent = hintText(options);
}

// The picture of the key counts down like the key itself.
export function refreshKeyPicture() {
  const options = validOptions();
  if (!options) return;
  const seconds = options.period - (Math.floor(Date.now() / 1000) % options.period);
  element<HTMLImageElement>("tile").src = keyPicture(options, seconds);
}

function keyPicture(options: Options, seconds: number) {
  const showsCode = options.face === "code" && !options.hotp;
  const code = showsCode ? "12345678".slice(0, options.digits) : undefined;
  return `data:image/svg+xml,${encodeURIComponent(keyArt({ ...state.theme, ...options, seconds, code }))}`;
}

function validOptions() {
  try {
    return parseOptions(readFields());
  } catch {
    return;
  }
}

// Shows only the rows that apply to this key.
export function showFittingRows() {
  const { saved, isSetupKeyMissing, isMultiAction, system, logo } = state;
  const isNew = needsSetupKey();
  const hotp = element("hotp").checked;
  const onlyCopies = system === "wayland";
  const isShown = {
    "setup-key-row": isNew,
    // A stored account can't change its type.
    "hotp-row": isNew,
    "counter-row": hotp,
    "period-row": !hotp,
    options: !isNew,
    manage: !!saved.accountId,
    "show-code": !isSetupKeyMissing,
    "tap-row": !onlyCopies,
    // A Multi Action step has no picture, and nothing to hold or lock.
    "hold-row": !isMultiAction && !onlyCopies,
    "lock-row": !isMultiAction,
    "logo-row": !isMultiAction,
    look: !isMultiAction,
    "face-row": !isMultiAction && !hotp,
    "code-warning": !isMultiAction && !hotp && selectedFace() === "code",
    "font-name-row": usesOtherFont(),
    "remove-logo": !!logo
  };
  for (const [id, shown] of Object.entries(isShown)) element(id).hidden = !shown;
}
