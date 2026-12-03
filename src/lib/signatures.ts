import { collection, deleteDoc, doc } from "firebase/firestore";
import { loggedSet } from "@/lib/audit";
import { db } from "@/lib/firebase";

/**
 * A saved signature (Settings → Signatures): who signs on behalf of the company. Documents keep a copy
 * of the one picked (name, designation and image), so a document reads the same later, in shared links
 * and PDFs, even if the template is changed or removed.
 */
export interface SignatureTemplate {
  id: string;
  name: string;
  designation: string;
  /** PNG data URL with a transparent background. */
  image: string;
  order?: number;
  createdAt?: number;
  updatedAt?: number;
}

/** What a document stores in its `signatory` field. */
export interface Signatory {
  id: string;
  name: string;
  designation: string;
  image: string;
}

export const SIGNATURES = "signatures";

export const toSignatory = (t: SignatureTemplate): Signatory => ({ id: t.id, name: t.name, designation: t.designation, image: t.image });

/** Reads a document's signatory field, if it holds one. */
export function signatoryOf(value: unknown): Signatory | null {
  const s = value as Partial<Signatory> | null | undefined;
  return s && typeof s === "object" && typeof s.name === "string" && s.name ? { id: s.id ?? "", name: s.name, designation: s.designation ?? "", image: s.image ?? "" } : null;
}

/**
 * Trims the empty margin around a signature and shrinks it to fit 600×200, keeping transparency.
 * A white background (a scanned or photographed signature) is turned transparent.
 */
export async function prepareSignature(file: File): Promise<string> {
  const url = URL.createObjectURL(file);
  try {
    const img = await new Promise<HTMLImageElement>((resolve, reject) => {
      const i = new Image();
      i.onload = () => resolve(i);
      i.onerror = () => reject(new Error("That file isn't a picture we can read. Use a PNG."));
      i.src = url;
    });
    const w = img.naturalWidth;
    const h = img.naturalHeight;
    const src = document.createElement("canvas");
    src.width = w;
    src.height = h;
    const g = src.getContext("2d", { willReadFrequently: true })!;
    g.drawImage(img, 0, 0);
    const data = g.getImageData(0, 0, w, h);
    const px = data.data;
    // Near-white pixels become transparent, so a signature on white paper works too.
    for (let i = 0; i < px.length; i += 4) {
      const light = Math.min(px[i]!, px[i + 1]!, px[i + 2]!);
      if (light > 235) px[i + 3] = 0;
      else if (light > 200) px[i + 3] = Math.round(px[i + 3]! * ((235 - light) / 35));
    }
    g.putImageData(data, 0, 0);
    // Find the ink.
    let top = h, left = w, right = -1, bottom = -1;
    for (let y = 0; y < h; y++) {
      for (let x = 0; x < w; x++) {
        if (px[(y * w + x) * 4 + 3]! > 24) {
          if (x < left) left = x;
          if (x > right) right = x;
          if (y < top) top = y;
          if (y > bottom) bottom = y;
        }
      }
    }
    if (right < 0) throw new Error("The picture looks empty. Use a signature in dark ink.");
    const pad = 6;
    left = Math.max(0, left - pad);
    top = Math.max(0, top - pad);
    right = Math.min(w - 1, right + pad);
    bottom = Math.min(h - 1, bottom + pad);
    const cw = right - left + 1;
    const ch = bottom - top + 1;
    const scale = Math.min(1, 600 / cw, 200 / ch);
    const out = document.createElement("canvas");
    out.width = Math.max(1, Math.round(cw * scale));
    out.height = Math.max(1, Math.round(ch * scale));
    out.getContext("2d")!.drawImage(src, left, top, cw, ch, 0, 0, out.width, out.height);
    const png = out.toDataURL("image/png");
    if (png.length > 400_000) throw new Error("The signature picture is too detailed. Try a simpler or smaller PNG.");
    return png;
  } finally {
    URL.revokeObjectURL(url);
  }
}

export async function saveSignature(t: Omit<SignatureTemplate, "id"> & { id?: string }) {
  const now = Date.now();
  const ref = t.id ? doc(db(), SIGNATURES, t.id) : doc(collection(db(), SIGNATURES));
  const { id: _id, ...rest } = t;
  void _id;
  await loggedSet(ref, { ...rest, name: rest.name.trim(), designation: rest.designation.trim(), createdAt: rest.createdAt ?? now, updatedAt: now });
  return ref.id;
}

export async function removeSignature(id: string) {
  await deleteDoc(doc(db(), SIGNATURES, id));
}
