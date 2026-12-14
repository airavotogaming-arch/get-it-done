import fs from "node:fs/promises";
import path from "node:path";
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

export type InstallerLead = z.infer<typeof leadSchema> & {
  leadId: string;
  createdAt: string;
};

const memoryLeads: InstallerLead[] = [];
const LEADS_FILE = path.resolve(process.cwd(), ".data", "leads.json");

async function persistLead(lead: InstallerLead): Promise<void> {
  memoryLeads.push(lead);
  try {
    await fs.mkdir(path.dirname(LEADS_FILE), { recursive: true });
    let existing: InstallerLead[] = [];
    try {
      const raw = await fs.readFile(LEADS_FILE, "utf8");
      const parsed = JSON.parse(raw);
      if (Array.isArray(parsed)) existing = parsed as InstallerLead[];
    } catch {
      existing = [];
    }
    existing.push(lead);
    await fs.writeFile(LEADS_FILE, JSON.stringify(existing.slice(-500), null, 2), "utf8");
  } catch {
    // Graceful fallback to process memory if container disk is read-only
  }
}

export const submitInstallerLead = createServerFn({ method: "POST" })
  .validator(leadSchema)
  .handler(async ({ data }) => {
    const createdAt = new Date().toISOString();
    const leadId = `${data.buildingId}-${Date.now().toString(36)}`;
    const lead: InstallerLead = { ...data, leadId, createdAt };
    await persistLead(lead);
    return { ok: true, leadId };
  });

export function validateInstallerLead(input: unknown) {
  return leadSchema.safeParse(input);
}
