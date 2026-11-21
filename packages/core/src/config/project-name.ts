/// <reference types="node" />

import { builtinModules } from 'node:module';

export type ProjectNameCheck = { ok: true } | { ok: false; reason: string };

const maxLength = 214;
const reservedNames = new Set(['node_modules', 'favicon.ico']);

function fail(reason: string): ProjectNameCheck {
  return { ok: false, reason };
}

/** Why one part of a name (the scope, or the package name) is not allowed, if it is not. */
function partProblem(part: string): string | undefined {
  if (part.startsWith('.') || part.startsWith('_')) {
    return 'The name cannot start with a dot or an underscore.';
  }
  if (/[~'!()*]/.test(part)) {
    return 'The name cannot contain any of these characters: ~ \' ! ( ) *';
  }
  if (encodeURIComponent(part) !== part) {
    return 'The name can only use lowercase letters, digits, hyphens, dots and underscores.';
  }
  return undefined;
}

/**
 * Checks a project name against npm's rules for new package names, so the generated
 * `package.json` is always valid. Scoped names such as `@acme/site` are allowed.
 */
export function validateProjectName(name: string): ProjectNameCheck {
  if (name.length === 0) {
    return fail('The project name cannot be empty.');
  }
  if (name.length > maxLength) {
    return fail(`The project name cannot be longer than ${maxLength} characters.`);
  }
  if (name !== name.trim()) {
    return fail('The project name cannot start or end with a space.');
  }
  if (name !== name.toLowerCase()) {
    return fail('The project name must be lowercase.');
  }

  let parts: string[];
  if (name.startsWith('@')) {
    const match = /^@([^/]+)\/([^/]+)$/.exec(name);
    if (match === null) {
      return fail('A scoped project name looks like @scope/name.');
    }
    parts = [match[1] ?? '', match[2] ?? ''];
  } else if (name.includes('/')) {
    return fail('The project name cannot contain a slash unless it is scoped, like @scope/name.');
  } else {
    parts = [name];
  }

  for (const part of parts) {
    const problem = partProblem(part);
    if (problem !== undefined) {
      return fail(problem);
    }
  }

  if (reservedNames.has(name)) {
    return fail(`"${name}" is a reserved name.`);
  }
  if (!name.startsWith('@') && builtinModules.includes(name)) {
    return fail(`"${name}" is the name of a Node.js built-in module.`);
  }
  return { ok: true };
}