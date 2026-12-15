/**
 * A name as words, where nothing labels it — the last resort, and it never inflects:
 * `isLocatedIn` → `is located in`, `TagClass` → `tag class`, `birth_date` → `birth date`; an acronym
 * keeps its case.
 */
export const splitWords = (name: string) =>
  name
    .split(/(?<=[a-z0-9])(?=[A-Z])|[_\s]+/)
    .filter(Boolean)
    .map((w) => (w.length > 1 && w === w.toUpperCase() ? w : w.toLowerCase()))
    .join(" ");
