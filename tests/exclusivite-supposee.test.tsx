import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { AnalysisResult } from "@/components/result/analysis-result";
import {
  ASSUMED_DURATION_NOTE,
  assumedDuration,
  deducedExclusivityNote,
  exclusivityWithoutLength,
  isDeducedExclusivity,
} from "@/lib/analysis/assumed-durations";
import { composeAnalysis } from "@/lib/analysis/compose";
import type { ResultView } from "@/lib/analysis/lock";
import { recomputeForDeal, recomputeForTier } from "@/lib/analysis/recompute";
import { baseExtraction } from "@/lib/fixtures/preview-states";
import type { Extraction } from "@/lib/llm/prompt";
import { EXCLUSIVITY_DURATION_ASSUMPTION } from "@/lib/rates/engine";
import type { Analysis } from "@/lib/schema";

// Mission #218 — « exclusivité pendant la durée du contrat » ressortait
// « Exclusivité 3 mois », sans rien sur la ligne qui dise que ces trois mois
// sont une supposition (constat de l'éditeur, 07/12/2026). Offres inventées.

type Deal = Analysis["deal"];

const OFFER_TEXT =
  "Bonjour, on te propose 300 € pour 2 vidéos TikTok, droits pub 6 mois, exclusivité cosmétique pendant la durée du contrat.";

function offer(exclusivity: Partial<Deal["exclusivity"]>, usage: Partial<Deal["usage"]> = {}): Extraction {
  const base = baseExtraction();
  return {
    ...base,
    deal: {
      ...base.deal,
      usage: { ...base.deal.usage, ...usage },
      exclusivity: { present: true, duration_months: null, category: "cosmétique", ...exclusivity },
    },
    ready_to_send_message: { ...base.ready_to_send_message, text: "Bonjour, merci pour votre proposition. Mon tarif est {{CONTRE_OFFRE}}." },
    negotiate: [],
  };
}

function render(analysis: ResultView): string {
  return renderToStaticMarkup(createElement(AnalysisResult, { analysis, unlockHref: "/connexion" }))
    .replace(/[\u00a0\u202f]/g, " ")
    .replaceAll("&#x27;", "'");
}

// Le contenu de la ligne du chiffrage, du libellé à son montant.
function line(html: string, label: string): string {
  return new RegExp(`<dt[^>]*>${label}.*?</dd>`).exec(html)?.[0] ?? "";
}

describe("durée absente : le moteur suppose 3 mois", () => {
  const analysis = composeAnalysis(offer({}));

  it("la ligne chiffrée dit que la durée est supposée", () => {
    expect(analysis.estimate.assumptions).toContain(EXCLUSIVITY_DURATION_ASSUMPTION);
    const html = render(analysis);
    expect(line(html, "Exclusivité 3 mois")).toContain(ASSUMED_DURATION_NOTE);
    expect(html).toContain("Exclusivité 3 mois (durée supposée)");
    expect(html).toContain("Durée non précisée, cosmétique");
  });

  it("les autres lignes, dont la durée est écrite, ne portent rien", () => {
    expect(line(render(analysis), "Droits pub 6 mois")).not.toContain(ASSUMED_DURATION_NOTE);
  });

  it("une analyse déjà enregistrée est signalée aussi : la phrase stockée suffit", () => {
    expect(EXCLUSIVITY_DURATION_ASSUMPTION).toBe("Durée de l'exclusivité non précisée : 3 mois supposés.");
    const stored = JSON.parse(JSON.stringify(analysis)) as ResultView;
    expect(line(render(stored), "Exclusivité 3 mois")).toContain(ASSUMED_DURATION_NOTE);
  });

  it("le message demande la date de fin, sauf s'il parle déjà de la durée", () => {
    const question = "À quelle date l'exclusivité prend-elle fin ?";
    expect(analysis.ready_to_send_message.text).toContain(question);
    const raised = offer({});
    raised.ready_to_send_message.text = "Bonjour, pouvez-vous préciser la durée de l'exclusivité ? Mon tarif est {{CONTRE_OFFRE}}.";
    expect(composeAnalysis(raised).ready_to_send_message.text).not.toContain(question);
    expect(composeAnalysis(offer({ duration_months: 3 })).ready_to_send_message.text).not.toContain(question);
  });
});

describe("durée écrite : rien ne change", () => {
  it("« 3 mois d'exclusivité » n'est jamais dit supposé", () => {
    const analysis = composeAnalysis(offer({ duration_months: 3 }), {
      offerText: "300 € pour 2 vidéos TikTok, 3 mois d'exclusivité sur la catégorie cosmétique.",
    });
    const html = render(analysis);
    expect(line(html, "Exclusivité 3 mois")).not.toBe("");
    expect(html).not.toContain(ASSUMED_DURATION_NOTE);
    expect(html).not.toContain("(durée supposée)");
  });

  it("signaler ne change aucun montant ni aucun verdict", () => {
    const silent = composeAnalysis(offer({ duration_months: 3 }));
    const flagged = composeAnalysis(offer({ duration_months: 3 }), { offerText: OFFER_TEXT });
    expect(flagged.estimate.assumptions).not.toEqual(silent.estimate.assumptions);
    expect({ ...flagged.estimate, assumptions: [] }).toEqual({ ...silent.estimate, assumptions: [] });
    expect(flagged.score).toEqual(silent.score);
    expect(flagged.counter_offer).toEqual(silent.counter_offer);
  });
});

