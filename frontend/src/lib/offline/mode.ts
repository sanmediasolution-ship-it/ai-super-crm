/** Whether the signed-in workspace is the Offline edition, and what the local engine needs to know about it. */
export type LocalCtx = { tenantId: string; category: string; categoryLabel: string; userName: string; hasAccess: boolean; remainingDays: number; lastOnlineCheck: number };
let ctx: LocalCtx | null = null;
export const setLocalCtx = (c: LocalCtx | null) => { ctx = c; };
export const getLocalCtx = () => ctx;
export const LOCAL_PATH = /^\/(customers|leads|appointments|services|professionals|branches|dashboard|trash|data\/delete-all)(\/|\?|$)/;
export const isLocalRequest = (path: string) => !!ctx && LOCAL_PATH.test(path);
