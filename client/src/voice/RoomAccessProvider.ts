// Room and name are canonical values accepted by the access provider.
// The credentials are passed directly to the engine and never enter UI state.
export interface RoomAccess {
  readonly room: string;
  readonly name: string;
  readonly url: string;
  readonly token: string;
}

export interface RoomAccessProvider {
  // The access code is what a server with a lobby expects from a person who is signed in.
  request(room: string, name: string, signal: AbortSignal, accessCode?: string): Promise<RoomAccess>;
}
