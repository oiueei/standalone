import { useId } from 'react';
import { useTranslation } from 'react-i18next';
import { IconCheck } from 'hds-react';

/**
 * The palettes of the twelve, one native radio each (one stop of Tab; the arrows move and choose). `value` is the code of the chosen one, or
 * empty for none (a new collection draws one when none is picked, and `hint` says so).
 */
export default function TheeemeSelector({ theeemes, value, onChange, hint }) {
  const { t } = useTranslation();
  const name = useId();

  if (!theeemes || theeemes.length === 0) return null;

  return (
    <fieldset className="theeeme-selector">
      <legend className="theeeme-selector-label">{t('createCollection.theeemeLabel')}</legend>
      {hint && <p className="weekday-field-helper">{hint}</p>}
      <div className="theeeme-selector-grid">
        {theeemes.map((th) => {
          const selected = th.code === value;
          return (
            <label
              key={th.code}
              className={`theeeme-option${selected ? ' theeeme-option--selected' : ''}`}
            >
              <input
                type="radio"
                className="choice-input"
                name={name}
                value={th.code}
                checked={selected}
                onChange={() => onChange(th.code)}
              />
              <span className="theeeme-swatches" aria-hidden="true">
                <span
                  className="theeeme-swatch"
                  style={{ backgroundColor: `var(--color-${th.color_01})` }}
                />
                <span
                  className="theeeme-swatch"
                  style={{ backgroundColor: `var(--color-${th.color_02})` }}
                />
                <span
                  className="theeeme-swatch"
                  style={{ backgroundColor: `var(--color-${th.color_03})` }}
                />
              </span>
              <span className="theeeme-name">{th.name}</span>
              {selected && (
                <span className="theeeme-check">
                  <IconCheck size="xs" aria-hidden="true" />
                </span>
              )}
            </label>
          );
        })}
      </div>
    </fieldset>
  );
}
