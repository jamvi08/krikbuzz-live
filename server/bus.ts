import { EventEmitter } from 'node:events';
import type { Ball } from '../shared/types.ts';

/**
 * How a committed ball travels to every hub. In one process this is an emitter;
 * with two instances the same interface is backed by Redis pub/sub.
 */
export interface Bus {
  publish(ball: Ball): void;
  subscribe(handler: (ball: Ball) => void): () => void;
}

export function memoryBus(): Bus {
  const emitter = new EventEmitter();
  return {
    publish: (ball) => void emitter.emit('ball', ball),
    subscribe(handler) {
      emitter.on('ball', handler);
      return () => emitter.off('ball', handler);
    },
  };
}
