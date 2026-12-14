import { ScaffoldrError } from '@scaffoldr/errors';
import { describe, expect, test } from 'vitest';
import { parsePrismaSchema, prismaMerge } from './prisma-merge.js';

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

const generator = `generator client {
  provider = "prisma-client-js"
}`;

const datasource = `datasource db {
  provider = "postgresql"
  url      = env("DATABASE_URL")
}`;

const role = `enum Role {
  USER
  ADMIN
}`;

const user = `model User {
  id    String @id @default(cuid())
  email String @unique
  role  Role   @default(USER)
  posts Post[]
}`;

const post = `model Post {
  id       String @id @default(cuid())
  title    String
  author   User   @relation(fields: [authorId], references: [id])
  authorId String
}`;

const fixture = `${datasource}\n\n${generator}\n\n${role}\n\n${user}\n\n${post}\n`;

describe('parsePrismaSchema: a whole schema', () => {
  test('splits the fixture into its five blocks, in the order written', () => {
    const blocks = parsePrismaSchema(fixture);

    expect(blocks.map((b) => [b.kind, b.name])).toEqual([
      ['datasource', 'db'],
      ['generator', 'client'],
      ['enum', 'Role'],
      ['model', 'User'],
      ['model', 'Post'],
    ]);
  });

  test('keeps the text of each block exactly, from its keyword to its closing brace', () => {
    const blocks = parsePrismaSchema(fixture);

    expect(blocks.map((b) => b.text)).toEqual([
      datasource,
      generator,
      role,
      user,
      post,
    ]);
  });

  test('returns no comments for blocks that have none', () => {
    expect(parsePrismaSchema(fixture).map((b) => b.comments)).toEqual([
      '',
      '',
      '',
      '',
      '',
    ]);
  });

  test('returns an empty list for an empty source, blank lines, or only comments', () => {
    expect(parsePrismaSchema('')).toEqual([]);
    expect(parsePrismaSchema('\n\n  \n')).toEqual([]);
    expect(parsePrismaSchema('// nothing here\n/// still nothing\n')).toEqual(
      [],
    );
  });

  test('works without a final line break and with Windows line endings', () => {
    expect(parsePrismaSchema(user).map((b) => b.name)).toEqual(['User']);

    const crlf = fixture.replace(/\n/g, '\r\n');
    const blocks = parsePrismaSchema(crlf);

    expect(blocks.map((b) => b.name)).toEqual([
      'db',
      'client',
      'Role',
      'User',
      'Post',
    ]);
    expect(blocks[3]?.text).toBe(user.replace(/\n/g, '\r\n'));
  });

  test('accepts indented blocks, a brace on the next line, and no space before the brace', () => {
    const blocks = parsePrismaSchema(
      '  model A{\n  id Int\n}\nmodel B\n{\n}\n',
    );

    expect(blocks.map((b) => [b.name, b.text])).toEqual([
      ['A', 'model A{\n  id Int\n}'],
      ['B', 'model B\n{\n}'],
    ]);
  });

  test('allows a comment after the closing brace and a second block on the same line', () => {
    const blocks = parsePrismaSchema(
      'model A {\n} // end of A\nmodel B {\n} enum C {\n}\n',
    );

    expect(blocks.map((b) => b.name)).toEqual(['A', 'B', 'C']);
  });

  test('keeps a block that is written twice, for the caller to deal with', () => {
    expect(
      parsePrismaSchema('model A {\n}\nmodel A {\n  x Int\n}\n'),
    ).toHaveLength(2);
  });
});

