// Attendance sheet as a real PDF (vector text, one page per slice of the grid). Fonts are the open-source
// Noto faces in public/fonts/attendance (SIL Open Font License): Noto Sans, Noto Sans Thai, Noto Sans KR
// and Noto Sans JP. fontkit subsets each face to the glyphs this sheet actually uses. Loaded only when
// someone saves or shares — see loadSheetFonts.

import type { PDFDocument, PDFFont, PDFPage, RGB } from "@cantoo/pdf-lib";

interface GlyphFont {
  glyphForCodePoint(codePoint: number): { id: number };
}
import { placeSheet, SHEET_PAGE, type AttendanceSheet, type AttendanceSheetLabels, type SheetBlock, type SheetGlyph } from "./attendance-sheet";

export interface SheetFontBytes {
  latin: Uint8Array;
  thai: Uint8Array;
  kr: Uint8Array;
  jp: Uint8Array;
}

type Face = keyof SheetFontBytes;

const ORDER: Record<string, Face[]> = {
  thai: ["thai", "latin", "jp", "kr"],
  hangul: ["kr", "jp", "latin", "thai"],
  kana: ["jp", "kr", "latin", "thai"],
  cjk: ["jp", "kr", "latin", "thai"],
  latin: ["latin", "kr", "jp", "thai"],
};

function scriptOf(code: number): keyof typeof ORDER {
  if (code >= 0x0e00 && code <= 0x0e7f) return "thai";
  if ((code >= 0x1100 && code <= 0x11ff) || (code >= 0x3130 && code <= 0x318f) || (code >= 0xac00 && code <= 0xd7af)) return "hangul";
  if ((code >= 0x3040 && code <= 0x30ff) || (code >= 0x31f0 && code <= 0x31ff) || (code >= 0xff65 && code <= 0xff9f)) return "kana";
  if ((code >= 0x3400 && code <= 0x9fff) || (code >= 0xf900 && code <= 0xfaff)) return "cjk";
  return "latin";
}

function supports(font: GlyphFont, code: number): boolean {
  try {
    return font.glyphForCodePoint(code).id !== 0;
  } catch {
    return false;
  }
}

function runs(text: string, faces: Record<Face, GlyphFont>): { face: Face; text: string }[] {
  const out: { face: Face; text: string }[] = [];
  for (const ch of text) {
    const code = ch.codePointAt(0) ?? 0;
    const face = ORDER[scriptOf(code)].find((name) => supports(faces[name], code));
    if (!face) continue;
    const last = out[out.length - 1];
    if (last?.face === face) last.text += ch;
    else out.push({ face, text: ch });
  }
  return out;
}

type RgbFn = (r: number, g: number, b: number) => RGB;

function colorOf(rgb: RgbFn, hex: string) {
  const n = Number.parseInt(hex.slice(1), 16);
  return rgb(((n >> 16) & 255) / 255, ((n >> 8) & 255) / 255, (n & 255) / 255);
}

/** Top-left layout y → PDF baseline on a page of this height. */
function baseline(pageH: number, top: number, size: number): number {
  return pageH - top - size * 0.8;
}

async function openFonts(fonts: SheetFontBytes): Promise<{ measure: (text: string, size: number) => number; doc: PDFDocument; embedded: Record<Face, PDFFont>; faces: Record<Face, GlyphFont>; rgb: RgbFn }> {
  type FontkitMod = Parameters<PDFDocument["registerFontkit"]>[0];
  const [{ PDFDocument, rgb }, fontkit] = await Promise.all([
    import("@cantoo/pdf-lib"),
    // @ts-expect-error fontkit 2 ships no declaration file
    import("fontkit") as Promise<FontkitMod>,
  ]);
  const doc = await PDFDocument.create();
  doc.registerFontkit(fontkit);
  const openFace = (buf: Uint8Array) => fontkit.create(buf) as unknown as GlyphFont;
  const faces: Record<Face, GlyphFont> = {
    latin: openFace(fonts.latin),
    thai: openFace(fonts.thai),
    kr: openFace(fonts.kr),
    jp: openFace(fonts.jp),
  };
  const embedded: Record<Face, PDFFont> = {
    latin: await doc.embedFont(fonts.latin, { subset: true }),
    thai: await doc.embedFont(fonts.thai, { subset: true }),
    kr: await doc.embedFont(fonts.kr, { subset: true }),
    jp: await doc.embedFont(fonts.jp, { subset: true }),
  };
  const measure = (text: string, size: number) => runs(text, faces).reduce((sum, run) => sum + embedded[run.face].widthOfTextAtSize(run.text, size), 0);
  return { measure, doc, embedded, faces, rgb };
}

