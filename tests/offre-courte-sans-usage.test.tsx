import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { AnalysisResult } from "@/components/result/analysis-result";
import { composeAnalysis, USAGE_UNKNOWN_ASSUMPTION } from "@/lib/analysis/compose";
import { evaluability, missingKeys, opensRetry } from "@/lib/analysis/evaluability";
import { lockAnalysis, type ResultView } from "@/lib/analysis/lock";
import { recomputeForDeal, recomputeForTier } from "@/lib/analysis/recompute";
import { decideRetry } from "@/lib/analysis/retry";
import { usageScenarios } from "@/lib/analysis/usage-scenarios";
import { verdictSentence } from "@/lib/analysis/verdict";
import { BAND_LABEL } from "@/lib/display";
import { extractionSchema, PRICE_PLACEHOLDER, type Extraction } from "@/lib/llm/prompt";
import { needsRewrite } from "@/lib/negotiation/coverage";
import { originPricing, priceFor } from "@/lib/negotiation/pricing";
import { computeEstimate } from "@/lib/rates/engine";
import { CURRENT_RATE_TABLE } from "@/lib/rates/tables";
import { TIERS } from "@/lib/rates/tier";
import type { Analysis } from "@/lib/schema";
import { carteDeLAnalyse } from "@/lib/share-card/verdict-data";
import { verdictCardAvailable } from "@/lib/share-card/verdict-card";
import sparseFixture from "./fixtures/offre-courte-100-extraction.json";

// Mission #217 — un montant et des contenus, rien sur ce que la marque en fera.
// Avant : « Informations insuffisantes », aucun chiffre. Décision de l'éditeur
// du 29/12/2026 : la création est chiffrée, avec le prix selon l'usage à côté,
// sans verdict et sans supposer aucun usage.
//
// Offres inventées. L'extraction de départ est celle du vrai modèle sur « on te
// propose 100 € pour une vidéo », déjà dans le dépôt.

type Deal = Analysis["deal"];

const HUNDRED = extractionSchema.parse(sparseFixture);

function withDeal(patch: Partial<Deal>): Extraction {
  return { ...HUNDRED, deal: { ...HUNDRED.deal, ...patch } };
}

function paid(amount: number | null): Deal["payment"] {
  return { ...HUNDRED.deal.payment, amount_eur: amount };
}

const TWO_TIKTOKS: Deal["deliverables"] = [{ type: "video", platform: "tiktok", quantity: 2, format: null }];

// « On aimerait 2 TikToks pour notre marque, 300 € ça te va ? »
const OFFER = withDeal({ deliverables: TWO_TIKTOKS, payment: paid(300) });

function render(analysis: ResultView): string {
  return renderToStaticMarkup(
    createElement(AnalysisResult, { analysis, unlockHref: "/connexion", retry: createElement("p", null, "RELANCE") }),
  ).replace(/[\u00a0\u202f]/g, " ").replaceAll("&#x27;", "'");
}

function rows(deal: Deal, tier: Analysis["profile_tier"] = "starter") {
  return usageScenarios(deal, tier, CURRENT_RATE_TABLE).rows.map((row) => [row.label, row.low, row.high]);
}

describe("quelles offres entrent dans cet état", () => {
  it("contenus et prix écrits, usage absent — et rien d'autre", () => {
    expect(missingKeys(OFFER.deal)).toEqual(["usage"]);
    expect(evaluability(OFFER.deal)).toBe("usage_unknown");
    // Payée en produits : le prix est écrit aussi.
    expect(evaluability({ ...OFFER.deal, payment: paid(null), in_kind_value_eur: 89 })).toBe("usage_unknown");
    // Il manque autre chose : rien ne change.
    expect(evaluability({ ...OFFER.deal, deliverables: [] })).toBe("incomplete");
    expect(evaluability({ ...OFFER.deal, payment: paid(null) })).toBe("incomplete");
    // Un usage écrit : l'offre suit le chemin ordinaire.
    expect(evaluability({ ...OFFER.deal, usage: { ...OFFER.deal.usage, organic: true } })).toBe("terms_unknown");
  });
});