describe('parsePrismaSchema: braces and comments', () => {
  test('a brace inside a string does not end or open a block', () => {
    const text =
      'model A {\n  data Json @default("{}")\n  open String @default("{")\n  close String @default("}")\n}';

    expect(
      parsePrismaSchema(`${text}\nmodel B {\n}\n`).map((b) => b.text),
    ).toEqual([text, 'model B {\n}']);
  });

  test('an escaped quote does not end a string', () => {
    const text = 'model A {\n  s String @default("a\\"}")\n}';

    expect(parsePrismaSchema(text)[0]?.text).toBe(text);
  });

  test('a brace inside a // comment does not count', () => {
    const text =
      'model A {\n  id Int // closes with }\n  // or { opens\n  /// doc }\n}';

    expect(parsePrismaSchema(text)[0]?.text).toBe(text);
  });

  test('a keyword inside a block does not start a new block', () => {
    const text = 'model A {\n  model Int\n  enum  String\n}';

    expect(parsePrismaSchema(text).map((b) => b.name)).toEqual(['A']);
  });

  test('a name that starts with a keyword is still a name', () => {
    expect(
      parsePrismaSchema('model modelA {\n}\nenum typeOf {\n}\n').map(
        (b) => b.name,
      ),
    ).toEqual(['modelA', 'typeOf']);
  });
});

describe('parsePrismaSchema: comments above a block', () => {
  test('returns the comment lines directly above a block', () => {
    const blocks = parsePrismaSchema(
      '/// A user of the app\n/// Created at sign-up\nmodel User {\n}\n',
    );

    expect(blocks[0]?.comments).toBe(
      '/// A user of the app\n/// Created at sign-up',
    );
    expect(blocks[0]?.text).toBe('model User {\n}');
  });

  test('a blank line ends the run, so a comment before it belongs to no block', () => {
    const blocks = parsePrismaSchema(
      '// file header\n\n// about A\nmodel A {\n}\n',
    );

    expect(blocks[0]?.comments).toBe('// about A');
  });

  test('comments do not carry over to the next block', () => {
    const blocks = parsePrismaSchema(
      '// about A\nmodel A {\n}\nmodel B {\n}\n',
    );

    expect(blocks.map((b) => b.comments)).toEqual(['// about A', '']);
  });

  test('keeps indentation out of the comment lines and ignores Windows line breaks', () => {
    const blocks = parsePrismaSchema('  // indented\r\nmodel A {\r\n}\r\n');

    expect(blocks[0]?.comments).toBe('// indented');
  });
});

describe('parsePrismaSchema: errors', () => {
  test('throws MERGE_CONFLICT for a view or type block, naming it and its line', () => {
    const view = errorFrom(() =>
      parsePrismaSchema('model A {\n}\nview V {\n}\n', 'prisma/schema.prisma'),
    );
    const type = errorFrom(() => parsePrismaSchema('type T {\n}\n'));

    expect(view.code).toBe('MERGE_CONFLICT');
    expect(view.message).toContain('"view V"');
    expect(view.message).toContain('line 3');
    expect(view.message).toContain('prisma/schema.prisma');
    expect(view.details).toEqual({ path: 'prisma/schema.prisma', line: 3 });
    expect(type.message).toContain('"type T"');
  });

  test('names the line and the text of a stray line', () => {
    const error = errorFrom(() =>
      parsePrismaSchema('model A {\n}\n\nid Int\nmodel B {\n}\n'),
    );

    expect(error.code).toBe('MERGE_CONFLICT');
    expect(error.message).toContain('line 4');
    expect(error.message).toContain('"id Int"');
    expect(error.details).toEqual({ line: 4 });
  });

  test('throws MERGE_CONFLICT for a block that is never closed', () => {
    const error = errorFrom(() =>
      parsePrismaSchema('model A {\n}\nmodel B {\n  id Int\n'),
    );

    expect(error.code).toBe('MERGE_CONFLICT');
    expect(error.message).toContain('"model B"');
    expect(error.message).toContain('line 3');
    expect(error.message).toContain('never closed');
  });

  test('a brace that is only inside a comment does not close the block', () => {
    expect(errorFrom(() => parsePrismaSchema('model A {\n  // }\n')).code).toBe(
      'MERGE_CONFLICT',
    );
  });

  test('throws MERGE_CONFLICT for a keyword with no name or no brace, and for unknown keywords', () => {
    for (const source of [
      'model {\n}\n',
      'model A\n',
      'models A {\n}\n',
      'datasources db {\n}\n',
    ]) {
      expect(errorFrom(() => parsePrismaSchema(source)).code).toBe(
        'MERGE_CONFLICT',
      );
    }
  });

  test('does not read /* */ comments, which Prisma does not have', () => {
    expect(
      errorFrom(() => parsePrismaSchema('/* x */\nmodel A {\n}\n')).code,
    ).toBe('MERGE_CONFLICT');
  });
});

