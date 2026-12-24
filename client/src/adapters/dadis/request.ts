const requestTimeout = 15_000;

interface ApiRequest {
  method: string;
  path: string;
  token?: string;
  body?: object;
  signal: AbortSignal;
}

export interface ApiAnswer {
  status: number;
  // Undefined when the body is not a JSON object.
  body?: object;
}

// One request to the server of Dadis. Fails only without a connection or after an abort.
export async function callServer(
  origin: string,
  { method, path, token, body, signal }: ApiRequest,
): Promise<ApiAnswer> {
  const response = await fetch(new URL(path, origin), {
    method,
    headers: {
      Authorization: "Bearer " + token,
      ...(body && { "Content-Type": "application/json" }),
    },
    body: body && JSON.stringify(body),
    credentials: "omit",
    redirect: "error",
    signal: AbortSignal.any([signal, AbortSignal.timeout(requestTimeout)]),
  });
  const text = await response.text();
  let answer: unknown;
  try {
    answer = JSON.parse(text);
  } catch {
    // An empty answer, or a page of a proxy.
  }
  const { status } = response;
  return answer && typeof answer === "object" ? { status, body: answer } : { status };
}

// The error code in an answer, if it is one of the known ones.
export function answerCode<Code extends string>({ body }: ApiAnswer, known: Record<Code, true>) {
  const code = body && "code" in body && body.code;
  if (typeof code === "string" && Object.hasOwn(known, code)) return code as Code;
}
