/*
    QRCraftly
    Copyright (C) 2026 fderuiter

    This program is free software: you can redistribute it and/or modify
    it under the terms of the GNU Affero General Public License as published
    by the Free Software Foundation, either version 3 of the License, or
    (at your option) any later version.

    This program is distributed in the hope that it will be useful,
    but WITHOUT ANY WARRANTY; without even the implied warranty of
    MERCHANTABILITY or FITNESS FOR A PARTICULAR PURPOSE.  See the
    GNU Affero General Public License for more details.

    You should have received a copy of the GNU Affero General Public License
    along with this program.  If not, see <https://www.gnu.org/licenses/>.
*/

import { describe, expect, it, vi } from 'vitest';
import {
  attachWorkerListeners,
  createSupervisedWorker,
  runOneShotWorker,
  type SupervisedWorkerFailure,
  type SupervisedWorkerMessage,
  type WorkerClock,
  type WorkerLike,
} from '../worker';

class FakeClock implements WorkerClock {
  private current = 0;
  private nextId = 1;
  private tasks = new Map<number, { at: number; callback: () => void }>();

  now(): number {
    return this.current;
  }

  setTimeout(callback: () => void, ms: number): number {
    const id = this.nextId++;
    this.tasks.set(id, { at: this.current + Math.max(0, ms), callback });
    return id;
  }

  clearTimeout(handle: number): void {
    this.tasks.delete(handle);
  }

  get pendingCount(): number {
    return this.tasks.size;
  }

  advance(ms: number): void {
    const target = this.current + ms;
    for (;;) {
      let nextId: number | null = null;
      let nextAt = Infinity;
      for (const [id, task] of this.tasks) {
        if (task.at <= target && task.at < nextAt) {
          nextAt = task.at;
          nextId = id;
        }
      }
      if (nextId === null) break;
      const task = this.tasks.get(nextId);
      this.tasks.delete(nextId);
      this.current = Math.max(this.current, nextAt);
      task?.callback();
    }
    this.current = target;
  }
}

/** EventTarget-based fake worker (like a real DOM Worker). */
class EventTargetWorker implements WorkerLike {
  readonly posted: Array<{ message: unknown; transfer?: Transferable[] }> = [];
  terminated = false;
  throwOnPost = false;
  private readonly listeners = new Map<string, Set<(event: Event) => void>>();

  postMessage(message: unknown, transfer?: Transferable[]): void {
    if (this.throwOnPost) throw new Error('DataCloneError');
    this.posted.push({ message, transfer });
  }

  terminate(): void {
    this.terminated = true;
  }

  addEventListener(type: 'message', listener: (event: MessageEvent) => void): void;
  addEventListener(type: 'error', listener: (event: Event) => void): void;
  addEventListener(type: 'messageerror', listener: (event: Event) => void): void;
  addEventListener(type: string, listener: (event: never) => void): void {
    const set = this.listeners.get(type) ?? new Set<(event: Event) => void>();
    set.add(listener as (event: Event) => void);
    this.listeners.set(type, set);
  }

  removeEventListener(type: 'message', listener: (event: MessageEvent) => void): void;
  removeEventListener(type: 'error', listener: (event: Event) => void): void;
  removeEventListener(type: 'messageerror', listener: (event: Event) => void): void;
  removeEventListener(type: string, listener: (event: never) => void): void {
    this.listeners.get(type)?.delete(listener as (event: Event) => void);
  }

  get listenerCount(): number {
    let count = 0;
    for (const set of this.listeners.values()) count += set.size;
    return count;
  }

  emitMessage(data: unknown): void {
    const event = new MessageEvent('message', { data });
    for (const fn of [...(this.listeners.get('message') ?? [])]) fn(event);
  }

  emitError(message = 'boom'): void {
    const event = new Event('error');
    Object.defineProperty(event, 'message', { value: message });
    for (const fn of [...(this.listeners.get('error') ?? [])]) fn(event);
  }

  emitMessageError(): void {
    const event = new MessageEvent('messageerror');
    for (const fn of [...(this.listeners.get('messageerror') ?? [])]) fn(event);
  }
}

/** Property-handler-only fake worker (no addEventListener). */
class PropertyWorker implements WorkerLike {
  readonly posted: unknown[] = [];
  terminated = false;
  onmessage: ((event: MessageEvent) => void) | null = null;
  onerror: ((event: Event) => void) | null = null;
  onmessageerror: ((event: Event) => void) | null = null;

