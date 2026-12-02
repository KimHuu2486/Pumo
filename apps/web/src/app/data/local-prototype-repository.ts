/** Purpose: Declare legacy v1 prototype localStorage key and storage contract used for Phase 2 migration. */
export const STATE_KEY = 'pumo.prototype.state.v1';
export type PrototypeStorage = Pick<
  Storage,
  'getItem' | 'setItem' | 'removeItem'
>;