describe("chiffrage", () => {
  const analysis = composeAnalysis(OFFER);

  it("la création est chiffrée alors que deux champs seulement sont remplis, sans verdict", () => {
    expect(analysis.estimate).toMatchObject({ base_low: 200, base_high: 360, total_low: 200, total_high: 360, lines: [] });
    expect(analysis.score).toBeNull();
    expect(analysis.estimate.assumptions).toContain(USAGE_UNKNOWN_ASSUMPTION);
    expect(composeAnalysis(HUNDRED).estimate).toMatchObject({ total_low: 100, total_high: 180 });
  });

  it("les prix par usage sont ceux annoncés à l'éditeur", () => {
    expect(rows(OFFER.deal)).toEqual([
      ["Création seule", 200, 360],
      ["Avec publicité pendant 3 mois", 260, 540],
      ["Avec publicité pendant 12 mois", 360, 800],
      ["Avec publicité à vie", 500, 1260],
    ]);
  });

  it("chaque prix est celui que donnera l'offre une fois l'usage confirmé, à tous les niveaux", () => {
    const answers: Array<Partial<Deal["usage"]>> = [
      { organic: true },
      { paid_ads: true, duration_months: 3 },
      { paid_ads: true, duration_months: 12 },
      { paid_ads: true, perpetual: true },
    ];
    for (const tier of TIERS) {
      const shown = rows(OFFER.deal, tier);
      answers.forEach((usage, index) => {
        const { estimate } = composeAnalysis(withDeal({ ...OFFER.deal, usage: { ...OFFER.deal.usage, ...usage } }), { tier });
        expect(shown[index].slice(1), `${tier} ${JSON.stringify(usage)}`).toEqual([estimate.total_low, estimate.total_high]);
      });
    }
  });

  it("une durée écrite remplace les durées types", () => {
    const sixMonths = { ...OFFER.deal, usage: { ...OFFER.deal.usage, duration_months: 6 } };
    expect(rows(sixMonths).map(([label]) => label)).toEqual(["Création seule", "Avec publicité pendant 6 mois"]);
  });

  it("un supplément déjà demandé est compris, et la première ligne ne dit plus « seule »", () => {
    const exclusive = { ...OFFER.deal, exclusivity: { present: true, duration_months: 1, category: null } };
    const [first] = rows(exclusive);
    expect(first[0]).toBe("Ce que l'offre demande déjà");
    expect(first[1]).toBe(computeEstimate(exclusive).total_low);
    expect(first[1]).toBeGreaterThan(200);
  });

  it("changer de niveau donne exactement l'analyse lancée à ce niveau", () => {
    for (const tier of TIERS) {
      const expected = composeAnalysis(OFFER, { tier });
      expect(recomputeForTier(analysis, tier)).toEqual({ ...expected, confidence: analysis.confidence });
    }
  });
});

describe("phrase de verdict", () => {
  const sentence = (patch: Partial<Deal>) => verdictSentence(composeAnalysis(withDeal({ ...OFFER.deal, ...patch }))).replace(/\u00a0/g, " ");

  it("n'affirme rien sur le prix tant qu'il couvre la création", () => {
    const unknown = "mais la marque ne dit pas ce qu'elle fera des contenus. Le prix dépend de sa réponse.";
    expect(sentence({})).toBe(`300 € proposés, ${unknown}`);
    // Pile au bas de la création, et très au-dessus : même prudence.
    expect(sentence({ payment: paid(200) })).toBe(`200 € proposés, ${unknown}`);
    expect(sentence({ payment: paid(5000) })).toContain(unknown);
  });

  it("sous le bas de la création, le dit : c'est vrai quel que soit l'usage", () => {
    expect(sentence({ payment: paid(199) })).toBe("199 € proposés. C'est moins que la création seule, avant tout droit de publicité.");
    expect(sentence({ payment: paid(null), in_kind_value_eur: 89 })).toContain("89 € en produits proposés. C'est moins que la création seule");
    expect(sentence({ payment: paid(50), deliverables: [{ ...TWO_TIKTOKS[0], quantity: null }] })).toContain("moins que la création d'un seul contenu");
  });

  it("compare à la création, pas au total grossi par une exclusivité", () => {
    const exclusivity = { present: true, duration_months: 6, category: null };
    expect(sentence({ payment: paid(250), exclusivity })).not.toContain("moins que la création");
  });
});

