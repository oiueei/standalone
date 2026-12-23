import { useId } from 'react';
import { useTranslation } from 'react-i18next';
import { Koros, IconCheck } from 'hds-react';

const KORO_TYPES = ['basic', 'beat', 'calm', 'pulse', 'vibration', 'wave'];

export default function KoroSelector({ value, onChange }) {
  const { t } = useTranslation();
  const name = useId();

  return (
    <fieldset className="koro-selector">
      <legend className="koro-selector-label">{t('createCollection.koroLabel')}</legend>
      <div className="koro-selector-grid">
        {KORO_TYPES.map((type) => {
          const selected = type === value;
          return (
            <label key={type} className={`koro-option${selected ? ' koro-option--selected' : ''}`}>
              <input
                type="radio"
                className="choice-input"
                name={name}
                value={type}
                checked={selected}
                onChange={() => onChange(type)}
              />
              <span className="koro-preview" aria-hidden="true">
                <Koros type={type} style={{ fill: 'var(--color-white)' }} />
              </span>
              <span className="koro-name">{t('koro.' + type)}</span>
              {selected && (
                <span className="koro-check">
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