/** Real glyph widths, for the overflow checks. */
export async function measureWithSheetFonts(fonts: SheetFontBytes): Promise<(text: string, size: number) => number> {
  return (await openFonts(fonts)).measure;
}

export async function buildAttendancePdf(sheet: AttendanceSheet, labels: AttendanceSheetLabels, fonts: SheetFontBytes): Promise<Uint8Array> {
  const { doc, measure, embedded, faces, rgb } = await openFonts(fonts);
  const placed = placeSheet(sheet, labels, measure);
  const pages: PDFPage[] = [];
  for (let i = 0; i < placed.pageCount; i++) pages.push(doc.addPage([SHEET_PAGE.width, placed.pageHeights[i] ?? SHEET_PAGE.height]));

  const paint = (block: SheetBlock) => {
    const pageH = placed.pageHeights[block.page] ?? SHEET_PAGE.height;
    pages[block.page]?.drawRectangle({
      x: block.x,
      y: pageH - block.y - block.h,
      width: Math.max(0, block.w),
      height: Math.max(0, block.h),
      color: colorOf(rgb, block.fill),
    });
  };
  for (const block of placed.blocks) paint(block);
  for (const rule of placed.rules) {
    const pageH = placed.pageHeights[rule.page] ?? SHEET_PAGE.height;
    pages[rule.page]?.drawLine({
      start: { x: rule.x, y: pageH - rule.y },
      end: { x: rule.x + rule.w, y: pageH - rule.y },
      thickness: 0.7,
      color: colorOf(rgb, rule.color),
    });
  }
  for (const glyph of placed.glyphs) drawGlyph(pages[glyph.page], placed.pageHeights[glyph.page] ?? SHEET_PAGE.height, glyph, embedded, faces, rgb);

  doc.setTitle(`${labels.title} ${sheet.month}`.trim());
  doc.setCreator("Sawadee TAX");
  doc.setProducer("Sawadee TAX");
  return doc.save();
}

function drawGlyph(page: PDFPage | undefined, pageH: number, glyph: SheetGlyph, embedded: Record<Face, PDFFont>, faces: Record<Face, GlyphFont>, rgb: RgbFn) {
  if (!page) return;
  let x = glyph.x;
  const y = baseline(pageH, glyph.y, glyph.size);
  for (const run of runs(glyph.text, faces)) {
    page.drawText(run.text, { x, y, size: glyph.size, font: embedded[run.face], color: colorOf(rgb, glyph.color) });
    x += embedded[run.face].widthOfTextAtSize(run.text, glyph.size);
  }
}

const FONT_FILES: Record<Face, string> = {
  latin: "NotoSans-Regular.ttf",
  thai: "NotoSansThai-Regular.ttf",
  kr: "NotoSansKR-Regular.woff",
  jp: "NotoSansJP-Regular.woff",
};

let fontPromise: Promise<SheetFontBytes> | null = null;

/** Same-origin font files. The first share downloads them; the browser keeps them after that. */
export function loadSheetFonts(): Promise<SheetFontBytes> {
  fontPromise ??= (async () => {
    try {
      const out = {} as SheetFontBytes;
      for (const [key, name] of Object.entries(FONT_FILES) as [Face, string][]) {
        const res = await fetch(`/fonts/attendance/${name}`);
        if (!res.ok) throw new Error("font");
        out[key] = new Uint8Array(await res.arrayBuffer());
      }
      return out;
    } catch (error) {
      fontPromise = null;
      throw error;
    }
  })();
  return fontPromise;
}
