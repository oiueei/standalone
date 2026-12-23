import { useState } from 'react';
import { render, screen, fireEvent, cleanup } from '@testing-library/react';
import { describe, test, expect, vi } from 'vitest';
import TagInput from './TagInput';

// TagInput defines the collection's tag vocabulary — what it hands to onChange
// is what the backend stores and what a thing's tags are validated against.

function renderInput(props = {}) {
  const onChange = vi.fn();
  render(<TagInput tags={[]} onChange={onChange} label="Tags" {...props} />);
  return onChange;
}

const typeAndAdd = (value) => {
  fireEvent.change(screen.getByLabelText('Tags'), { target: { value } });
  fireEvent.click(screen.getByRole('button', { name: 'Add' }));
};

describe('TagInput (the tag vocabulary editor)', () => {
  test('adding a label trims it and clears the input', () => {
    const onChange = renderInput();

    typeAndAdd('  Juguetes  ');

    expect(onChange).toHaveBeenCalledWith(['Juguetes']);
    expect(screen.getByLabelText('Tags')).toHaveValue('');
  });

  test('Enter adds the label without submitting anything', () => {
    const onChange = renderInput();

    fireEvent.change(screen.getByLabelText('Tags'), { target: { value: 'Herramientas' } });
    fireEvent.keyDown(screen.getByLabelText('Tags'), { key: 'Enter' });

    expect(onChange).toHaveBeenCalledWith(['Herramientas']);
  });

  test('a duplicate differing only in case is silently dropped', () => {
    const onChange = renderInput({ tags: ['Juguetes'] });

    typeAndAdd('JUGUETES');

    expect(onChange).not.toHaveBeenCalled();
    expect(screen.getByLabelText('Tags')).toHaveValue('');
  });

  test('a plain label over 32 characters is refused inline', () => {
    const onChange = renderInput();

    typeAndAdd('x'.repeat(33));

    expect(onChange).not.toHaveBeenCalled();
    expect(screen.getByText(/over 32 characters/)).toBeInTheDocument();
  });

  test('a localized map gets 32 per language — and the RAW string stays the value', () => {
    const onChange = renderInput();
    const map = '{"es": "Juguetes", "ca": "Joguines"}';

    typeAndAdd(map);

    // The raw JSON (44 chars) is longer than 32 — the limit must apply per
    // language, not to the serialized string.
    expect(onChange).toHaveBeenCalledWith([map]);
  });

  test('a localized chip shows words, names its languages, and one long language is refused', () => {
    const onChange = renderInput({ tags: ['{"es": "Juguetes", "ca": "Joguines"}'] });

    // The chip resolves to a reader word, never raw JSON; the tooltip names
    // the languages so the owner can tell the two kinds apart.
    expect(screen.getByText('Juguetes')).toBeInTheDocument();
    expect(screen.queryByText(/"es"/)).not.toBeInTheDocument();
    expect(screen.getByTitle('es · ca')).toBeInTheDocument();

    typeAndAdd(`{"es": "corto", "ca": "${'x'.repeat(33)}"}`);
    expect(onChange).not.toHaveBeenCalled();
    expect(screen.getByText(/over 32 characters/)).toBeInTheDocument();
  });

  test('a chip says that activating it removes the tag, and removes it', () => {
    // HDS v6 makes the whole chip one `<div role="button">` and names it from
    // its own text, so without an aria-label the only thing announced is the
    // tag — never that pressing it deletes. The name is the affordance here.
    const onChange = renderInput({ tags: ['Vintage', 'Retro'] });

    const chip = screen.getByRole('button', { name: 'Remove Vintage' });
    fireEvent.click(chip);
    expect(onChange).toHaveBeenCalledWith(['Retro']);
  });

  test('a localized chip is named by the words, not the raw map', () => {
    renderInput({ tags: ['{"es": "Juguetes", "ca": "Joguines"}'] });

    expect(screen.getByRole('button', { name: 'Remove Juguetes' })).toBeInTheDocument();
  });

  test('at the cap of 12 the input and Add are disabled', () => {
    renderInput({ tags: Array.from({ length: 12 }, (_, i) => `tag-${i}`) });

    expect(screen.getByLabelText('Tags')).toBeDisabled();
    expect(screen.getByRole('button', { name: 'Add' })).toBeDisabled();
  });
});

