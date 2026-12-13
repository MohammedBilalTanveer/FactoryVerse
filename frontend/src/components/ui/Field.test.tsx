import { render, screen } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { Field, Input } from './primitives';

describe('Field', () => {
  it('ties hint and error text to the control and flags it invalid', () => {
    render(
      <Field label="Title" htmlFor="t" hint="Defaults to the file name" error="Title is required">
        <Input id="t" />
      </Field>,
    );
    const input = screen.getByLabelText('Title');
    expect(input).toHaveAttribute('aria-invalid', 'true');
    expect(input).toHaveAccessibleDescription('Defaults to the file name Title is required');
    expect(screen.getByRole('alert')).toHaveTextContent('Title is required');
  });

  it('adds nothing when there is no hint or error', () => {
    render(
      <Field label="Name" htmlFor="n">
        <Input id="n" />
      </Field>,
    );
    const input = screen.getByLabelText('Name');
    expect(input).not.toHaveAttribute('aria-describedby');
    expect(input).not.toHaveAttribute('aria-invalid');
  });
});