  postMessage(message: unknown): void {
    this.posted.push(message);
  }

  terminate(): void {
    this.terminated = true;
  }

  emitMessage(data: unknown): void {
    this.onmessage?.(new MessageEvent('message', { data }));
  }

  emitError(): void {
    this.onerror?.(new Event('error'));
  }

  emitMessageError(): void {
    this.onmessageerror?.(new MessageEvent('messageerror'));
  }
}

describe('attachWorkerListeners', () => {
  it('attaches message, error, and messageerror to EventTarget workers and detaches idempotently', () => {
    const worker = new EventTargetWorker();
    const onMessage = vi.fn();
    const onError = vi.fn();
    const onMessageError = vi.fn();

    const detach = attachWorkerListeners(worker, { onMessage, onError, onMessageError });
    expect(worker.listenerCount).toBe(3);

    worker.emitMessage({ ok: true });
    worker.emitError('crash');
    worker.emitMessageError();

    expect(onMessage).toHaveBeenCalledTimes(1);
    expect(onMessage.mock.calls[0][0]).toEqual({ ok: true });
    expect(onError).toHaveBeenCalledTimes(1);
    expect(onMessageError).toHaveBeenCalledTimes(1);

    detach();
    detach();
    expect(worker.listenerCount).toBe(0);

    worker.emitMessage({ late: true });
    worker.emitError('late');
    worker.emitMessageError();
    expect(onMessage).toHaveBeenCalledTimes(1);
    expect(onError).toHaveBeenCalledTimes(1);
    expect(onMessageError).toHaveBeenCalledTimes(1);
  });

  it('routes messageerror to onError when onMessageError is omitted', () => {
    const worker = new EventTargetWorker();
    const onError = vi.fn();

    const detach = attachWorkerListeners(worker, { onMessage: vi.fn(), onError });
    worker.emitMessageError();
    expect(onError).toHaveBeenCalledTimes(1);
    detach();
  });

  it('supports property-handler-only workers and clears handlers on detach', () => {
    const worker = new PropertyWorker();
    const onMessage = vi.fn();
    const onError = vi.fn();

    const detach = attachWorkerListeners(worker, { onMessage, onError });
    worker.emitMessage('hello');
    worker.emitError();
    worker.emitMessageError();

    expect(onMessage).toHaveBeenCalledTimes(1);
    expect(onError).toHaveBeenCalledTimes(2);

    detach();
    detach();
    expect(worker.onmessage).toBeNull();
    expect(worker.onerror).toBeNull();
    expect(worker.onmessageerror).toBeNull();
  });
});

