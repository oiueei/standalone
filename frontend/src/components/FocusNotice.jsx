import { useEffect, useRef } from 'react';
import NamedNotice from './NamedNotice';

/**
 * The confirmation that takes the place of what was just sent («Sent», «You're all set!»).
 * It takes the focus as it appears, which rescues the focus the vanished button held and
 * gets the whole message read, label and sentence together.
 */
export default function FocusNotice({ label, type, style, children }) {
  const ref = useRef(null);
  useEffect(() => {
    ref.current.focus();
  }, []);
  return (
    <NamedNotice
      ref={ref}
      className="focus-notice"
      label={label}
      type={type}
      notification={{ style }}
    >
      {children}
    </NamedNotice>
  );
}
