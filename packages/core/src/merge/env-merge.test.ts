import { ScaffoldrError } from '@scaffoldr/errors';
import { describe, expect, test } from 'vitest';
import { envMerge } from './env-merge.js';

const ctx = {
  path: '.env.example',
  owner: 'payments-paystack',
  existingOwner: 'layer',
};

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

describe('env-merge', () => {
  test('is called env-merge', () => {
    expect(envMerge.name).toBe('env-merge');
  });

  test('with no existing file, writes the owner header and the incoming keys', () => {
    const result = envMerge.apply(
      undefined,
      'PAYSTACK_SECRET_KEY=sk_test_xxx\n',
      ctx,
    );

    expect(result).toBe(
      '# payments-paystack\nPAYSTACK_SECRET_KEY=sk_test_xxx\n',
    );
  });

  test('appends new keys under a header after the existing text', () => {
    const existing = 'DATABASE_URL=postgres://localhost/app\n';

    const result = envMerge.apply(
      existing,
      'PAYSTACK_SECRET_KEY=sk_test_xxx\n',
      ctx,
    );

    expect(result).toBe(
      'DATABASE_URL=postgres://localhost/app\n\n# payments-paystack\nPAYSTACK_SECRET_KEY=sk_test_xxx\n',
    );
  });

  test('an existing key wins and is not duplicated', () => {
    const existing = 'PORT=3000\nDATABASE_URL=postgres://localhost/app\n';
    const incoming = 'PORT=8080\nPAYSTACK_SECRET_KEY=sk_test_xxx\n';

    const result = envMerge.apply(existing, incoming, ctx);

    expect(result.match(/^PORT=/gm)).toHaveLength(1);
    expect(result).toContain('PORT=3000');
    expect(result).not.toContain('PORT=8080');
    expect(result).toContain(
      '# payments-paystack\nPAYSTACK_SECRET_KEY=sk_test_xxx\n',
    );
  });

  test('returns the existing text unchanged when every incoming key is already there', () => {
    const existing = '# App\nPORT=3000\n\n\n';

    expect(envMerge.apply(existing, 'PORT=8080\n', ctx)).toBe(existing);
  });

  test('returns an empty string when there is no existing file and nothing incoming', () => {
    expect(envMerge.apply(undefined, '# nothing here\n\n', ctx)).toBe('');
  });

  test('keeps every comment, blank line and odd line of the existing file exactly', () => {
    const existing =
      '# Database\n# Used by the app\nDATABASE_URL=x\n\n# a stray line\nnot an env line\n';

    const result = envMerge.apply(existing, 'NEW_KEY=1\n', ctx);

    expect(result.startsWith(existing.trimEnd())).toBe(true);
    expect(result).toBe(
      `${existing.trimEnd()}\n\n# payments-paystack\nNEW_KEY=1\n`,
    );
  });

  test('carries the comment lines directly above each new key', () => {
    const incoming =
      '# Secret key from the Paystack dashboard\n# Never commit the real value\nPAYSTACK_SECRET_KEY=sk_test_xxx\nPAYSTACK_PUBLIC_KEY=pk_test_xxx\n';

    const result = envMerge.apply('A=1\n', incoming, ctx);

    expect(result).toBe(
      'A=1\n\n# payments-paystack\n# Secret key from the Paystack dashboard\n# Never commit the real value\nPAYSTACK_SECRET_KEY=sk_test_xxx\nPAYSTACK_PUBLIC_KEY=pk_test_xxx\n',
    );
  });

  test('drops the comments of a key that is skipped, and comments that sit above no key', () => {
    const incoming = '# banner\n\n# about A\nA=2\n# about B\nB=2\n';

    const result = envMerge.apply('A=1\n', incoming, ctx);

    expect(result).toBe('A=1\n\n# payments-paystack\n# about B\nB=2\n');
  });

  test('a commented-out key does not count as defined', () => {
    const result = envMerge.apply('# PORT=3000\n', 'PORT=8080\n', ctx);

    expect(result).toBe('# PORT=3000\n\n# payments-paystack\nPORT=8080\n');
  });

  test('adds a key listed twice in the incoming text once, with the first value', () => {
    const result = envMerge.apply(undefined, 'A=1\nA=2\n', ctx);

    expect(result).toBe('# payments-paystack\nA=1\n');
  });

  test('applying the same text twice gives the same output as applying it once', () => {
    const once = envMerge.apply('A=1\n', 'B=2\nC=3\n', ctx);
    const twice = envMerge.apply(once, 'B=2\nC=3\n', ctx);

    expect(twice).toBe(once);
  });

  test('two owners each get their own header, in the order they were applied', () => {
    const first = envMerge.apply(undefined, 'A=1\n', {
      path: '.env.example',
      owner: 'layer',
    });
    const second = envMerge.apply(first, 'B=2\n', ctx);

    expect(second).toBe('# layer\nA=1\n\n# payments-paystack\nB=2\n');
  });

  test('understands export, spaces around the key and empty values', () => {
    const existing = 'export A=1\n  B = 2\nC=\n';

    const result = envMerge.apply(existing, 'A=x\nB=x\nC=x\nD=\n', ctx);

    expect(result).toBe(`${existing.trimEnd()}\n\n# payments-paystack\nD=\n`);
  });

  test('matches keys case-sensitively', () => {
    const result = envMerge.apply('port=1\n', 'PORT=2\n', ctx);

    expect(result).toContain('# payments-paystack\nPORT=2\n');
  });

  test('keeps a quoted value that spans several lines together', () => {
    const incoming =
      'PRIVATE_KEY="-----BEGIN-----\nabc\n-----END-----"\nOTHER=1\n';

    const result = envMerge.apply('A=1\n', incoming, ctx);

    expect(result).toBe(
      'A=1\n\n# payments-paystack\nPRIVATE_KEY="-----BEGIN-----\nabc\n-----END-----"\nOTHER=1\n',
    );
  });

  test('does not treat a line inside a multi-line value as a key', () => {
    const existing = 'CERT="line one\nFAKE=1\nline three"\n';

    const result = envMerge.apply(existing, 'FAKE=2\n', ctx);

    expect(result).toBe(
      `${existing.trimEnd()}\n\n# payments-paystack\nFAKE=2\n`,
    );
  });

  test('an unclosed quote counts as a one-line value', () => {
    const result = envMerge.apply('A="oops\nB=2\n', 'B=3\nC=3\n', ctx);

    expect(result).toBe('A="oops\nB=2\n\n# payments-paystack\nC=3\n');
  });

  test('a closed quote with a # after it is still one line', () => {
    const result = envMerge.apply('A="x" # note\n', 'A=1\nB=1\n', ctx);

    expect(result).toBe('A="x" # note\n\n# payments-paystack\nB=1\n');
  });

  test('keeps Windows line endings when the existing file uses them', () => {
    const result = envMerge.apply('A=1\r\nB=2\r\n', 'C=3\n', ctx);

    expect(result).toBe('A=1\r\nB=2\r\n\r\n# payments-paystack\r\nC=3\r\n');
  });

  test('reads incoming text with Windows line endings', () => {
    const result = envMerge.apply('A=1\n', 'B=2\r\n# about C\r\nC=3\r\n', ctx);

    expect(result).toBe('A=1\n\n# payments-paystack\nB=2\n# about C\nC=3\n');
  });

  test('an empty or blank existing file gets no leading blank line', () => {
    expect(envMerge.apply('', 'A=1\n', ctx)).toBe('# payments-paystack\nA=1\n');
    expect(envMerge.apply('\n\n', 'A=1\n', ctx)).toBe(
      '# payments-paystack\nA=1\n',
    );
  });

  test('throws MERGE_CONFLICT for an incoming line that is not KEY=value', () => {
    const error = errorFrom(() =>
      envMerge.apply('A=1\n', 'B=2\nthis is wrong\n', ctx),
    );

    expect(error.code).toBe('MERGE_CONFLICT');
    expect(error.message).toContain('line 2');
    expect(error.message).toContain('"payments-paystack"');
    expect(error.message).toContain('".env.example"');
    expect(error.details).toEqual({
      path: '.env.example',
      source: '"payments-paystack"',
      line: 2,
    });
  });

  test('does not let a key named __proto__ or constructor cause trouble', () => {
    const result = envMerge.apply(
      'constructor=1\n',
      '__proto__=2\nconstructor=3\ntoString=4\n',
      ctx,
    );

    expect(result).toBe(
      'constructor=1\n\n# payments-paystack\n__proto__=2\ntoString=4\n',
    );
  });
});