describe('createSupervisedWorker', () => {
  it('tracks monotonic sequences and generations, delivering messages and resetting failure counts when healthy', () => {
    const clock = new FakeClock();
    const workers: EventTargetWorker[] = [];
    const messages: SupervisedWorkerMessage[] = [];
    const failures: SupervisedWorkerFailure[] = [];

    const supervisor = createSupervisedWorker({
      spawn: () => {
        const w = new EventTargetWorker();
        workers.push(w);
        return w;
      },
      clock,
      timeoutMs: 1000,
      maxRestarts: 2,
      onMessage: (msg) => messages.push(msg),
      onFailure: (f) => failures.push(f),
    });

    const seq1 = supervisor.post({ id: 1 });
    expect(seq1).toBe(1);
    expect(supervisor.generation).toBe(1);
    expect(supervisor.inFlight).toBe(true);

    // Trigger 1 error -> failure count = 1, worker terminated, not exhausted
    workers[0].emitError();
    expect(failures).toHaveLength(1);
    expect(failures[0]).toMatchObject({ kind: 'error', generation: 1, consecutiveFailures: 1, exhausted: false });
    expect(workers[0].terminated).toBe(true);
    expect(supervisor.exhausted).toBe(false);

    // Next post spawns generation 2
    const seq2 = supervisor.post({ id: 2 });
    expect(seq2).toBe(2);
    expect(supervisor.generation).toBe(2);
    expect(workers).toHaveLength(2);

    // Late message from generation 1 is ignored
    workers[0].emitMessage({ stale: true });
    expect(messages).toHaveLength(0);

    // Healthy reply from generation 2 resets consecutive failures and clears watchdog
    workers[1].emitMessage({ ok: true });
    supervisor.markHealthy(seq2 ?? undefined);
    expect(messages).toHaveLength(1);
    expect(messages[0]).toMatchObject({ data: { ok: true }, generation: 2, sequence: 2 });
    expect(supervisor.consecutiveFailures).toBe(0);
    expect(supervisor.inFlight).toBe(false);
    expect(clock.pendingCount).toBe(0);

    // Advancing past timeout does not trigger watchdog after markHealthy
    clock.advance(5000);
    expect(failures).toHaveLength(1);

    supervisor.dispose();
  });

  it('handles messageerror and watchdog timeouts and reports exhaustion past maxRestarts', () => {
    const clock = new FakeClock();
    const workers: EventTargetWorker[] = [];
    const failures: SupervisedWorkerFailure[] = [];
    const exhaustedEvents: SupervisedWorkerFailure[] = [];

    const supervisor = createSupervisedWorker({
      spawn: () => {
        const w = new EventTargetWorker();
        workers.push(w);
        return w;
      },
      clock,
      timeoutMs: 500,
      maxRestarts: 1,
      onFailure: (f) => failures.push(f),
      onExhausted: (f) => exhaustedEvents.push(f),
    });

    // Failure 1: messageerror (within maxRestarts = 1)
    supervisor.post({ job: 1 });
    workers[0].emitMessageError();
    expect(failures[0]).toMatchObject({ kind: 'messageerror', consecutiveFailures: 1, exhausted: false });
    expect(exhaustedEvents).toHaveLength(0);

    // Failure 2: watchdog timeout (exceeds maxRestarts = 1 -> exhausted)
    supervisor.post({ job: 2 });
    clock.advance(500);
    expect(failures[1]).toMatchObject({ kind: 'timeout', consecutiveFailures: 2, exhausted: true });
    expect(exhaustedEvents).toHaveLength(1);
    expect(supervisor.exhausted).toBe(true);
    expect(workers[1].terminated).toBe(true);

    // Further posts return null without spawning new workers
    expect(supervisor.post({ job: 3 })).toBeNull();
    expect(workers).toHaveLength(2);
  });

  it('supports AbortSignal without counting cancellation as a worker crash', () => {
    const clock = new FakeClock();
    const workers: EventTargetWorker[] = [];
    const failures: SupervisedWorkerFailure[] = [];
    const onAbort = vi.fn();

    const supervisor = createSupervisedWorker({
      spawn: () => {
        const w = new EventTargetWorker();
        workers.push(w);
        return w;
      },
      clock,
      timeoutMs: 1000,
      maxRestarts: 2,
      onFailure: (f) => failures.push(f),
    });

    const controller = new AbortController();
    const seq = supervisor.post({ job: 1 }, undefined, { signal: controller.signal, onAbort });
    expect(seq).toBe(1);
    expect(supervisor.inFlight).toBe(true);

    controller.abort();
    expect(onAbort).toHaveBeenCalledTimes(1);
    expect(supervisor.inFlight).toBe(false);
    expect(supervisor.consecutiveFailures).toBe(0);
    expect(workers[0].terminated).toBe(false);

    // Watchdog was cleared on abort
    clock.advance(2000);
    expect(failures).toHaveLength(0);

    // Pre-aborted signal returns null immediately
    const onAbort2 = vi.fn();
    expect(supervisor.post({ job: 2 }, undefined, { signal: controller.signal, onAbort: onAbort2 })).toBeNull();
    expect(onAbort2).toHaveBeenCalledTimes(1);

    supervisor.dispose();
  });

  it('gracefully retires an in-flight worker until it replies or the grace window expires', () => {
    const clock = new FakeClock();
    const workers: EventTargetWorker[] = [];
    const messages: SupervisedWorkerMessage[] = [];
    const retiredMessages: Array<{ data: unknown; generation: number }> = [];

    const supervisor = createSupervisedWorker({
      spawn: () => {
        const w = new EventTargetWorker();
        workers.push(w);
        return w;
      },
      clock,
      timeoutMs: 1500,
      maxRestarts: 2,
      retireGraceMs: 1500,
      onMessage: (msg) => messages.push(msg),
      onRetiredMessage: (data, gen) => retiredMessages.push({ data, generation: gen }),
    });

    supervisor.post({ frame: 1 });
    supervisor.retire();
    // Not terminated immediately while in-flight
    expect(workers[0].terminated).toBe(false);

    // When the retired worker answers, it routes to onRetiredMessage and terminates
    workers[0].emitMessage({ done: 1 });
    expect(messages).toHaveLength(0);
    expect(retiredMessages).toEqual([{ data: { done: 1 }, generation: 1 }]);
    expect(workers[0].terminated).toBe(true);

    // Second worker: dispose({ graceful: true }) while in-flight waits for grace timer
    supervisor.post({ frame: 2 });
    supervisor.dispose({ graceful: true });
    expect(workers[1].terminated).toBe(false);
    clock.advance(1499);
    expect(workers[1].terminated).toBe(false);
    clock.advance(1);
    expect(workers[1].terminated).toBe(true);
  });

  it('handles postMessage failure and spawn returning null', () => {
    const clock = new FakeClock();
    const failingWorker = new EventTargetWorker();
    failingWorker.throwOnPost = true;
    const failures: SupervisedWorkerFailure[] = [];

    const sup1 = createSupervisedWorker({
      spawn: () => failingWorker,
      clock,
      timeoutMs: 500,
      maxRestarts: 0,
      onFailure: (f) => failures.push(f),
    });

    expect(sup1.post({ bad: true })).toBeNull();
    expect(failures[0]).toMatchObject({ kind: 'post-error', exhausted: true });
    expect(failingWorker.terminated).toBe(true);

    const sup2 = createSupervisedWorker({
      spawn: () => null,
      clock,
      timeoutMs: 500,
      maxRestarts: 2,
    });
    expect(sup2.ensureWorker()).toBeNull();
    expect(sup2.exhausted).toBe(true);
  });
});

