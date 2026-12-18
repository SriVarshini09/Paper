import { json, requireProject, route } from "@/lib/api";
import { prisma } from "@/lib/db";

export const runtime = "nodejs";
type P = { id: string };

export const GET = route<P>(async (_req, { params }) => {
  const { id } = await params;
  await requireProject(id);
  const logs = await prisma.aiAuditLog.findMany({
    where: { projectId: id },
    orderBy: { createdAt: "desc" },
    take: 500,
    include: { user: { select: { name: true, email: true } } },
  });
  return json({ logs });
});
