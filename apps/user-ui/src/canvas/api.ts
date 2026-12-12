// Typed helpers for the product /api/canvases routes (apps/api/src/canvases.ts).
import type {AccessDecision,AgentPins,AreaPatch,Canvas,CanvasAccessRequest,CanvasLocation,CanvasOverview,CanvasArea,CanvasBoard,CanvasCardRow,CanvasAccessRequests,CanvasRole,CanvasVisibility,NewArea,WorkspaceRole} from '@nest/schemas';
import {ApiError,apiFetch,apiJson,getApiHeaders} from '../api';
import type {CardRow} from './board-store';

/** A versioned write lost a race: `current` is the stored row (or null when it was deleted). */
export class CanvasConflict extends Error {
  constructor(readonly current: unknown) {
    super('Canvas changed');
    this.name = 'CanvasConflict';
  }
}
/** 404: the canvas is missing or the caller has no access; the API does not distinguish them. */
export const isCanvasGone = (error: unknown) => error instanceof ApiError && error.status === 404;
export const isCanvasForbidden = (error: unknown) => error instanceof ApiError && error.status === 403;

/**
 * Runs a canvas-level write (rename, sharing, delete) with the canvas version. Another editor's layout write
 * bumps that version, so a 409 re-reads the current version and tries once more; a second conflict is the caller's.
 */
export async function withFreshVersion<T>(version: number, fresh: () => Promise<number | null>, run: (version: number) => Promise<T>): Promise<T> {
  try {
    return await run(version);
  } catch (error) {
    if (!(error instanceof CanvasConflict)) throw error;
    const next = await fresh();
    if (next === null) throw error;
    return run(next);
  }
}

export type CanvasMember = {humanId: string; username: string; role: CanvasRole};
export type CanvasMembers = {visibility: CanvasVisibility; workspaceRole: WorkspaceRole | null; members: CanvasMember[];
  /** People the canvas added to at least one of its chats. */
  joined?: string[]};
export type CanvasSharingInput = {visibility: CanvasVisibility; workspaceRole?: WorkspaceRole; members: {humanId: string; role: 'edit' | 'view'}[]; version: number};
export type CardPlacement = {channelId: string; x: number; y: number; w?: number};
export type BoardResponse = CanvasBoard | {unchanged: true};
export type AreaPatchResult = {area: CanvasArea; cards: CanvasCardRow[]; areas: CanvasArea[]};

function translate(error: unknown): unknown {
  if (!(error instanceof ApiError) || error.status !== 409) return error;
  try {
    const body = JSON.parse(error.message) as {error?: string; current?: unknown};
    if (body.error === 'Canvas changed') return new CanvasConflict(body.current ?? null);
  } catch {}
  return error;
}
async function json<T>(path: string, init?: RequestInit): Promise<T> {
  try { return await apiJson<T>(path, init); } catch (error) { throw translate(error); }
}
async function send(path: string, init: RequestInit): Promise<void> {
  try { await apiFetch(path, init); } catch (error) { throw translate(error); }
}
const write = (method: string, body: unknown): RequestInit => ({method, headers: getApiHeaders(), body: JSON.stringify(body)});
const canvasPath = (id: string) => `/api/canvases/${encodeURIComponent(id)}`;

export const canvasAvailability = () => json<{available: boolean}>('/api/canvases/availability');
export const listCanvases = () => json<Canvas[]>('/api/canvases');
/** Every canvas the person can open, with its layout boxes and who is on it now (the Canvases page). */
export const getOverview = () => json<CanvasOverview[]>('/api/canvases/overview');
/** Records that the person opened the canvas (Recent); the server keeps at most one write a minute. */
export const markOpened = (id: string) => send(`${canvasPath(id)}/opened`, {method: 'POST', headers: getApiHeaders()});
/** The id is chosen here, so a retried create is idempotent. */
export const createCanvas = (name: string, id: string = crypto.randomUUID()) => json<Canvas>('/api/canvases', write('POST', {id, name}));
export const renameCanvas = (id: string, name: string, version: number) => json<Canvas>(canvasPath(id), write('PATCH', {name, version}));
export const deleteCanvas = (id: string, version: number) => send(`${canvasPath(id)}?version=${version}`, {method: 'DELETE'});

