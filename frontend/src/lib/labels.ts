// Small texts shared by the form and the list (tested in test/titles.test.mjs).

/** The heading of an item card: "Item 1: GUTTER" with a title, "Item 1" without. */
export const itemHeading = (n: number, title?: string) => { const t = (title ?? '').trim(); return t ? `Item ${n}: ${t}` : `Item ${n}`; };

/** Why a search result was found, when it is not the number, company or project. */
export type Matched = { kind: 'title'; item: number; title: string } | { kind: 'subject' };
/** "Matched: Item 2 - GUTTER" / "Matched: Subject"; empty without a match. */
export const matchedText = (m?: Matched | null) => (!m ? '' : m.kind === 'subject' ? 'Matched: Subject' : `Matched: Item ${m.item} - ${m.title}`);

/**
 * A title while it is typed: UPPER CASE, repeated spaces collapsed (tabs/line breaks from a paste count as spaces).
 * Not trimmed yet, so a space can be typed between words.
 */
export const typeTitle = (s: string) => String(s ?? '').replace(/[\t\r\n]+/g, ' ').replace(/ {2,}/g, ' ').toUpperCase();
/** A title as saved: like typeTitle, and trimmed. */
export const cleanTitle = (s: string) => typeTitle(s).trim();
/** Where the cursor goes after typeTitle changed the text: the same place in the converted text. */
export const caretAfter = (raw: string, caret: number | null) => (caret === null ? null : typeTitle(raw.slice(0, caret)).length);
/** Label of topic row i (0-based): "1)", "2)", ... */
export const topicLabel = (i: number) => `${i + 1})`;
