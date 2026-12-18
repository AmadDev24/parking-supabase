export type Direction = 'in' | 'out';
export type Source = 'sensor' | 'manual';

export interface ParkingEvent {
  id: string;
  ts: number;
  direction: Direction;
  gate: string;
  source: Source;
}

export interface Correction {
  id: string;
  ts: number;
  operator: string;
  previous: number;
  next: number;
  reason: string;
}

/**
 * Colour bands for the gate gauge:
 *   OPEN        free > 50%          green   — plenty of room
 *   TIGHT       free <= 50%         yellow  — more than half the lot is taken
 *   ALMOST_FULL free <= 15%         red     — almost full
 *   FULL        free = 0            red     — full
 *   STALE       no sensor heartbeat grey    — last known value, dimmed
 */
export type LotStatus = 'OPEN' | 'TIGHT' | 'ALMOST_FULL' | 'FULL' | 'STALE';

export interface LotSnapshot {
  capacity: number;
  occupancy: number;
  free: number;
  status: LotStatus;
  lastEventAt: number;
  /** seconds since the sensors last reported */
  ageSeconds: number;
  todayEntries: number;
  todayExits: number;
}

/** Staff accounts only — students are recognised by email, visitors get a guest account. */
export type StaffRole = 'officer' | 'admin';

export interface StaffUser {
  id: string;
  name: string;
  email: string;
  role: StaffRole;
  createdAt: number;
}

export type RoleId = 'visitor' | 'student' | 'officer' | 'admin';
