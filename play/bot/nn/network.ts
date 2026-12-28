import type { Position } from './encode.ts';
import type { FrozenText } from './text.ts';

export type Prediction = { prior: number[]; value: number };
export interface Network {
  readonly text?: FrozenText;
  eval(batch: readonly Position[]): Prediction[];
  close?(): void;
}

export function softmax(logits: Float32Array) {
  const peak = Math.max(...logits);
  const exp = Array.from(logits, x => Math.exp(x - peak));
  const sum = exp.reduce((a, b) => a + b, 0);
  if (!Number.isFinite(sum) || sum <= 0) throw new Error('Invalid network logits');
  return exp.map(x => x / sum);
}

export function prediction(policy: Float32Array, value: Float32Array): Prediction {
  const outcome = softmax(value);
  return { prior: softmax(policy), value: outcome[0]! - outcome[2]! };
}