describe("durée déduite par le modèle, sans nombre de mois dans l'offre", () => {
  const analysis = composeAnalysis(offer({ duration_months: 3 }), { offerText: OFFER_TEXT });

  it("la ligne et les hypothèses le disent, et le message demande la date de fin", () => {
    expect(analysis.estimate.assumptions.filter(isDeducedExclusivity)).toHaveLength(1);
    expect(line(render(analysis), "Exclusivité 3 mois")).toContain(ASSUMED_DURATION_NOTE);
    expect(analysis.ready_to_send_message.text).toContain("À quelle date l'exclusivité prend-elle fin ?");
  });

  it("le signalement survit au changement de niveau, et tombe quand la marque écrit une durée", () => {
    const pro = recomputeForTier(analysis, "experienced");
    expect(pro.profile_tier).toBe("experienced");
    expect(pro.estimate.assumptions.some(isDeducedExclusivity)).toBe(true);
    const settled = recomputeForDeal(analysis, { ...analysis.deal, exclusivity: { ...analysis.deal.exclusivity, duration_months: 1 } });
    expect(settled?.estimate.assumptions.some(isDeducedExclusivity)).toBe(false);
    const other = recomputeForDeal(analysis, { ...analysis.deal, payment: { ...analysis.deal.payment, amount_eur: 500 } });
    expect(other?.estimate.assumptions.some(isDeducedExclusivity)).toBe(true);
  });

  it("sans texte de notre côté (photo, PDF), ou sans exclusivité, rien n'est affirmé", () => {
    expect(deducedExclusivityNote(analysis.deal, null)).toBeNull();
    expect(deducedExclusivityNote({ ...analysis.deal, exclusivity: { present: false, duration_months: null, category: null } }, OFFER_TEXT)).toBeNull();
  });
});

describe("lecture du texte de l'offre", () => {
  it.each([
    "Exclusivité pendant la durée du contrat.",
    "exclusivité pendant toute la durée de la collaboration",
    "Nous demandons une exclusivité sur la catégorie maroquinerie le temps de la campagne.",
    "Contrat de 6 mois. Exclusivité beauté pendant la durée du contrat.",
    "droits pub 6 mois, exclusivité jusqu’à la fin de l’opération, 300 €",
    "Pendant la durée du partenariat, tu nous garantis l'exclusivité.",
    "exclusivité pendant la durée du contrat, droits pub 6 mois",
    "exclusivité pendant la durée du contrat et droits pub 6 mois",
    "Exclusivity in skincare for the duration of the campaign.",
  ])("sans nombre de mois : %s", (text) => {
    expect(exclusivityWithoutLength(text)).toBe(true);
  });

  it.each([
    "3 mois d'exclusivité sur la catégorie cosmétique",
    "Exclusivité de 3 mois pendant la campagne",
    "Exclusivité de trois mois pendant la campagne",
    "Exclusivité pendant la durée du contrat (3 mois)",
    "Exclusivité pendant la durée du contrat, soit 6 mois",
    "Pendant le contrat de trois mois, tu nous garantis l'exclusivité",
    "Exclusivité pendant la durée du contrat de trois (3) mois",
    "Exclusivité pendant la durée du contrat. Exclusivité : 3 mois à compter de la livraison pendant la campagne.",
    "3 mois d'exclusivité. Cette exclusivité vaut pendant la campagne.",
    "Vidéos livrées exclusivement pendant la campagne",
    "Exclusivité cosmétique. Droits pub pendant la durée du contrat.",
  ])("durée écrite, ou autre sujet : %s", (text) => {
    expect(exclusivityWithoutLength(text)).toBe(false);
  });
});

describe("même règle pour les droits de diffusion", () => {
  it("droits pub, whitelisting et Spark Ads sans durée écrite", () => {
    const { estimate } = composeAnalysis(
      offer({ duration_months: 3 }, { paid_ads: true, whitelisting: true, spark_ads: true, duration_months: null, perpetual: false }),
    );
    const flagged = estimate.lines.filter((l) => assumedDuration(l.label, estimate.assumptions)).map((l) => l.label);
    expect(flagged).toEqual(["Droits pub 3 mois", "Whitelisting 3 mois", "Spark Ads 3 mois"]);
  });

  it("des droits à vie ne sont pas une durée supposée", () => {
    const { estimate } = composeAnalysis(offer({ duration_months: 3 }, { paid_ads: true, whitelisting: true, duration_months: null, perpetual: true }));
    expect(estimate.lines.filter((l) => assumedDuration(l.label, estimate.assumptions))).toEqual([]);
  });
});