describe("page de résultat", () => {
  const analysis = composeAnalysis(OFFER);
  const html = render(analysis);

  it("montre les quatre prix, la question à poser et la relance, sans verdict", () => {
    for (const text of ["Offre à préciser", "200 € – 360 €", "260 € – 540 €", "360 € – 800 €", "500 € – 1 260 €", "Droits d'utilisation prévus", "RELANCE", "hors droits de publicité"]) {
      expect(html, text).toContain(text);
    }
    expect(html).not.toContain("Informations insuffisantes");
    for (const label of Object.values(BAND_LABEL)) expect(html).not.toContain(label);
    // « Au-dessus de notre fourchette » se lirait comme un bon deal.
    expect(html).not.toMatch(/(?:au-dessus|en haut) de notre fourchette/);
  });

  it("les prix par usage sont visibles aussi avant l'email", () => {
    expect(render(lockAnalysis(analysis))).toContain("360 € – 800 €");
  });

  it("le nombre de contenus inconnu est dit à côté des prix", () => {
    const some = withDeal({ ...OFFER.deal, deliverables: [{ ...TWO_TIKTOKS[0], quantity: null }] });
    expect(render(composeAnalysis(some))).toContain("Pour un seul contenu");
    expect(html).not.toContain("Pour un seul contenu");
  });

  it("aucun autre état n'affiche ces lignes", () => {
    const known = withDeal({ ...OFFER.deal, usage: { ...OFFER.deal.usage, organic: true } });
    expect(render(composeAnalysis(known))).not.toContain("data-usage-prices");
    expect(html).toContain("data-usage-prices");
  });
});

describe("aucun prix n'est annoncé à la marque avant sa réponse", () => {
  const analysis = composeAnalysis(OFFER);

  it("contre-offre sans montant, message qui demande l'usage et ne cite aucun prix", () => {
    expect([analysis.counter_offer.amount_low, analysis.counter_offer.amount_high]).toEqual([null, null]);
    const text = analysis.ready_to_send_message.text;
    expect(text).toContain("Comment utiliserez-vous les contenus");
    expect(text).not.toMatch(/€|\d/);
    expect(text).not.toContain(PRICE_PLACEHOLDER);
    expect(render(analysis)).toContain("Pas encore de montant à annoncer");
  });

  it("aucune seconde rédaction payante n'est demandée au modèle", () => {
    expect(needsRewrite(OFFER, analysis)).toBe(false);
  });

  it("dans le fil, aucune fourchette ne situe l'offre de la marque", () => {
    const nothing = { total_low: null, total_high: null, counter_low: null, counter_high: null, band: null };
    expect(priceFor(analysis.deal, "starter", CURRENT_RATE_TABLE)).toMatchObject(nothing);
    expect(originPricing(analysis, "starter")).toMatchObject(nothing);
    expect(originPricing(lockAnalysis(analysis), "confirmed")).toMatchObject(nothing);
  });

  it("dès que la marque répond, le chiffrage ordinaire reprend", () => {
    const answered: Deal = { ...analysis.deal, usage: { ...analysis.deal.usage, paid_ads: true, duration_months: 12 } };
    expect(priceFor(answered, "starter", CURRENT_RATE_TABLE)).toMatchObject({ total_low: 360, total_high: 800 });
    const after = recomputeForDeal(analysis, answered)!;
    expect(after.evaluability).toBe("terms_unknown");
    expect(after.estimate).toMatchObject({ total_low: 360, total_high: 800 });
    expect(after.estimate.assumptions).not.toContain(USAGE_UNKNOWN_ASSUMPTION);
  });

  it("pas de carte à partager : il n'y a pas de verdict", () => {
    expect(verdictCardAvailable(carteDeLAnalyse(analysis))).toBe(false);
  });
});

describe("relance gratuite", () => {
  it("reste ouverte pour cet état, et fermée pour les autres états chiffrés", () => {
    const row = { created_at: "2026-12-29T10:00:00.000Z", retried_at: null, is_retry: false };
    const now = new Date("2026-12-30T10:00:00.000Z");
    expect(decideRetry({ ...row, evaluability: "usage_unknown" }, now).kind).toBe("available");
    expect(decideRetry({ ...row, evaluability: "incomplete" }, now).kind).toBe("available");
    for (const state of ["complete", "terms_unknown", "unpriced", null]) expect(opensRetry(state), String(state)).toBe(false);
  });
});
