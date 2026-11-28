import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";

const bodySchema = z.object({
  stage: z.string().max(20),
  name: z.string().max(100),
  message: z.string().max(500),
  userAgent: z.string().max(300),
});

/**
 * Receives Square Web Payments SDK init failures from the checkout modal and
 * writes them to the server logs, so customer reports ("le paiement ne charge
 * pas") can be diagnosed from the real error instead of guessed at.
 * No personal data is accepted — only error details and the browser UA.
 */
export async function POST(request: NextRequest) {
  try {
    const parsed = bodySchema.safeParse(JSON.parse(await request.text()));
    if (parsed.success) {
      const { stage, name, message, userAgent } = parsed.data;
      console.error(`[square:client] init failed at "${stage}": ${name}: ${message} | UA: ${userAgent}`);
    }
  } catch {
    /* malformed beacon — ignore */
  }
  return new NextResponse(null, { status: 204 });
}
