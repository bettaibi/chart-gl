import { describe, expect, it, vi } from 'vitest';

import { EventEmitter } from './event-emitter.js';

interface TestEvents {
  ping: number;
  pong: string;
}

describe('EventEmitter', () => {
  it('delivers typed payloads to the listeners of one event type, in the order they were added', () => {
    const emitter = new EventEmitter<TestEvents>();
    const calls: string[] = [];
    emitter.on('ping', (value) => calls.push(`first ${value}`));
    emitter.on('ping', (value) => calls.push(`second ${value}`));
    emitter.on('pong', (value) => calls.push(`pong ${value}`));

    emitter.emit('ping', 1);

    expect(calls).toEqual(['first 1', 'second 1']);
  });

  it('stops delivering to a listener after off()', () => {
    const emitter = new EventEmitter<TestEvents>();
    const listener = vi.fn();
    emitter.on('ping', listener);

    emitter.off('ping', listener);
    emitter.emit('ping', 1);

    expect(listener).not.toHaveBeenCalled();
  });

  it('keeps one registration for a listener added twice', () => {
    const emitter = new EventEmitter<TestEvents>();
    const listener = vi.fn();
    emitter.on('ping', listener);
    emitter.on('ping', listener);

    emitter.emit('ping', 1);

    expect(listener).toHaveBeenCalledOnce();
  });

  it('removes a listener when its signal aborts, and ignores one whose signal already aborted', () => {
    const emitter = new EventEmitter<TestEvents>();
    const controller = new AbortController();
    const listener = vi.fn();
    const late = vi.fn();
    emitter.on('ping', listener, { signal: controller.signal });

    controller.abort();
    emitter.on('ping', late, { signal: controller.signal });
    emitter.emit('ping', 1);

    expect(listener).not.toHaveBeenCalled();
    expect(late).not.toHaveBeenCalled();
  });

  it('skips a listener removed during a dispatch, and calls one added during it from the next event on', () => {
    const emitter = new EventEmitter<TestEvents>();
    const removed = vi.fn();
    const added = vi.fn();
    emitter.on('ping', () => {
      emitter.off('ping', removed);
      emitter.on('ping', added);
    });
    emitter.on('ping', removed);

    emitter.emit('ping', 1);
    expect(removed).not.toHaveBeenCalled();
    expect(added).not.toHaveBeenCalled();

    emitter.emit('ping', 2);
    expect(added).toHaveBeenCalledExactlyOnceWith(2);
  });

  it('passes what a listener throws to the error handler, and calls the other listeners', () => {
    const onError = vi.fn();
    const emitter = new EventEmitter<TestEvents>(onError);
    const failure = new Error('listener failed');
    const after = vi.fn();
    emitter.on('ping', () => {
      throw failure;
    });
    emitter.on('ping', after);

    expect(() => emitter.emit('ping', 1)).not.toThrow();

    expect(onError).toHaveBeenCalledExactlyOnceWith(failure);
    expect(after).toHaveBeenCalledOnce();
  });

  it('rethrows a listener error asynchronously by default', () => {
    const queued: (() => void)[] = [];
    const queueMicrotask = vi.spyOn(globalThis, 'queueMicrotask').mockImplementation((callback) => queued.push(callback));
    const emitter = new EventEmitter<TestEvents>();
    emitter.on('ping', () => {
      throw new Error('listener failed');
    });

    emitter.emit('ping', 1);
    queueMicrotask.mockRestore();

    expect(queued).toHaveLength(1);
    expect(queued[0]).toThrow('listener failed');
  });

  it('drops every listener on clear(), including during a dispatch', () => {
    const emitter = new EventEmitter<TestEvents>();
    const later = vi.fn();
    emitter.on('ping', () => emitter.clear());
    emitter.on('ping', later);
    emitter.on('pong', later);

    emitter.emit('ping', 1);
    emitter.emit('pong', 'x');

    expect(later).not.toHaveBeenCalled();
  });
});
