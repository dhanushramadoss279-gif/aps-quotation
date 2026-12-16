// Small texts shared by the form and the list (tested in test/titles.test.mjs).

/** The heading of an item card: "Item 1: GUTTER" with a title, "Item 1" without. */
export const itemHeading = (n: number, title?: string) => { const t = (title ?? '').trim(); return t ? `Item ${n}: ${t}` : `Item ${n}`; };

/** Why a search result was found, when it is not the number, company or project. */
export type Matched = { kind: 'title'; item: number; title: string } | { kind: 'subject' };
/** "Matched: Item 2 - GUTTER" / "Matched: Subject"; empty without a match. */
export const matchedText = (m?: Matched | null) => (!m ? '' : m.kind === 'subject' ? 'Matched: Subject' : `Matched: Item ${m.item} - ${m.title}`);