// The labels live in the page's state, so these tests keep them in a real one: the
// focus is judged after the chips and the Add button have been re-rendered.
function Stateful({ start = [] }) {
  const [tags, setTags] = useState(start);
  return <TagInput tags={tags} onChange={setTags} label="Tags" />;
}

describe('TagInput keeps the focus where the next label is typed', () => {
  test('Add pressed from the keyboard leaves the focus in the text field, not on a button that is now disabled', () => {
    render(<Stateful />);
    const field = screen.getByLabelText('Tags');
    fireEvent.change(field, { target: { value: 'dos' } });
    const add = screen.getByRole('button', { name: 'Add' });
    add.focus();

    fireEvent.click(add);

    expect(add).toBeDisabled();
    expect(field).toHaveFocus();
  });

  test('Enter in the field keeps the focus in the field', () => {
    render(<Stateful />);
    const field = screen.getByLabelText('Tags');
    field.focus();
    fireEvent.change(field, { target: { value: 'dos' } });

    fireEvent.keyDown(field, { key: 'Enter' });

    expect(screen.getByRole('button', { name: 'Remove dos' })).toBeInTheDocument();
    expect(field).toHaveFocus();
  });

  test('removing a label, which takes its chip away, sends the focus to the text field', () => {
    render(<Stateful start={['uno', 'dos']} />);
    const chip = screen.getByRole('button', { name: 'Remove uno' });
    chip.focus();

    fireEvent.click(chip);

    expect(screen.queryByRole('button', { name: 'Remove uno' })).toBeNull();
    expect(screen.getByLabelText('Tags')).toHaveFocus();
  });
});

describe('TagInput at its maximum says so, and the focus goes there', () => {
  const full = (n) => Array.from({ length: n }, (_, i) => `tag-${i}`);

  test('only at the maximum, a phrase says so and is joined to the field', () => {
    render(<Stateful start={full(11)} />);
    expect(screen.queryByText(/reached the maximum/)).toBeNull();

    cleanup();
    render(<Stateful start={full(12)} />);
    const phrase = screen.getByText(
      'You have reached the maximum of 12 tags. Remove one to add another.'
    );
    expect(phrase).toHaveAttribute('id');
    expect(screen.getByLabelText('Tags').getAttribute('aria-describedby')).toContain(phrase.id);
  });

  test('adding the last label disables the field and the focus goes to the phrase', () => {
    render(<Stateful start={full(11)} />);
    const field = screen.getByLabelText('Tags');
    field.focus();
    fireEvent.change(field, { target: { value: 'last' } });

    fireEvent.keyDown(field, { key: 'Enter' });

    expect(field).toBeDisabled();
    expect(screen.getByText(/reached the maximum/)).toHaveFocus();
  });

  test('the Add button pressed for the last label does the same', () => {
    render(<Stateful start={full(11)} />);
    fireEvent.change(screen.getByLabelText('Tags'), { target: { value: 'last' } });
    const add = screen.getByRole('button', { name: 'Add' });
    add.focus();

    fireEvent.click(add);

    expect(screen.getByText(/reached the maximum/)).toHaveFocus();
  });

  test('removing a label from the maximum puts the focus in the field, enabled again', () => {
    render(<Stateful start={full(12)} />);
    const chip = screen.getByRole('button', { name: 'Remove tag-0' });
    chip.focus();

    fireEvent.click(chip);

    const field = screen.getByLabelText('Tags');
    expect(field).toBeEnabled();
    expect(field).toHaveFocus();
    expect(screen.queryByText(/reached the maximum/)).toBeNull();
  });
});