const join = (...blocks: string[]) => `${blocks.join('\n\n')}\n`;
const ctx = {
  path: 'prisma/schema.prisma',
  owner: 'auth-better-auth',
  existingOwner: 'db-prisma',
};
const merge = (existing: string | undefined, incoming: string) =>
  prismaMerge.apply(existing, incoming, ctx);

describe('prismaMerge: merging', () => {
  test('is called prisma-merge', () => {
    expect(prismaMerge.name).toBe('prisma-merge');
  });

  test('merges two schemas with different blocks', () => {
    const existing = join(datasource, generator, user);
    const incoming = join(role, post);

    expect(merge(existing, incoming)).toBe(
      join(generator, datasource, role, post, user),
    );
  });

  test('with no existing file, writes the incoming blocks in the standard order', () => {
    expect(
      merge(undefined, join(post, user, role, datasource, generator)),
    ).toBe(join(generator, datasource, role, post, user));
  });

  test('puts generators first, then datasources, enums and models', () => {
    const result = parsePrismaSchema(
      merge(join(user, role), join(datasource, generator, post)),
    );

    expect(result.map((b) => b.kind)).toEqual([
      'generator',
      'datasource',
      'enum',
      'model',
      'model',
    ]);
  });

  test('sorts the blocks of a group by name, capital letters first', () => {
    const a = 'model Apple {\n}';
    const b = 'model Banana {\n}';
    const c = 'model cherry {\n}';

    expect(merge(join(c, a), join(b))).toBe(join(a, b, c));
  });

  test('keeps generators with different names, sorted', () => {
    const other = 'generator zod {\n  provider = "zod"\n}';

    expect(merge(join(other), join(generator))).toBe(join(generator, other));
  });

  test('an empty existing file or an empty incoming schema is fine, and both empty gives nothing', () => {
    expect(merge('', join(user))).toBe(join(user));
    expect(merge(join(user), '')).toBe(join(user));
    expect(merge(undefined, '// nothing\n')).toBe('');
    expect(merge('', '')).toBe('');
  });

  test('keeps the text of every block as written', () => {
    const odd =
      'model Odd {\n    id   Int   @id\n\n    // keep me\n    name String\n}';

    expect(merge(join(odd), join(user))).toBe(join(odd, user));
  });

  test('uses Windows line endings between blocks when the existing file does', () => {
    const result = merge('model A {\r\n}\r\n', 'model B {\r\n}\r\n');

    expect(result).toBe('model A {\r\n}\r\n\r\nmodel B {\r\n}\r\n');
  });
});

describe('prismaMerge: identical blocks', () => {
  test('identical generator and datasource blocks collapse into one', () => {
    const result = merge(
      join(generator, datasource, user),
      join(generator, datasource, post),
    );

    expect(result).toBe(join(generator, datasource, post, user));
    expect(result.match(/generator client/g)).toHaveLength(1);
    expect(result.match(/datasource db/g)).toHaveLength(1);
  });

  test('identical models and enums collapse into one', () => {
    expect(merge(join(role, user), join(role, user))).toBe(join(role, user));
  });

  test('blocks that differ only in spacing are identical, and the existing text is kept', () => {
    const spaced =
      'datasource db {\n  provider   =   "postgresql"\n  url = env("DATABASE_URL")\n}';

    expect(merge(join(spaced), join(datasource))).toBe(join(spaced));
    expect(merge(join(datasource), join(spaced))).toBe(join(datasource));
  });

  test('the same block twice in one file collapses', () => {
    expect(merge(join(user, user), join(role))).toBe(join(role, user));
  });

  test('applying the same schema again gives the same output', () => {
    const once = merge(join(datasource, user), join(generator, role, post));

    expect(merge(once, join(generator, role, post))).toBe(once);
    expect(merge(once, join(role))).toBe(once);
  });
});

