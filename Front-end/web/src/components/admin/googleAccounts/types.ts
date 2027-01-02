import type { StaffTeam } from '@/lib/staffTeams';

export type ConnectionStatus = 'off' | 'connected' | 'broken';
export interface Person { id: string; name: string }
export interface GoogleConnection {
  id: string; account: string; service: string; serviceLabel: string; status: ConnectionStatus;
  connectedAt: string | null; connectedByName: string; lastOkAt: string | null; brokenAt: string | null;
  teams: StaffTeam[]; allow: Person[]; deny: Person[]; rev: number;
}
export interface StaffPick extends Person { team: StaffTeam }
export interface Overview {
  /** The server has its Google settings. */
  ready: boolean;
  /** The switch that lets staff use them is on. */
  staffOn: boolean;
  domain: string; connections: GoogleConnection[]; services: { key: string; label: string }[]; staff: StaffPick[];
}

export const errorText = (e: unknown) => (e instanceof Error && e.message ? e.message : 'Something went wrong. Please try again.');
