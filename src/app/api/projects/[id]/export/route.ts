import { HttpError, requireProject, route } from "@/lib/api";
import { requireFeature } from "@/lib/billing/entitlements";
import { exportCertificate, exportDocx, exportSourceZip, exportSubmissionPdf, safeFileName } from "@/lib/export";
import { limit } from "@/lib/ratelimit";

export const runtime = "nodejs";
export const maxDuration = 180;
type P = { id: string };

function download(bytes: Uint8Array, type: string, filename: string, extra: Record<string, string> = {}) {
  return new Response(Buffer.from(bytes), {
    headers: {
      "content-type": type,
      "content-disposition": `attachment; filename="${filename.replace(/"/g, "")}"`,
      "cache-control": "private, no-store",
      "x-content-type-options": "nosniff",
      ...extra,
    },
  });
}

export const GET = route<P>(async (req, { params }) => {
  const { id } = await params;
  const { project, user } = await requireProject(id);
  limit("export", user.id);
  const format = new URL(req.url).searchParams.get("format") ?? "pdf";
  switch (format) {
    case "pdf":
      return download(await exportSubmissionPdf(project), "application/pdf", safeFileName(project.title, "pdf"));
    case "zip":
      return download(await exportSourceZip(project, { includePdf: false }), "application/zip", safeFileName(project.title, "zip"));
    case "docx":
      await requireFeature(user.id, "docxExport");
      return download(await exportDocx(project), "application/vnd.openxmlformats-officedocument.wordprocessingml.document", safeFileName(project.title, "docx"));
    case "certificate": {
      await requireFeature(user.id, "complianceCertificate");
      const cert = await exportCertificate(project);
      return download(cert.pdf, "application/pdf", safeFileName(`${project.title}-compliance-certificate`, "pdf"), { "x-report-id": cert.reportId });
    }
    default:
      throw new HttpError(400, "format must be pdf, zip, docx or certificate", "bad_format");
  }
});
