import { logoSizes, maxLogoLength } from "../shared/settings";
import { saveEdit } from "./edits";
import { showError, state } from "./page";

const maxFileSize = 12 * 1024 * 1024;

export async function useLogo(file: File) {
  try {
    const image = await loadImage(file);
    if (state.isBusy) return;
    state.logo = logoSizes.map((size) => drawSquare(image, size)).find((data) => data.length <= maxLogoLength);
    saveEdit();
  } catch {
    showError("Could not use that image. Try a PNG, JPG, WebP or SVG under 12 MB.");
  }
}

export function removeLogo() {
  state.logo = undefined;
  saveEdit();
}

async function loadImage(file: File) {
  if (file.size > maxFileSize) throw new Error("Too large");
  const url = URL.createObjectURL(file);
  try {
    const image = new Image();
    image.src = url;
    await image.decode();
    return image;
  } finally {
    URL.revokeObjectURL(url);
  }
}

// Redraws the image as a small PNG. That drops its metadata, and any script or link inside an SVG.
function drawSquare(image: HTMLImageElement, size: number) {
  const scale = size / Math.max(image.naturalWidth, image.naturalHeight);
  const width = Math.round(image.naturalWidth * scale);
  const height = Math.round(image.naturalHeight * scale);
  const canvas = document.createElement("canvas");
  canvas.width = canvas.height = size;
  const context = canvas.getContext("2d");
  if (!context || !Number.isFinite(scale)) throw new Error("Not drawable");
  context.imageSmoothingQuality = "high";
  context.drawImage(image, (size - width) / 2, (size - height) / 2, width, height);
  return canvas.toDataURL("image/png");
}
