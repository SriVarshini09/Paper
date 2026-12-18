import { describe, expect, it } from "vitest";
import { safeNext } from "@/components/auth/safe-next";
import { buildDemoCompile, buildDemoModel, type DemoOptions } from "@/components/marketing/demo-model";
import { runCompliance } from "@/lib/compliance/checks";
import { getVenue, VENUES } from "@/lib/venues";

function run(venueId: string, o: DemoOptions) {
  const rulebook = getVenue(venueId)!;
  return runCompliance({ model: buildDemoModel(rulebook, o), rulebook, blindMode: o.blindMode, compile: buildDemoCompile(rulebook, o), acceptedAiEdits: 3 });
}

const CLEAN: DemoOptions = { pages: 6, blindMode: true, authorNames: false, formatted: true };

describe("landing-page compliance demo", () => {
  it.each(VENUES.map((v) => v.id))("a formatted, anonymous, short paper passes every check for %s", (id) => {
    const r = run(id, { ...CLEAN, pages: id === "nature" ? 4 : CLEAN.pages });
    expect(r.checks.filter((c) => c.status === "fail")).toEqual([]);
    expect(r.basedOnCompile).toBe(true);
  });

  it("catches a NeurIPS page-limit violation from the compiled PDF", () => {
    const r = run("neurips", { ...CLEAN, pages: 9.4 });
    const c = r.checks.find((x) => x.id === "length.main-pages");
    expect(c?.status).toBe("fail");
    expect(c?.estimated).toBe(false);
    expect(run("neurips", { ...CLEAN, pages: 8.8 }).checks.find((x) => x.id === "length.main-pages")?.status).toBe("pass");
  });

  it("counts references towards IEEE's 8-page total", () => {
    expect(run("ieee", { ...CLEAN, pages: 6.5 }).checks.find((x) => x.id === "length.total-pages")?.status).toBe("pass");
    expect(run("ieee", { ...CLEAN, pages: 7.5 }).checks.find((x) => x.id === "length.total-pages")?.status).toBe("fail");
  });

  it("flags author names and PDF metadata in a blind submission", () => {
    const r = run("acm-sigconf", { ...CLEAN, authorNames: true });
    expect(r.checks.find((c) => c.id === "anonymity.authors")?.status).toBe("fail");
    expect(r.checks.find((c) => c.id === "anonymity.pdf-metadata")?.status).toBe("fail");
  });

  it("warns when a double-blind venue is not in Blind Mode", () => {
    const r = run("neurips", { ...CLEAN, blindMode: false, authorNames: true });
    expect(r.checks.find((c) => c.id === "anonymity.mode")?.status).toBe("warning");
  });

  it("reports layout failures for an unformatted preprint retargeted to IEEE", () => {
    const r = run("ieee", { ...CLEAN, formatted: false });
    const failing = r.checks.filter((c) => c.status === "fail").map((c) => c.id);
    expect(failing).toEqual(expect.arrayContaining(["layout.margins", "layout.font-family", "layout.font-size", "layout.columns"]));
  });
});

describe("safeNext", () => {
  it("keeps same-origin paths", () => {
    expect(safeNext("/projects/abc?imported=1")).toBe("/projects/abc?imported=1");
    expect(safeNext(["/settings/billing", "/x"])).toBe("/settings/billing");
  });
  it.each(["//evil.example", "/\\evil.example", "https://evil.example", "javascript:alert(1)", "", "/a b", "/\tevil"])("rejects %j", (v) => {
    expect(safeNext(v)).toBe("/projects");
  });
  it("uses the fallback when missing", () => {
    expect(safeNext(undefined, "/")).toBe("/");
  });
});