export const getMembers = (id: string) => json<CanvasMembers>(`${canvasPath(id)}/members`);
export const putMembers = (id: string, sharing: CanvasSharingInput) => json<CanvasMembers>(`${canvasPath(id)}/members`, write('PUT', sharing));
/** Everyone the person can share with, read fresh (App's list is read once at sign-in). */
export const listHumans = () => json<{id: string; username: string}[]>('/api/humans');
export const listAccessRequests = () => json<CanvasAccessRequests>('/api/canvases/access-requests');
/** A canvas editor in the chat adds an agent they can use (Nest adds it; the engine lets only the chat's owner). */
export const addCardAgent = (canvasId: string, channelId: string, agentName: string) =>
  json<{channelId: string; agentName: string}>(`${canvasPath(canvasId)}/cards/${encodeURIComponent(channelId)}/agents`, write('POST', {agentName}));
export const decideRequest = (id: string, decision: AccessDecision) =>
  json<CanvasAccessRequest>(`/api/canvases/access-requests/${encodeURIComponent(id)}/decide`, write('POST', {decision}));
/** Of these people, the ones who cannot open the canvas. */
export const reach = (canvasId: string, humanIds: string[]) => json<{humanIds: string[]}>(`${canvasPath(canvasId)}/reach`, write('POST', {humanIds}));
export const markRequestSeen = (id: string) => send(`/api/canvases/access-requests/${encodeURIComponent(id)}/seen`, {method: 'POST', headers: getApiHeaders()});
export const requestAccess = (canvasId: string, input: {role: WorkspaceRole; channelId: string; note?: string; humanId?: string}) =>
  json<CanvasAccessRequest>(`${canvasPath(canvasId)}/access-requests`, write('POST', input));
/** The canvases that hold a chat: the ones the person can open, and (to a chat member) the ones they cannot. */
export const locateChat = (channelId: string) => json<CanvasLocation>(`/api/canvases/locate/${encodeURIComponent(channelId)}`);
/** Chats on any canvas the person can open, or (as a chat member) cannot: they leave the Loose chats drawer. */
export const getPlaced = () => json<{channelIds: string[]}>('/api/canvases/placed');

/** With the last board's etag, an unchanged board answers `{unchanged:true}`. */
export const getBoard = (id: string, etag?: string) =>
  json<BoardResponse>(`${canvasPath(id)}/board${etag ? `?etag=${encodeURIComponent(etag)}` : ''}`);

export const createArea = (id: string, area: NewArea) => json<CanvasArea>(`${canvasPath(id)}/areas`, write('POST', area));
export const patchArea = (id: string, areaId: string, patch: AreaPatch, moveCards = false) =>
  json<AreaPatchResult>(`${canvasPath(id)}/areas/${encodeURIComponent(areaId)}${moveCards ? '?moveCards=1' : ''}`, write('PATCH', patch));
export const deleteArea = (id: string, areaId: string, version: number) =>
  send(`${canvasPath(id)}/areas/${encodeURIComponent(areaId)}?version=${version}`, {method: 'DELETE'});

export const placeCards = (id: string, cards: CardPlacement[], area?: NewArea) =>
  json<CanvasBoard>(`${canvasPath(id)}/cards`, write('POST', area ? {cards, area} : {cards}));
export const moveCard = (id: string, channelId: string, patch: {x: number; y: number; w?: number; h?: number | null; version: number}) =>
  json<CardRow>(`${canvasPath(id)}/cards/${encodeURIComponent(channelId)}`, write('PATCH', patch));
export const setCardHome = (id: string, channelId: string) =>
  json<{home: {canvasId: string; areaId: string | null}}>(`${canvasPath(id)}/cards/${encodeURIComponent(channelId)}/home`, write('POST', {}));
export const removeCard = (id: string, channelId: string, version: number) =>
  send(`${canvasPath(id)}/cards/${encodeURIComponent(channelId)}?version=${version}`, {method: 'DELETE'});

export const getHidden = () => json<{channelIds: string[]}>('/api/canvases/hidden');
export const setHidden = (channelIds: string[], hidden: boolean) => json<{channelIds: string[]}>('/api/canvases/hidden', write('POST', {channelIds, hidden}));
/** The agents pinned to the person's tray, across canvases. `saved` is false until they first pin or unpin. */
export const getAgentPins = () => json<AgentPins>('/api/canvases/agent-pins');
/** `expectSaved: false` saves a seeded list only if the person has no saved pins yet (else 409). */
export const putAgentPins = (agentNames: string[], expectSaved?: false) =>
  json<AgentPins>('/api/canvases/agent-pins', write('PUT', expectSaved === false ? {agentNames, expectSaved} : {agentNames}));
export const isPinsConflict = (error: unknown) => error instanceof ApiError && error.status === 409;

/** The board writes the board store sends; injected so the store stays testable. */
export const boardApi = {getBoard, moveCard, removeCard, placeCards, createArea, patchArea, deleteArea};
