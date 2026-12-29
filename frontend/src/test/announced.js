import { screen, waitFor } from '@testing-library/react';
import { expect } from 'vitest';

/** The text of the app's `Announcer`, which the test must have rendered. */
export const announced = () => screen.getByTestId('announcer').textContent;

/** Waits for the announcer to say `text` (it writes after a short wait). */
export const hears = (text) => waitFor(() => expect(announced()).toContain(text));
