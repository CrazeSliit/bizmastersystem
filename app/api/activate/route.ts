import { activate, activation, appOrigin } from "@/lib/identity";
export async function POST(request: Request) {
  if (request.headers.get("origin") !== appOrigin()) return new Response(null, { status: 403 });
  const input = activation.safeParse(await request.json().catch(() => null));
  if (!input.success || !(await activate(input.data)))
    return Response.json(
      { error: "This invitation is invalid, expired or already used." },
      { status: 400 },
    );
  return Response.json({ ok: true });
}
