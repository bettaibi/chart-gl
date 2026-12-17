import { describe, expect, it } from 'vitest';

import { createRecordsStore, type ValuesRecord } from './records-store.js';

const INVALID_DATA = expect.objectContaining({ name: 'ChartGLError', code: 'INVALID_DATA' });

describe('createRecordsStore', () => {
  it('exposes five { label, value } items in order', () => {
    const items = ['A', 'B', 'C', 'D', 'E'].map((label, index) => ({ label, value: (index + 1) * 10 }));

    const store = createRecordsStore(items);

    expect(store.kind).toBe('records');
    expect(store.length).toBe(5);
    expect(store.items).toEqual(items);
  });

  it('holds { label, values } items', () => {
    const store = createRecordsStore([
      { label: 'run A', values: [0.9, 0.8, 0.7] },
      { label: 'run B', values: [0.5, 0.6, 0.4] },
    ]);

    expect(store.items[1]).toEqual({ label: 'run B', values: [0.5, 0.6, 0.4] });
  });

  it('keeps frozen copies holding only the label and value(s)', () => {
    const items = [{ label: 'A', value: 1, note: 'dropped' }];
    const nested = [{ label: 'B', values: [1, 2] }];

    const store = createRecordsStore(items);
    const valuesStore = createRecordsStore(nested);
    items[0].value = 99;
    nested[0].values.push(3);

    expect(store.items).toEqual([{ label: 'A', value: 1 }]);
    expect(valuesStore.items).toEqual([{ label: 'B', values: [1, 2] }]);
    expect(Object.isFrozen(store.items)).toBe(true);
    expect(Object.isFrozen(store.items[0])).toBe(true);
    expect(Object.isFrozen(valuesStore.items[0].values)).toBe(true);
  });

  it('keeps a { label, value } item\'s own colour, and adds none to items without one', () => {
    const items = [
      { label: 'A', value: 1, color: '#e4572e' },
      { label: 'B', value: 2 },
    ];

    const store = createRecordsStore(items);
    items[0].color = 'red';

    expect(store.items).toEqual([{ label: 'A', value: 1, color: '#e4572e' }, { label: 'B', value: 2 }]);
    expect('color' in store.items[1]).toBe(false);
  });

  it('drops a colour from { label, values } items', () => {
    const store = createRecordsStore([{ label: 'A', values: [1], color: 'red' }] as never);

    expect(store.items).toEqual([{ label: 'A', values: [1] }]);
  });

  it('accepts no items', () => {
    expect(createRecordsStore([]).length).toBe(0);
  });
});

describe('createRecordsStore validation', () => {
  it('rejects input that is not an array of objects', () => {
    expect(() => createRecordsStore({} as never)).toThrow(INVALID_DATA);
    expect(() => createRecordsStore([null] as never)).toThrow(INVALID_DATA);
  });

  it('rejects an item without a string label', () => {
    expect(() => createRecordsStore([{ label: 1, value: 1 }] as never)).toThrow(INVALID_DATA);
    expect(() => createRecordsStore([{ value: 1 }] as never)).toThrow(INVALID_DATA);
  });

  it('rejects an item without a number value or an array of numbers', () => {
    expect(() => createRecordsStore([{ label: 'A', value: '1' }] as never)).toThrow(INVALID_DATA);
    expect(() => createRecordsStore([{ label: 'A' }] as never)).toThrow(INVALID_DATA);
    expect(() => createRecordsStore([{ label: 'A', values: 3 }] as never)).toThrow(INVALID_DATA);
    expect(() => createRecordsStore([{ label: 'A', values: [1, '2'] }] as never)).toThrow(/values\[1\]/);
  });

  it('rejects a colour that is not a string', () => {
    expect(() => createRecordsStore([{ label: 'A', value: 1, color: 0xff0000 }] as never)).toThrow(INVALID_DATA);
    expect(() => createRecordsStore([{ label: 'A', value: 1, color: null }] as never)).toThrow(/index 0.*"color"/);
  });

  it('rejects items that mix value and values', () => {
    const mixed = [
      { label: 'A', value: 1 },
      { label: 'B', values: [1] },
    ];

    expect(() => createRecordsStore(mixed as never)).toThrow(INVALID_DATA);
  });

  it('names the item index but not its label in messages', () => {
    expect(() => createRecordsStore([{ label: 'patient-42', value: 'x' }] as never)).toThrow(
      expect.objectContaining({ message: expect.not.stringContaining('patient-42') as string }),
    );
  });
});

describe('RecordsStore.replace', () => {
  it('replaces the items wholesale, increases the revision and reports a full replacement', () => {
    const store = createRecordsStore([{ label: 'A', value: 1 }]);
    store.acknowledgeSync();
    const { revision } = store;

    store.replace([
      { label: 'A', value: 10 },
      { label: 'B', value: 90 },
    ]);

    expect(store.revision).toBeGreaterThan(revision);
    expect(store.items).toEqual([
      { label: 'A', value: 10 },
      { label: 'B', value: 90 },
    ]);
    expect(store.pendingChanges).toEqual({ replaced: true });

    store.acknowledgeSync();
    expect(store.pendingChanges).toEqual({ replaced: false });
  });

  it('leaves the store unchanged when the replacement is invalid', () => {
    const store = createRecordsStore([{ label: 'A', values: [1] }] as ValuesRecord[]);
    const { revision, items } = store;

    expect(() => store.replace([{ label: 'A' }] as never)).toThrow(INVALID_DATA);
    expect(store.revision).toBe(revision);
    expect(store.items).toBe(items);
  });
});
