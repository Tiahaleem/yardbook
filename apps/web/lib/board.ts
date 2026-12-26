// The order board: shapes of what the backend sends, and small helpers for showing it.

export interface BoardCard {
  id: string; number: number; stageId: string; customer: string; totalKobo: string; owedKobo: string; since: string;
  urgent: boolean; movedBy: string | null; takenBy: string; firstItem: string | null; firstQuantity: string | null; firstUnit: string | null;
  items: number; notes: number; urgentNote: { text: string; by: string } | null;
}
export interface BoardStage {
  id: string; name: string; position: number; teamId: string | null; team: string | null; mine: boolean; canMove: boolean;
  cards: BoardCard[];
}
export interface Board {
  on: boolean; defaultOn: boolean; version: string; waitingApproval: number; canSetUp: boolean; doneDays: number;
  stages: BoardStage[]; teams: { id: string; name: string }[];
}
export interface CardView {
  order: { id: string; number: number; status: string; revision: number; stageId: string | null; since: string | null; urgent: boolean;
    customer: string; totalKobo: string; paidKobo: string; transportKobo: string; mine: boolean; stage: string | null; team: string | null };
  lines: { name: string; spec: string; unit: string; quantity: string; totalKobo: string }[];
  notes: { id: string; who: string; text: string; urgent: boolean; when: string }[];
  story: { id: string; who: string; action: string; details: string; when: string }[];
  stages: { id: string; name: string }[];
  can: { move: boolean; edit: boolean; place: boolean; remove: boolean; note: boolean };
}
export interface BoardSetup {
  on: boolean; defaultOn: boolean; firstTime: boolean;
  staff: { id: string; name: string }[];
  teams: { id: string; name: string; memberIds: string[] }[];
  stages: { id: string | null; name: string; teamId: string | null; orders: number }[];
}

/** "Just now", "40 min", "5 hours", "3 days": how long an order has been in its stage. */
export function howLong(iso: string, now = Date.now()) {
  const minutes = Math.max(0, Math.floor((now - new Date(iso).getTime()) / 60000));
  if (minutes < 2) return 'Just now';
  if (minutes < 60) return `${minutes} min`;
  const hours = Math.floor(minutes / 60);
  if (hours < 24) return `${hours} hour${hours === 1 ? '' : 's'}`;
  const days = Math.floor(hours / 24);
  return `${days} day${days === 1 ? '' : 's'}`;
}
/** Three days or more in one stage is worth noticing. */
export const isSlow = (iso: string, now = Date.now()) => now - new Date(iso).getTime() >= 3 * 24 * 3600 * 1000;

export const initialsOf = (name: string) => name.split(/\s+/).filter(Boolean).slice(0, 2).map((w) => w[0]!.toUpperCase()).join('') || '?';

/** Plain words for the board's part of an order's story. */
export const storyWords: Record<string, string> = {
  CREATED: 'took the order', EDITED: 'changed the order', APPROVED: 'approved the order', URGENT: 'marked it urgent',
  NOT_URGENT: 'said it is no longer urgent', BOARD_ON: 'put it on the board', BOARD_OFF: 'took it off the board', MOVED: 'moved it',
};
