// Room and name are canonical values accepted by the access provider.
// The credentials are passed directly to the engine and never enter UI state.
export interface RoomAccess {
  readonly room: string;
  readonly name: string;
  readonly url: string;
  readonly token: string;
}

export interface RoomAccessProvider {
  request(room: string, name: string, signal: AbortSignal, invitation?: string): Promise<RoomAccess>;
}
