import type { AiProvider, AiRequest, AiResponse } from "./types";

/**
 * Deterministic provider for automated tests and offline demos. It is only ever used when
 * AI_PROVIDER=mock is set explicitly, and every audit-log entry records provider "mock".
 */
export function createMockProvider(): AiProvider {
  return {
    name: "mock",
    model: "paperforge-mock-1",
    byok: false,
    async complete(req: AiRequest): Promise<AiResponse> {
      const user = req.messages.map((m) => (typeof m.content === "string" ? m.content : m.content.map((p) => (p.type === "text" ? p.text : "")).join("\n"))).join("\n");
      const task = req.system.match(/\[task:([a-z_]+)\]/)?.[1] ?? "rewrite";
      const firstKey = (req.context ?? "").match(/^- ([^\s:]+) ::/m)?.[1];
      const selection = user.match(/<selection>\n?([\s\S]*?)\n?<\/selection>/)?.[1] ?? "";
      let text: string;
      switch (task) {
        case "review":
          text = `<review>${JSON.stringify({
            summary: "Mock review: the manuscript is clearly structured; claims in the introduction need stronger evidence.",
            recommendation: "major_revision",
            scores: { novelty: 3, soundness: 3, clarity: 4, significance: 3 },
            comments: [
              { file: user.match(/=== ([^\s]+) ===/)?.[1] ?? "main.tex", line: 1, severity: "major", category: "evidence", quote: "", issue: "Key claims are not supported by experiments or citations.", suggestion: "Add baselines and cite prior work for each claim." },
            ],
          })}</review>`;
          break;
        case "equation":
          text = "<equation>E = mc^2</equation>";
          break;
        case "wizard":
          text = `<gap>Prior work${firstKey ? ` \\cite{${firstKey}}` : ""} leaves open questions about evaluation at scale.</gap><outline>1. Introduction\n2. Related Work\n3. Method\n4. Experiments\n5. Conclusion</outline><draft>\\section{Introduction}\nThis paper studies the topic described by the authors${firstKey ? ` \\cite{${firstKey}}` : ""}.\n\\section{Related Work}\nRelated approaches are summarised here.\n</draft>`;
          break;
        case "draft":
          text = `<replacement>This paragraph was drafted from the author's notes${firstKey ? ` \\cite{${firstKey}}` : ""}.</replacement>`;
          break;
        case "fix_error": {
          const lines = selection.split("\n");
          const bad = Number(user.match(/<error_line_in_window>(\d+)<\/error_line_in_window>/)?.[1] ?? 0);
          if (bad > 0 && bad <= lines.length) lines[bad - 1] = `% ${lines[bad - 1]}`;
          text = `<replacement>\n${lines.join("\n")}\n</replacement>`;
          break;
        }
        case "caption":
          text = "<replacement>Summary of the experimental results.</replacement>";
          break;
        default: {
          const improved = selection
            .replace(/\butilize\b/g, "use")
            .replace(/\bin order to\b/g, "to")
            .replace(/\bvery\s+/g, "")
            .replace(/[ \t]{2,}/g, " ");
          text = `<replacement>\n${improved}\n</replacement>`;
        }
      }
      return { text, model: "paperforge-mock-1", usage: { inputTokens: user.length / 4, outputTokens: text.length / 4 } };
    },
  };
}
