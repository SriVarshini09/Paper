import { headers } from "next/headers";
import { NextResponse } from "next/server";
import { ZodError, type ZodType } from "zod";
import type { Project, ProjectRole } from "@prisma/client";
import { auth } from "@/lib/auth";
import { prisma } from "@/lib/db";

export class HttpError extends Error {
  constructor(
    public status: number,
    message: string,
    public code?: string,
    public details?: unknown,
  ) {
    super(message);
  }
}

export interface SessionUser {
  id: string;
  name: string;
  email: string;
  emailVerified: boolean;
  image?: string | null;
}

export async function getSessionUser(): Promise<SessionUser | null> {
  const session = await auth.api.getSession({ headers: await headers() });
  return session?.user ?? null;
}

export async function requireUser(): Promise<SessionUser> {
  const user = await getSessionUser();
  if (!user) throw new HttpError(401, "Sign in required", "unauthenticated");
  return user;
}

const ROLE_RANK: Record<ProjectRole, number> = { COMMENTER: 1, EDITOR: 2, OWNER: 3 };

export interface ProjectAccess {
  project: Project;
  role: ProjectRole;
  user: SessionUser;
}

/** Loads a project and enforces the caller's minimum role. 404s rather than 403s to avoid leaking existence. */
export async function requireProject(projectId: string, minRole: ProjectRole = "COMMENTER"): Promise<ProjectAccess> {
  const user = await requireUser();
  const project = await prisma.project.findUnique({ where: { id: projectId } });
  if (!project) throw new HttpError(404, "Project not found", "not_found");
  let role: ProjectRole | undefined;
  if (project.ownerId === user.id) role = "OWNER";
  else {
    const member = await prisma.projectMember.findUnique({
      where: { projectId_userId: { projectId, userId: user.id } },
    });
    role = member?.role;
  }
  if (!role) throw new HttpError(404, "Project not found", "not_found");
  if (ROLE_RANK[role] < ROLE_RANK[minRole]) {
    throw new HttpError(403, `This action requires the ${minRole.toLowerCase()} role`, "forbidden");
  }
  return { project, role, user };
}

export function roleAtLeast(role: ProjectRole, min: ProjectRole) {
  return ROLE_RANK[role] >= ROLE_RANK[min];
}

export async function parseJson<T>(req: Request, schema: ZodType<T>): Promise<T> {
  let body: unknown;
  try {
    body = await req.json();
  } catch {
    throw new HttpError(400, "Request body must be valid JSON", "invalid_json");
  }
  return schema.parse(body);
}

type RouteContext<P> = { params: Promise<P> };

/** Wraps a route handler with uniform error handling (HttpError, ZodError, unexpected). */
export function route<P = Record<string, string>>(
  handler: (req: Request, ctx: RouteContext<P>) => Promise<Response>,
) {
  return async (req: Request, ctx: RouteContext<P>): Promise<Response> => {
    try {
      return await handler(req, ctx);
    } catch (err) {
      if (err instanceof HttpError) {
        return NextResponse.json(
          { error: err.message, code: err.code, details: err.details },
          { status: err.status },
        );
      }
      if (err instanceof ZodError) {
        return NextResponse.json(
          { error: "Invalid request", code: "validation_error", details: err.issues },
          { status: 400 },
        );
      }
      console.error("[api] unhandled error", err);
      return NextResponse.json({ error: "Internal server error", code: "internal" }, { status: 500 });
    }
  };
}

export function json<T>(data: T, init?: number | ResponseInit) {
  return NextResponse.json(data, typeof init === "number" ? { status: init } : init);
}

/**
 * Attach pending project invites and lab seats to a user once their email is trustworthy
 * (verified email/password account, or any OAuth sign-in).
 */
export async function claimPendingAccess(user: SessionUser): Promise<void> {
  let trusted = user.emailVerified;
  if (!trusted) {
    const oauth = await prisma.account.count({ where: { userId: user.id, providerId: { not: "credential" } } });
    trusted = oauth > 0;
  }
  if (!trusted) return;
  const email = user.email.toLowerCase();
  const invites = await prisma.projectInvite.findMany({ where: { email } });
  for (const invite of invites) {
    await prisma.$transaction([
      prisma.projectMember.upsert({
        where: { projectId_userId: { projectId: invite.projectId, userId: user.id } },
        create: { projectId: invite.projectId, userId: user.id, role: invite.role },
        update: {},
      }),
      prisma.projectInvite.delete({ where: { id: invite.id } }),
    ]);
  }
  await prisma.seatAssignment.updateMany({ where: { email, userId: null }, data: { userId: user.id } });
}
