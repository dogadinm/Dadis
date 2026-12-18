// See shared/openapi.yaml for the request and response schemas.
export async function requestRoomToken(room, name) {
  const params = new URLSearchParams({ name, room });
  const response = await fetch(`/api/token?${params}`);
  if (!response.ok) throw new Error(await response.text());
  return response.json();
}
