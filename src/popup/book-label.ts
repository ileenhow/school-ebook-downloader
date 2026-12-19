import type { BookItem } from "../shared/catalog";

/** Keep the subject and volume visible in the narrow list without changing the catalog record. */
export function bookLabel(book: BookItem): { title: string; meta: string } {
  const revision = book.title.match(/^（根据(\d{4})年版课程标准修订）\s*/u);
  const title = book.title.slice(revision?.[0].length ?? 0)
    .replace(/^(?:义务教育|普通高中)教科书\s*[·•]\s*/u, "")
    .trim() || book.title;
  const compact = title.replace(/\s/gu, "");
  const parts = [book.subject, book.grade, book.volume].filter(Boolean);
  const meta = [book.stage, book.subject, book.grade, book.volume, book.publisher]
    .filter((part) => part && !compact.includes(part.replace(/\s/gu, "")));
  if (revision) meta.push(`${revision[1]} 课标`);
  return {
    title: compact === parts.join("") ? parts.join(" ") : title,
    meta: meta.join(" · ")
  };
}
