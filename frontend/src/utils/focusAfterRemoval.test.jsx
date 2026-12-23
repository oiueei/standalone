import { render, screen, fireEvent } from '@testing-library/react';
import { useState } from 'react';
import { describe, test, expect } from 'vitest';
import { focusById, focusFirstOf, neighbourIds, useFocusAfterRemoval } from './focusAfterRemoval';

function List({ fallback = true }) {
  const [rows, setRows] = useState(['a', 'b', 'c']);
  const request = useFocusAfterRemoval();
  const remove = (e, code) => {
    const row = e.currentTarget.closest('li');
    request([...neighbourIds(row, '[id^="link-"]'), fallback ? 'list-title' : null]);
    setRows((prev) => prev.filter((r) => r !== code));
  };
  return (
    <>
      <h2 id="list-title" tabIndex={-1}>
        Rows
      </h2>
      <ul>
        {rows.map((r) => (
          <li key={r}>
            <a href={`/${r}`} id={`link-${r}`}>
              {r}
            </a>
            <button onClick={(e) => remove(e, r)}>drop {r}</button>
          </li>
        ))}
      </ul>
    </>
  );
}

const drop = (name) => fireEvent.click(screen.getByRole('button', { name: `drop ${name}` }));

describe('focusAfterRemoval', () => {
  test('a removed row hands the focus to the next row, then the previous one, then the title', () => {
    render(<List />);
    drop('b');
    expect(screen.getByRole('link', { name: 'c' })).toHaveFocus();
    drop('c');
    expect(screen.getByRole('link', { name: 'a' })).toHaveFocus();
    drop('a');
    expect(screen.getByRole('heading', { name: 'Rows' })).toHaveFocus();
  });

  test('nothing is pending after the focus has been placed', () => {
    render(<List />);
    drop('a');
    screen.getByRole('button', { name: 'drop c' }).focus();
    fireEvent.click(screen.getByRole('heading', { name: 'Rows' }));
    expect(screen.getByRole('button', { name: 'drop c' })).toHaveFocus();
  });

  test('focusById takes a control itself, or the first one inside a wrapper', () => {
    render(
      <div>
        <div id="wrap">
          <span>text</span>
          <button>inside</button>
        </div>
        <button id="own">own</button>
      </div>
    );
    expect(focusById('wrap')).toBe(true);
    expect(screen.getByRole('button', { name: 'inside' })).toHaveFocus();
    expect(focusById('own')).toBe(true);
    expect(screen.getByRole('button', { name: 'own' })).toHaveFocus();
  });

  test('ids that are not on the page are skipped, and none at all moves nothing', () => {
    render(<button id="here">here</button>);
    expect(focusFirstOf(['gone', null, 'here'])).toBe(true);
    expect(screen.getByRole('button')).toHaveFocus();
    expect(focusFirstOf(['gone'])).toBe(false);
  });
});
