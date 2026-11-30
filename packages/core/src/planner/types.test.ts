import { describe, expect, test } from 'vitest';
import type { JsonValue, Plan } from './types.js';

const samplePlan: Plan = {
  blueprint: 'ticketing',
  layer: 'next-app',
  modules: [
    { id: 'db-prisma', version: '0.1.0', reason: 'slot', slot: 'db' },
    { id: 'payments-paystack', version: '0.2.0', reason: 'slot', slot: 'payments' },
    { id: 'ui-shadcn', version: '0.1.0', reason: 'default', slot: null },
    { id: 'seo-basics', version: '1.0.0', reason: 'extra', slot: null },
  ],
  answers: {
    eventName: 'Lagos Detty Night',
    currency: 'NGN',
    sendEmails: true,
    capacity: 5000,
    categories: ['regular', 'vip'],
    venue: { city: 'Lagos', coordinates: null },
  },
  monorepo: false,
};

describe('Plan', () => {
  test('a sample plan survives JSON.stringify and JSON.parse unchanged', () => {
    expect(JSON.parse(JSON.stringify(samplePlan))).toEqual(samplePlan);
  });

  test('a plan with no modules and no answers round-trips too', () => {
    const plan: Plan = {
      blueprint: 'docs',
      layer: 'astro-starlight',
      modules: [],
      answers: {},
      monorepo: true,
    };

    expect(JSON.parse(JSON.stringify(plan))).toEqual(plan);
  });

  test('a round-tripped plan serialises to the same text again', () => {
    const once = JSON.stringify(samplePlan);

    expect(JSON.stringify(JSON.parse(once))).toBe(once);
  });

  test('every planned module keeps all four fields, with null for no slot', () => {
    const parsed = JSON.parse(JSON.stringify(samplePlan)) as Plan;

    for (const module of parsed.modules) {
      expect(Object.keys(module).sort()).toEqual(['id', 'reason', 'slot', 'version']);
    }
    expect(parsed.modules[2]?.slot).toBeNull();
  });
});

describe('Plan types only allow JSON values', () => {
  test('rejects answers that JSON would change or drop', () => {
    const base: Plan = { blueprint: 'a-b', layer: 'c-d', modules: [], answers: {}, monorepo: false };

    // @ts-expect-error a function is not a JSON value
    const withFunction: Plan = { ...base, answers: { callback: () => 1 } };
    // @ts-expect-error undefined disappears when serialised
    const withUndefined: Plan = { ...base, answers: { missing: undefined } };
    // @ts-expect-error a Date becomes a string when serialised
    const withDate: Plan = { ...base, answers: { when: new Date() } };

    expect([withFunction, withUndefined, withDate]).toHaveLength(3);
  });

  test('requires slot to be a string or null, never undefined', () => {
    // @ts-expect-error slot must be given, as a string or null
    const missingSlot: Plan['modules'][number] = { id: 'a-b', version: '1.0.0', reason: 'extra' };

    expect(missingSlot.id).toBe('a-b');
  });

  test('JsonValue accepts nested arrays and objects', () => {
    const value: JsonValue = { list: [1, 'two', [true, null]], nested: { deep: { deeper: 'yes' } } };

    expect(JSON.parse(JSON.stringify(value))).toEqual(value);
  });
});