describe('runOneShotWorker', () => {
  it('resolves once on valid message, detaches listeners, and terminates worker', async () => {
    const clock = new FakeClock();
    const worker = new EventTargetWorker();

    const promise = runOneShotWorker({
      spawn: () => worker,
      message: { ping: true },
      timeoutMs: 1000,
      clock,
      parseResponse: (data) => ({ accept: true, value: data }),
    });

    worker.emitMessage({ pong: true });
    // Subsequent events after settlement have no effect
    worker.emitError('late');
    clock.advance(2000);

    await expect(promise).resolves.toEqual({ ok: true, value: { pong: true } });
    expect(worker.terminated).toBe(true);
    expect(worker.listenerCount).toBe(0);
    expect(clock.pendingCount).toBe(0);
  });

  it('settles on error, messageerror, postMessage throw, timeout, and AbortSignal', async () => {
    const clock = new FakeClock();

    // error
    const w1 = new EventTargetWorker();
    const p1 = runOneShotWorker({
      spawn: () => w1,
      message: 1,
      timeoutMs: 1000,
      clock,
      parseResponse: () => ({ accept: false }),
    });
    w1.emitError();
    await expect(p1).resolves.toMatchObject({ ok: false, kind: 'error' });
    expect(w1.terminated).toBe(true);

    // messageerror
    const w2 = new EventTargetWorker();
    const p2 = runOneShotWorker({
      spawn: () => w2,
      message: 2,
      timeoutMs: 1000,
      clock,
      parseResponse: () => ({ accept: false }),
    });
    w2.emitMessageError();
    await expect(p2).resolves.toMatchObject({ ok: false, kind: 'messageerror' });
    expect(w2.terminated).toBe(true);

    // post-error
    const w3 = new EventTargetWorker();
    w3.throwOnPost = true;
    const p3 = runOneShotWorker({
      spawn: () => w3,
      message: 3,
      timeoutMs: 1000,
      clock,
      parseResponse: () => ({ accept: false }),
    });
    await expect(p3).resolves.toMatchObject({ ok: false, kind: 'post-error' });
    expect(w3.terminated).toBe(true);

    // timeout
    const w4 = new EventTargetWorker();
    const p4 = runOneShotWorker({
      spawn: () => w4,
      message: 4,
      timeoutMs: 500,
      clock,
      parseResponse: () => ({ accept: false }),
    });
    clock.advance(500);
    await expect(p4).resolves.toMatchObject({ ok: false, kind: 'timeout' });
    expect(w4.terminated).toBe(true);

    // abort
    const w5 = new EventTargetWorker();
    const controller = new AbortController();
    const p5 = runOneShotWorker({
      spawn: () => w5,
      message: 5,
      timeoutMs: 1000,
      clock,
      signal: controller.signal,
      parseResponse: () => ({ accept: false }),
    });
    controller.abort();
    await expect(p5).resolves.toMatchObject({ ok: false, kind: 'aborted' });
    expect(w5.terminated).toBe(true);
  });
});
