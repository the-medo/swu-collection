import { skyBase } from './define.ts';

export const skyCovenEnclave = skyBase('coven-enclave', {
  ignoreAspectPenalties: [{ filter: { kind: 'unit', sharesFriendlyLeaderName: true } }],
});
