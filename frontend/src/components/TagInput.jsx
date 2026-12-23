import { useId, useLayoutEffect, useRef, useState } from 'react';
import { TextInput, Button, Tag } from 'hds-react';
import { useTranslation } from 'react-i18next';
import { parseLocalized, useLocalized, localizedCounter } from '../utils/localized';
import { errorKey, translateError } from '../utils/errorKey';

const MAX_TAGS = 12;
const MAX_LEN = 32;

/**
 * Chip-style free-text tag editor for the collection owner to define the
 * collection's tag vocabulary. Type a label and press Enter (or "Add") to add
 * it as a removable HDS Tag. Trims, dedupes (case-insensitive), caps at `max`
 * tags and `MAX_LEN` chars each — mirroring the backend `_normalize_tags`.
 *
 * A label may also carry one text per language, as `{"es": "Juguetes", "ca":
 * "Joguines"}`. The **raw string stays the value** — it is what the vocabulary
 * stores and what a thing's tags are checked against — so only the chip
 * resolves. The length rule is therefore mode-aware: 32 characters for a plain
 * label, 32 **per language** for a map. That is also why the input no longer
 * carries a native `maxLength`, which would have truncated a map mid-JSON.
 *
 * Props: tags (string[]), onChange (string[]), label, placeholder, helperText, max.
 */
export default function TagInput({
  tags = [],
  onChange,
  label,
  placeholder,
  helperText,
  max = MAX_TAGS,
}) {
  const { t } = useTranslation();
  const L = useLocalized();
  const [input, setInput] = useState('');
  const [error, setError] = useState('');
  const atMax = tags.length >= max;
  const fieldRef = useRef(null);
  const maxRef = useRef(null);
  const maxId = useId();
  // Adding clears the field, which disables the Add button the keyboard may be on;
  // removing takes the pressed chip away. Either way the focus goes where the next
  // label is typed, instead of falling to the top of the page. It is decided after the
  // render: the last label disables the field (the focus goes to the phrase that says the
  // maximum is reached) and removing one from the maximum enables it again.
  const wantsFocus = useRef(null); // 'field' | 'max'
  const focusField = () => {
    wantsFocus.current = 'field';
  };
  useLayoutEffect(() => {
    const want = wantsFocus.current;
    if (!want) return;
    wantsFocus.current = null;
    (atMax ? maxRef.current : fieldRef.current)?.focus();
  });

  const addTag = () => {
    const value = input.trim();
    if (!value || atMax) return;
    if (localizedCounter(value, MAX_LEN).over) {
      setError(errorKey('tags.tooLong', { limit: MAX_LEN }));
      return;
    }
    if (tags.some((tg) => tg.toLowerCase() === value.toLowerCase())) {
      setInput('');
      setError('');
      focusField();
      return;
    }
    onChange([...tags, value]);
    setInput('');
    setError('');
    focusField();
  };

  return (
    <div className="tag-input">
      <TextInput
        ref={fieldRef}
        id="collection-tag-input"
        label={label}
        placeholder={placeholder}
        helperText={`${helperText ? helperText + ' · ' : ''}${tags.length}/${max}`}
        value={input}
        invalid={!!error}
        errorText={translateError(t, error)}
        onChange={(e) => {
          setInput(e.target.value);
          if (error) setError('');
        }}
        onKeyDown={(e) => {
          if (e.key === 'Enter') {
            e.preventDefault();
            addTag();
          }
        }}
        disabled={atMax}
        aria-describedby={atMax ? maxId : undefined}
      />
      {atMax && (
        <p id={maxId} ref={maxRef} tabIndex={-1} className="text-muted">
          {t('tags.maxReached', { max })}
        </p>
      )}
      <Button
        variant="secondary"
        size="small"
        onClick={addTag}
        disabled={!input.trim() || atMax}
        style={{ marginTop: 'var(--spacing-2-xs)' }}
      >
        {t('tags.add')}
      </Button>
      {tags.length > 0 && (
        <div className="tag-chip-row">
          {tags.map((tg) => {
            const localized = parseLocalized(tg);
            return (
              <Tag
                key={tg}
                onDelete={() => {
                  onChange(tags.filter((x) => x !== tg));
                  focusField();
                }}
                // HDS v6 makes the whole chip the delete control — one
                // `<div role="button">` whose accessible name is just the label,
                // with no word anywhere for what activating it does. So the name
                // has to say it, or a screen reader announces "button, Vintage"
                // and nothing about removal. See the HDS notes in CLAUDE.md.
                aria-label={t('tags.remove', { tag: L(tg) })}
                // A localized chip reads as words like any other; the tooltip names
                // the languages it carries, so the owner can tell the two apart.
                title={localized ? Object.keys(localized).join(' · ') : undefined}
              >
                {L(tg)}
              </Tag>
            );
          })}
        </div>
      )}
    </div>
  );
}
