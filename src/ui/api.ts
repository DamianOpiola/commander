// Thin client for the Commander server API (JSON over fetch, session cookie set by the server).
import type { GameState, GameSettings } from '../engine/types';
import type { Command, CmdResult, Snapshot } from '../engine/commands';
import type { AttackForecast } from '../engine/forecast';
import { t, getLang } from '../i18n';

export class ApiError extends Error { constructor(public code: number, msg: string) { super(msg); } }

async function call<T>(method: 'GET' | 'POST', url: string, body?: unknown): Promise<T> {
  let r: Response;
  try {
    r = await fetch(url, { method, credentials: 'same-origin', headers: { 'x-lang': getLang(), ...(body !== undefined || method === 'POST' ? { 'content-type': 'application/json' } : {}) },
      body: method === 'POST' ? JSON.stringify(body ?? {}) : undefined });
  } catch {
    throw new ApiError(0, t('api.offline'));
  }
  let j: any = null;
  try { j = await r.json(); } catch { /* empty */ }
  if (!r.ok) throw new ApiError(r.status, j?.error || t('api.serverError', { code: r.status }));
  return j as T;
}

export interface PlayerView { nick: string; you: boolean; country: number; countryName?: string; color?: string; ready: boolean; alive: boolean }
export interface GameListItem {
  id: number; status: 'running' | 'over' | 'abandoned'; year: number; n: number; size: number; over: boolean; winner: number; updated: number;
  country: { id: number; name: string; color: string; territory: number; alive: boolean }; ready: boolean; players: PlayerView[]; waiting: string[]; won: boolean;
}
export interface GameFull { id: number; rev: number; status: string; country: number; ready: boolean; owner: boolean; report: { year: number; before: Snapshot } | null; players: PlayerView[]; state: GameState }
export interface GameStatus { rev: number; year: number; over: boolean; status: string; ready: boolean; players: PlayerView[] }
export interface Invite { id: number; game: number; from: string; created: number; year: number; n: number; size: number; players: PlayerView[] }
export interface Profile {
  nick: string; since: number; active: number; finished: number; won: number; lost: number; draw: number; winRate: number; bestScore: number;
  fastestWin: number | null; avgWinYear: number | null; destroyed: number; battlesWon: number; battlesLost: number; landWon: number; landLost: number;
  gamesJoined: number; multiplayer: number; bySize: Record<string, { games: number; won: number }>;
  recent: { game: number; country: string; outcome: 'won' | 'lost' | 'draw' | 'left'; year: number; territory: number; score: number; n: number; humans: number; finished: number }[];
}

export const api = {
  me: () => call<{ nick: string; prefs: Partial<GameSettings> }>('GET', '/api/me'),
  config: () => call<{ registration: 'open' | 'invite'; debug?: boolean }>('GET', '/api/config'),
  register: (nick: string, password: string, code = '') => call<{ nick: string }>('POST', '/api/register', { nick, password, code }),
  login: (nick: string, password: string) => call<{ nick: string }>('POST', '/api/login', { nick, password }),
  logout: () => call<{ ok: true }>('POST', '/api/logout', {}),
  deleteAccount: (confirm: string) => call<{ ok: true }>('POST', '/api/account/delete', { confirm }),
  savePrefs: (prefs: Partial<GameSettings>) => call<{ ok: true }>('POST', '/api/prefs', { prefs }),
  profile: (nick?: string) => call<Profile>('GET', nick ? `/api/profile/${encodeURIComponent(nick)}` : '/api/profile'),
  games: () => call<GameListItem[]>('GET', '/api/games'),
  createGame: (settings: GameSettings, seed: number, country: number) => call<{ id: number }>('POST', '/api/games', { settings, seed, country }),
  game: (id: number) => call<GameFull>('GET', `/api/games/${id}`),
  status: (id: number) => call<GameStatus>('GET', `/api/games/${id}/status`),
  cmds: (id: number, cmds: Command[]) => call<{ results: CmdResult[] }>('POST', `/api/games/${id}/cmd`, { cmds }),
  forecast: (id: number, gid: number, army: number) => call<AttackForecast>('POST', `/api/games/${id}/forecast`, { gid, army }),
  ready: (id: number, ready = true) => call<{ processed: boolean; rev: number }>('POST', `/api/games/${id}/ready`, { ready }),
  invite: (id: number, nick: string) => call<{ ok: true; nick: string }>('POST', `/api/games/${id}/invite`, { nick }),
  leave: (id: number) => call<{ ok: true }>('POST', `/api/games/${id}/leave`, {}),
  invites: () => call<Invite[]>('GET', '/api/invites'),
  invite1: (id: number) => call<{ id: number; game: number; from: string; state: GameState }>('GET', `/api/invites/${id}`),
  accept: (id: number, country: number) => call<{ game: number }>('POST', `/api/invites/${id}/accept`, { country }),
  decline: (id: number) => call<{ ok: true }>('POST', `/api/invites/${id}/decline`, {}),
};
