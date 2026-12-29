import { describe, expect, it } from "vitest";
import { composeAnalysis } from "@/lib/analysis/compose";
import { evaluability, missingKeys, scopeKnown } from "@/lib/analysis/evaluability";
import { extractionSchema, type Extraction } from "@/lib/llm/prompt";
import { computeEstimate, countFilledFields } from "@/lib/rates/engine";
import { computeScore } from "@/lib/rates/score";
import type { Analysis } from "@/lib/schema";
import sparseFixture from "./fixtures/offre-courte-100-extraction.json";

// Mission #217 — CONSTAT, PAS CORRECTION. Ces tests décrivent ce que le produit
// fait aujourd'hui d'une offre qui annonce un montant et des contenus sans dire
// ce que la marque en fera. Ils passent parce que le défaut est là : le jour où
// l'éditeur tranche, ce sont eux qui doivent changer.
//
// Offres inventées. L'extraction de départ est celle du vrai modèle sur « on te
// propose 100 € pour une vidéo », déjà dans le dépôt.

type Deal = Analysis["deal"];

const HUNDRED = extractionSchema.parse(sparseFixture);

function withDeal(patch: Partial<Deal>): Extraction {
  return { ...HUNDRED, deal: { ...HUNDRED.deal, ...patch } };
}

function withUsage(deal: Deal, usage: Partial<Deal["usage"]>): Deal {
  return { ...deal, usage: { ...deal.usage, ...usage } };
}

// « On aimerait 2 TikToks pour notre marque, 300 € ça te va ? »
const THREE_HUNDRED = withDeal({
  deliverables: [{ type: "video", platform: "tiktok", quantity: 2, format: null }],
  payment: { ...HUNDRED.deal.payment, amount_eur: 300 },
});

describe("offre courte : montant et contenus connus, diffusion absente", () => {
  it.each([
    ["100 € pour une vidéo", HUNDRED],
    ["300 € pour deux TikToks", THREE_HUNDRED],
  ])("%s : « incomplete », aucun chiffre rendu", (_name, extraction) => {
    const analysis = composeAnalysis(extraction);
    expect(analysis.evaluability).toBe("incomplete");
    expect(analysis.score).toBeNull();
    expect([analysis.estimate.base_low, analysis.estimate.total_low, analysis.estimate.total_high]).toEqual([null, null, null]);
    expect(analysis.counter_offer.amount_low).toBeNull();
  });

  it("premier verrou : seul l'usage manque au périmètre", () => {
    expect(missingKeys(THREE_HUNDRED.deal)).toEqual(["usage"]);
    expect(scopeKnown(THREE_HUNDRED.deal)).toBe(false);
    // Une seule case d'usage cochée, et la même offre est chiffrée.
    const reposted = withUsage(THREE_HUNDRED.deal, { organic: true });
    expect(evaluability(reposted)).toBe("terms_unknown");
    expect(composeAnalysis({ ...THREE_HUNDRED, deal: reposted }).estimate).toMatchObject({ total_low: 200, total_high: 360 });
  });

  it("second verrou : moins de trois champs remplis, le moteur retire le total", () => {
    // Lever le premier verrou seul ne suffirait donc pas : la création est
    // chiffrée, le total non.
    expect(countFilledFields(THREE_HUNDRED.deal)).toBe(2);
    expect(computeEstimate(THREE_HUNDRED.deal)).toMatchObject({ base_low: 200, base_high: 360, total_low: null, total_high: null });
    // Le nom de la marque, qui ne change aucun prix, suffit à le faire revenir.
    expect(computeEstimate({ ...THREE_HUNDRED.deal, brand: "Marque inventée" })).toMatchObject({ total_low: 200, total_high: 360 });
  });

  it("le verdict dépend entièrement de l'usage que l'offre ne dit pas", () => {
    const cases: Array<[Partial<Deal["usage"]>, number, number, string]> = [
      [{ organic: true }, 200, 360, "good"],
      [{ paid_ads: true, duration_months: 3 }, 260, 540, "fair"],
      [{ paid_ads: true, duration_months: 12 }, 360, 800, "weak"],
      [{ paid_ads: true, perpetual: true }, 500, 1260, "weak"],
    ];
    for (const [usage, low, high, band] of cases) {
      const deal = withUsage(THREE_HUNDRED.deal, usage);
      const estimate = computeEstimate(deal);
      expect([estimate.total_low, estimate.total_high, computeScore(deal, estimate).band], JSON.stringify(usage)).toEqual([low, high, band]);
    }
  });
});
