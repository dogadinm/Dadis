// Generated from shared/protocol. Do not edit.
// Run npm --prefix client run protocol after changing the Rust types.

export const LOBBY_PROTOCOL = "dadis.lobby.v1";

export type Group = { id: string, name: string, };

export type Call = { group: string, people: Array<Profile>, };

export type LobbyCommand = { "type": "create", name: string, } | { "type": "delete", id: string, };

export type LobbyEvent = { "type": "groups", groups: Array<Group>, } | { "type": "error", code: LobbyErrorCode, } | { "type": "calls", calls: Array<Call>, } | { "type": "online", people: Array<Profile>, } | { "type": "message", group: string, message: ChatMessage, } | { "type": "removed", group: string, id: string, };

export type LobbyErrorCode = "invalid_name" | "duplicate" | "limit" | "missing" | "invalid_message" | "rate_limited" | "server";

export type Profile = { id: string, name: string, };

export type SignedIn = { profile: Profile, 
/**
 * Opens the account on another computer. People can see and copy it.
 */
key: string, 
/**
 * Signs this computer in from now on. People never see it.
 */
device: string, };

export type AccountName = { name: string, };

export type AccountKey = { key: string, };

export type AccountFailure = { code: AccountErrorCode, };

export type AccountErrorCode = "invalid_name" | "name_taken" | "limit" | "invalid_key" | "invalid_code" | "signed_out" | "rate_limited" | "server";

export type ChatMessage = { 
/**
 * Chosen by the sender, so a repeated request does not write the message twice.
 */
id: string, 
/**
 * Grows with every message on the server and gives them one order for everyone.
 */
number: number, author: Profile, text: string, 
/**
 * Milliseconds since 1970 by the clock of the server.
 */
sent_at: number, };

export type NewMessage = { id: string, text: string, };

export type MessagePage = { 
/**
 * The ID of the person who asks, to find the own messages.
 */
me: string, messages: Array<ChatMessage>, 
/**
 * There are older messages before these.
 */
more: boolean, };

export type ChatFailure = { code: ChatErrorCode, };

export type ChatErrorCode = "invalid_message" | "missing" | "not_yours" | "signed_out" | "rate_limited" | "server";
