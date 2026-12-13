import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";

const leadSchema = z.object({
  name: z.string().trim().min(2).max(120),
  phone: z
    .string()
    .trim()
    .regex(/^[0-9+()\- ]{8,}$/),
  email: z.string().trim().email().max(200),
  message: z.string().trim().max(1000).optional().default(""),
  buildingId: z.string().trim().min(1),
  buildingName: z.string().trim().min(1),
});

export type InstallerLead = z.infer<typeof leadSchema> & { createdAt: string };
const leads: InstallerLead[] = [];

/** Backend capture endpoint. Replace the process-local store with Postgres/CRM wiring in production. */
export const submitInstallerLead = createServerFn({ method: "POST" })
  .inputValidator(leadSchema)
  .handler(({ data }) => {
    const lead = { ...data, createdAt: new Date().toISOString() };
    leads.push(lead);
    return { ok: true, leadId: `${lead.buildingId}-${leads.length}` };
  });

export function validateInstallerLead(input: unknown) {
  return leadSchema.safeParse(input);
}