describe('prismaMerge: comments', () => {
  test('keeps the comment lines above each block', () => {
    const a = '/// A user\nmodel User {\n}';
    const b = '// Roles\n// of a user\nenum Role {\n}';

    expect(merge(join(a), join(b))).toBe(join(b, a));
  });

  test('when a block is in both, the existing comments win, and incoming ones fill a gap', () => {
    expect(
      merge(join('// old\nmodel A {\n}'), join('// new\nmodel A {\n}')),
    ).toBe(join('// old\nmodel A {\n}'));
    expect(merge(join('model A {\n}'), join('// new\nmodel A {\n}'))).toBe(
      join('// new\nmodel A {\n}'),
    );
  });

  test('drops comments that are not directly above a block', () => {
    expect(merge('// header\n\nmodel A {\n}\n', '')).toBe('model A {\n}\n');
  });
});

describe('prismaMerge: conflicts', () => {
  test('throws MERGE_CONFLICT for a model with the same name and a different body', () => {
    const other = 'model User {\n  id Int @id\n}';
    const error = errorFrom(() => merge(join(user), join(other)));

    expect(error.code).toBe('MERGE_CONFLICT');
    expect(error.message).toContain('model "User"');
    expect(error.message).toContain('"db-prisma"');
    expect(error.message).toContain('"auth-better-auth"');
    expect(error.message).toContain('prisma/schema.prisma');
    expect(error.details).toEqual({
      path: 'prisma/schema.prisma',
      kind: 'model',
      name: 'User',
      owners: ['db-prisma', 'auth-better-auth'],
    });
  });

  test('throws MERGE_CONFLICT for an enum with the same name and a different body', () => {
    const error = errorFrom(() =>
      merge(join(role), join('enum Role {\n  USER\n}')),
    );

    expect(error.code).toBe('MERGE_CONFLICT');
    expect(error.message).toContain('enum "Role"');
  });

  test('throws MERGE_CONFLICT for a generator or datasource with the same name and a different body', () => {
    const other = 'generator client {\n  provider = "other"\n}';

    expect(
      errorFrom(() => merge(join(generator), join(other))).message,
    ).toContain('generator "client"');
    expect(
      errorFrom(() =>
        merge(
          join(datasource),
          join('datasource db {\n  provider = "mysql"\n}'),
        ),
      ).message,
    ).toContain('datasource "db"');
  });

  test('a model and an enum with the same name conflict', () => {
    const error = errorFrom(() => merge(join('model Role {\n}'), join(role)));

    expect(error.code).toBe('MERGE_CONFLICT');
  });

  test('a generator and a model with the same name do not conflict', () => {
    expect(merge(join('generator User {\n}'), join('model User {\n}'))).toBe(
      join('generator User {\n}', 'model User {\n}'),
    );
  });

  test('names "the existing file" when there is no known owner', () => {
    const error = errorFrom(() =>
      prismaMerge.apply(join(user), join('model User {\n}'), {
        path: 'prisma/schema.prisma',
        owner: 'x',
      }),
    );

    expect(error.message).toContain('"the existing file"');
  });

  test('a schema that cannot be read says which side it came from', () => {
    const incoming = errorFrom(() =>
      merge(join(user), 'model A {\n}\nstray\n'),
    );
    const existing = errorFrom(() => merge('view V {\n}\n', join(user)));

    expect(incoming.code).toBe('MERGE_CONFLICT');
    expect(incoming.message).toContain('line 3');
    expect(incoming.message).toContain('the incoming schema');
    expect(existing.message).toContain('the existing file');
    expect(existing.details).toMatchObject({
      path: 'prisma/schema.prisma',
      side: 'existing file',
    });
  });
});
