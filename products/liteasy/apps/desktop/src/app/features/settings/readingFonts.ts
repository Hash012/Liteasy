// Windows can resolve an incomplete Source Han family to Heavy even at weight 400.
const legacySerif = '"Noto Serif CJK SC", "Source Han Serif SC", "Songti SC", SimSun, Georgia, serif';
export const readingFonts = {
  serif: { label: "衬线 · 宋体", family: '"Songti SC", SimSun, "Noto Serif CJK SC", "Source Han Serif SC", Georgia, serif' },
  sans: { label: "无衬线 · 黑体", family: '"Segoe UI", "Microsoft YaHei", "Noto Sans CJK SC", sans-serif' },
  system: { label: "跟随界面", family: "inherit" },
};
export const readingFontOptions = Object.values(readingFonts).map((font) => ({ label: font.label, value: font.family }));
export const defaultReadingFontFamily = readingFonts.serif.family;
export const defaultReadingFontCss = `var(--reader-font-family, ${defaultReadingFontFamily})`;
export function normalizeReadingFontFamily(value: unknown): string {
  if (value === legacySerif) return defaultReadingFontFamily;
  return typeof value === "string" && value.trim() && value.length <= 512 && !/[\x00-\x1f]/.test(value)
    ? value.trim() : defaultReadingFontFamily;
}
