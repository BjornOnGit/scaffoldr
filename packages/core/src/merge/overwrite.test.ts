import { ScaffoldrError } from '@scaffoldr/errors';
import { describe, expect, test } from 'vitest';
import { overwrite } from './overwrite.js';

function errorFrom(run: () => unknown): ScaffoldrError {
  try {
    run();
  } catch (error) {
    if (error instanceof ScaffoldrError) {
      return error;
    }
    throw error;
  }
  throw new Error('Expected the call to throw, but it did not.');
}

describe('overwrite', () => {
  test('is called overwrite', () => {
    expect(overwrite.name).toBe('overwrite');
  });

  test('returns the incoming content for a new file', () => {
    const ctx = { path: 'lib/paystack.ts', owner: 'payments-paystack' };

    expect(overwrite.apply(undefined, 'new', ctx)).toBe('new');
  });

  test('returns the incoming content when the same owner writes the file again', () => {
    const ctx = { path: 'lib/paystack.ts', owner: 'payments-paystack', existingOwner: 'payments-paystack' };

    expect(overwrite.apply('old', 'new', ctx)).toBe('new');
  });

  test('keeps an empty existing file from being treated as a new one', () => {
    const ctx = { path: 'a.txt', owner: 'b-mod', existingOwner: 'a-mod' };

    expect(errorFrom(() => overwrite.apply('', 'new', ctx)).code).toBe('MERGE_CONFLICT');
  });

  test('throws MERGE_CONFLICT with both owners in the message when the owner differs', () => {
    const ctx = { path: 'lib/pay.ts', owner: 'payments-flutterwave', existingOwner: 'payments-paystack' };

    const error = errorFrom(() => overwrite.apply('old', 'new', ctx));

    expect(error.code).toBe('MERGE_CONFLICT');
    expect(error.message).toContain('"payments-flutterwave"');
    expect(error.message).toContain('"payments-paystack"');
    expect(error.message).toContain('"lib/pay.ts"');
    expect(error.details).toEqual({
      path: 'lib/pay.ts',
      owner: 'payments-flutterwave',
      existingOwner: 'payments-paystack',
    });
  });

  test('throws when the file exists and nobody is known to own it', () => {
    const error = errorFrom(() => overwrite.apply('old', 'new', { path: 'a.txt', owner: 'a-mod' }));

    expect(error.code).toBe('MERGE_CONFLICT');
    expect(error.message).toContain('"a-mod"');
    expect(error.message).toContain('not known');
    expect(error.details).toMatchObject({ existingOwner: null });
  });
});
