import { useLayoutEffect, useRef, useState, type InputHTMLAttributes, type Ref } from 'react';
import { caretAfter, typeTitle } from '../lib/labels';

/**
 * A text box for titles: whatever is typed or pasted becomes UPPER CASE at once (repeated spaces collapsed), with the
 * cursor kept where it was. While an input method (IME) is composing a character, the text is left alone and
 * converted when the character is finished.
 */
export default function TitleInput({ value, onChange, inputRef, ...rest }: { value: string; onChange: (v: string) => void; inputRef?: Ref<HTMLInputElement> } & Omit<InputHTMLAttributes<HTMLInputElement>, 'value' | 'onChange'>) {
  const own = useRef<HTMLInputElement | null>(null);
  const caret = useRef<number | null>(null); const composing = useRef(false);
  const [draft, setDraft] = useState<string | null>(null); // the raw text while composing
  const change = (raw: string, pos: number | null) => { caret.current = caretAfter(raw, pos); onChange(typeTitle(raw)); };
  useLayoutEffect(() => { // put the cursor back after the text was converted
    const el = own.current; const c = caret.current;
    if (el && c !== null && document.activeElement === el) { caret.current = null; el.setSelectionRange(c, c); }
  });
  const setRef = (el: HTMLInputElement | null) => {
    own.current = el;
    if (typeof inputRef === 'function') inputRef(el); else if (inputRef) (inputRef as { current: HTMLInputElement | null }).current = el;
  };
  return <input {...rest} ref={setRef} autoCapitalize="characters" value={draft ?? value}
    onCompositionStart={(e) => { composing.current = true; setDraft(e.currentTarget.value); }}
    onCompositionEnd={(e) => { composing.current = false; setDraft(null); change(e.currentTarget.value, e.currentTarget.selectionStart); }}
    onChange={(e) => { if (composing.current) { setDraft(e.target.value); return; } change(e.target.value, e.target.selectionStart); }} />;
}
