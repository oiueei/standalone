import { CONTENT_START_ID } from './ContentStart';

/**
 * «Skip to content»: to the start of the page's content (`ContentStart`, after the hero)
 * when it has one, else to `<main>`. The address stays `#main` for whoever has no script.
 */
export default function SkipLink({ children }) {
  const go = (event) => {
    const start = document.getElementById(CONTENT_START_ID);
    event.preventDefault();
    const target = start || document.getElementById('main');
    target?.focus();
    target?.scrollIntoView?.({ block: 'start' });
  };
  return (
    <a href="#main" className="skip-link" onClick={go}>
      {children}
    </a>
  );
}
