import { randomUUID } from "node:crypto";
import type { DirectoryRepository, VerifiedContext } from "./service.ts";

export type FieldActivity = Readonly<{
  id: string; accountId: string; kind: "meeting" | "visit"; notes: string;
  occurredAt: string; version: number; actorId: string;
}>;
export type FieldLead = Readonly<{
  id: string; name: string; organization: string; email?: string;
  event: string; actorId: string; createdAt: string;
}>;
type ActivityInput = Pick<FieldActivity, "kind" | "notes" | "occurredAt">;
type LeadInput = Pick<FieldLead, "name" | "organization" | "email" | "event">;
export class FieldCrmError extends Error {
  readonly status: 400 | 403 | 404 | 409;
  constructor(status: 400 | 403 | 404 | 409) { super("Field CRM request rejected"); this.status = status; }
}
export interface FieldRepository {
  listActivities(tenant: string, accountId: string): Promise<readonly FieldActivity[]>;
  createActivity(tenant: string, activity: FieldActivity): Promise<FieldActivity>;
  updateMeeting(tenant: string, accountId: string, activityId: string,
    expectedVersion: number, notes: string, actorId: string): Promise<FieldActivity>;
  createLead(tenant: string, lead: FieldLead): Promise<FieldLead>;
}

/** Local demo adapter only; inject a tenant-scoped, transactional store in production. */
export class MemoryFieldRepository implements FieldRepository {
  #activities = new Map<string, FieldActivity>();
  #leads = new Map<string, FieldLead>();
  #key(...parts: string[]) { return JSON.stringify(parts); }
  async listActivities(tenant: string, accountId: string) {
    return [...this.#activities.entries()]
      .filter(([key, a]) => key === this.#key(tenant, accountId, a.id))
      .map(([, a]) => a)
      .sort((a, b) => b.occurredAt.localeCompare(a.occurredAt) || a.id.localeCompare(b.id))
      .slice(0, 50);
  }
  async createActivity(tenant: string, activity: FieldActivity) {
    const record = Object.freeze({ ...activity });
    this.#activities.set(this.#key(tenant, record.accountId, record.id), record);
    return record;
  }
  async updateMeeting(tenant: string, accountId: string, activityId: string,
    expectedVersion: number, notes: string, actorId: string) {
    const key = this.#key(tenant, accountId, activityId);
    const prior = this.#activities.get(key);
    if (!prior || prior.kind !== "meeting") throw new FieldCrmError(404);
    if (prior.version !== expectedVersion) throw new FieldCrmError(409);
    const record = Object.freeze({ ...prior, notes, actorId, version: prior.version + 1 });
    this.#activities.set(key, record);
    return record;
  }
  async createLead(tenant: string, lead: FieldLead) {
    const email = lead.email?.toLowerCase();
    if (email && this.#leads.has(this.#key(tenant, "email", email))) throw new FieldCrmError(409);
    const record = Object.freeze({ ...lead });
    this.#leads.set(this.#key(tenant, email ? "email" : "id", email ?? lead.id), record);
    return record;
  }
}

export class FieldCrmService {
  readonly #directory: Pick<DirectoryRepository, "getAccount">;
  readonly #field: FieldRepository;
  constructor(directory: Pick<DirectoryRepository, "getAccount">, field: FieldRepository) {
    this.#directory = directory; this.#field = field;
  }
  #authorize(ctx: VerifiedContext, permission: VerifiedContext["permissions"][number]) {
    if (ctx.kind !== "user" || !ctx.tenantId?.trim() || !ctx.actorId?.trim() ||
        !ctx.permissions.includes(permission)) throw new FieldCrmError(403);
    return ctx.tenantId;
  }
  async #authorizeAccount(ctx: VerifiedContext, accountId: string, permission: VerifiedContext["permissions"][number]) {
    const tenant = this.#authorize(ctx, permission);
    this.#authorize(ctx, "crm.accounts.read");
    if (!(await this.#directory.getAccount(tenant, accountId))) throw new FieldCrmError(404);
    return tenant;
  }
  async listActivities(ctx: VerifiedContext, accountId: string) {
    return this.#field.listActivities(await this.#authorizeAccount(ctx, accountId, "crm.field.read"), accountId);
  }
  async addActivity(ctx: VerifiedContext, accountId: string, input: ActivityInput) {
    const tenant = await this.#authorizeAccount(ctx, accountId, "crm.field.write");
    return this.#field.createActivity(tenant, { ...input, id: randomUUID(), accountId, version: 1, actorId: ctx.actorId });
  }
  async updateMeeting(ctx: VerifiedContext, accountId: string, activityId: string, version: number, notes: string) {
    const tenant = await this.#authorizeAccount(ctx, accountId, "crm.field.write");
    return this.#field.updateMeeting(tenant, accountId, activityId, version, notes, ctx.actorId);
  }
  async addLead(ctx: VerifiedContext, input: LeadInput) {
    const tenant = this.#authorize(ctx, "crm.leads.create");
    return this.#field.createLead(tenant, { ...input, id: randomUUID(), actorId: ctx.actorId,
      createdAt: new Date().toISOString() });
  }
}
