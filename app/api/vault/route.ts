import { NextRequest } from "next/server";
import { z } from "zod";
import { assertAppToken, assertVaultManagementAllowed, errorStatus, jsonError } from "@/lib/auth";
import { saveCredentialVault } from "@/lib/vault";

export const runtime = "nodejs";

const BodySchema = z.object({
  sandboxId: z.string().optional().transform(v => v?.trim() || undefined),
  displayName: z.string().optional().transform(v => v?.trim() || undefined),
  moodleBaseUrl: z.string().url().default("https://moodle.vgu.edu.vn"),
  username: z.string().min(1),
  password: z.string().min(1)
});

export async function POST(request: NextRequest) {
  try {
    assertAppToken(request);
    assertVaultManagementAllowed(request);
    const body = BodySchema.parse(await request.json());
    const result = await saveCredentialVault(body);
    return Response.json(result);
  } catch (error) {
    return jsonError(error instanceof Error ? error.message : "Could not save vault.", errorStatus(error));
  }
}
