/** Excerpts copied from the forum often begin with a literal 简介 label. */
export function cleanExcerpt(excerpt: string | null): string | null {
  const cleaned = excerpt?.replace(/^\s*简介\s*[:：]?\s*/, "").trim();
  return cleaned ? cleaned : null;
}

/** `常见问题 FAQ` -> `常见问题`: official titles repeat themselves in English. */
export function chinese(title: string): string {
  return /^(.*[\u4e00-\u9fff）])\s+[\x20-\x7e]+$/.exec(title)?.[1] ?? title;
}
