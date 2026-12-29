import { describe, expect, it } from "vitest";
import { composeAnalysis } from "@/lib/analysis/compose";
import { baseExtraction } from "@/lib/fixtures/preview-states";
import { priceFor, withCeiling } from "@/lib/negotiation/pricing";
import { loadScenarios, runScenario } from "@/lib/negotiation/scenarios";
import { concludeNow } from "@/lib/negotiation/turn";
import type { Deal, TurnPayload } from "@/lib/negotiation/types";
import { CURRENT_RATE_TABLE } from "@/lib/rates/tables";
import { TIERS } from "@/lib/rates/tier";
import { verdictCardTexts } from "@/lib/share-card/verdict-card";
import { carteDepuisChiffrage, ligneOffreDuDeal } from "@/lib/share-card/verdict-data";

// Mission #222 — UN « JUSQU'À X € » EST JUGÉ COMME UN MONTANT FERME DE X €.
//
// La carte affichait le plafond annoncé par la marque et gardait la note de son
// premier prix : « On m'a proposé jusqu'à 540 € », « Ça vaut 260 € – 540 € »,
// « Mauvais ». Offres inventées, vrai moteur de négociation.

function offre(montant: number | null, options: { lourdes?: boolean; conditions?: boolean } = {}) {
  const { lourdes = false, conditions = true } = options;
  const base = baseExtraction();
  return {
    ...base,
    deal: {
      ...base.deal,
      deliverables: [{ type: "video" as const, platform: "tiktok" as const, quantity: 2, format: null }],
      usage: {
        ...base.deal.usage,
        organic: true,
        paid_ads: true,
        whitelisting: false,
        spark_ads: false,
        perpetual: lourdes,
        duration_months: lourdes || !conditions ? null : 3,
        territory: conditions ? "France" : null,
      },
      exclusivity: { present: lourdes, duration_months: lourdes ? 6 : null, category: null },
      ip_transfer: lourdes ? ("full_assignment" as const) : ("none" as const),
      ai_training_rights: lourdes ? ("present" as const) : ("absent" as const),
      raw_footage: false,
      revisions: { count: conditions ? 2 : null, unlimited: false },
      payment: { ...base.deal.payment, amount_eur: montant, terms_days: conditions ? (lourdes ? 60 : 30) : null },
      in_kind_value_eur: null,
    },
  };
}

const ferme = (deal: Deal, montant: number): Deal => ({ ...deal, payment: { ...deal.payment, amount_eur: montant } });

// Un tour réel, dont on ne remplace que les termes, le chiffrage et le plafond.
const tour = (() => {
  const { result } = runScenario(loadScenarios().find((s) => s.id.endsWith("termes-a-la-hausse"))!);
  if (result.kind !== "turn") throw new Error("pas un tour");
  return result.payload as TurnPayload;
})();

function conclure(premierPrix: number, plafond: number) {
  const original = composeAnalysis(offre(premierPrix) as never, { tier: "starter" });
  const { deal } = original;
  const chiffrage = priceFor(deal, "starter", CURRENT_RATE_TABLE);
  const precedent: TurnPayload = {
    ...tour,
    tier: "starter",
    deal_before: deal,
    deal_after: deal,
    pricing_before: chiffrage,
    pricing_after: null,
    stated_ceiling: plafond,
  };
  const { pricing, deal: termes } = concludeNow(original, [precedent], "starter");
  return { pricing, termes, carte: verdictCardTexts(carteDepuisChiffrage(pricing, ligneOffreDuDeal(termes))) };
}

describe("la carte juge le montant qu'elle affiche", () => {
  it.each([50, 130, 273])("premier prix %i €, puis « jusqu'à 540 € » : « Excellent », toujours à confirmer", (premierPrix) => {
    const { pricing, termes, carte } = conclure(premierPrix, 540);
    expect([pricing.total_low, pricing.total_high]).toEqual([260, 540]);
    expect(carte.propose).toContain("540");
    expect(carte.verdict).toBe("Excellent");
    expect(carte.proposeLabel).toBe("On m'a proposé jusqu'à");
    expect(carte.aConfirmer).toBe("à confirmer");
    // Les termes, eux, n'ont pas bougé (règle #081).
    expect(termes.payment.amount_eur).toBe(premierPrix);
  });

  it("même verdict et même note qu'un montant ferme, à tous les niveaux et quel que soit le premier prix", () => {
    for (const tier of TIERS) {
      for (const lourdes of [false, true]) {
        const { deal, estimate } = composeAnalysis(offre(100, { lourdes }) as never, { tier });
        const low = estimate.total_low as number;
        const high = estimate.total_high as number;
        for (const depart of [0.1, 0.39, 0.5, 0.9, 1.05].map((part) => Math.ceil(part * low))) {
          for (const plafond of [Math.ceil(0.5 * low), low - 1, low, Math.ceil((low + high) / 2), high, high + 100]) {
            if (plafond <= depart) continue;
            const base = priceFor(ferme(deal, depart), tier, CURRENT_RATE_TABLE);
            const avec = withCeiling(base, plafond, ferme(deal, depart));
            const attendu = priceFor(ferme(deal, plafond), tier, CURRENT_RATE_TABLE);
            const contexte = `${tier}, ${depart} € puis jusqu'à ${plafond} €, clauses ${lourdes ? "lourdes" : "légères"}`;
            expect([avec.band, avec.score, avec.compared], contexte).toEqual([attendu.band, attendu.score, attendu.compared]);
            expect([avec.total_low, avec.total_high], contexte).toEqual([base.total_low, base.total_high]);
          }
        }
      }
    }
  });

  it("les clauses très lourdes pèsent toujours : « jusqu'à 699 € » dans 700 – 1 260 € reste « mauvais »", () => {
    const { deal } = composeAnalysis(offre(100, { lourdes: true }) as never, { tier: "starter" });
    const base = priceFor(deal, "starter", CURRENT_RATE_TABLE);
    expect([base.total_low, base.total_high]).toEqual([700, 1260]);
    expect(withCeiling(base, 699, deal).band).toBe("bad");
  });
});

describe("un plafond n'ouvre un verdict que là où un montant ferme l'ouvrirait", () => {
  it("aucun montant avant, conditions connues : jugé", () => {
    const { deal } = composeAnalysis(offre(null) as never, { tier: "starter" });
    const base = priceFor(deal, "starter", CURRENT_RATE_TABLE);
    expect(base.band).toBe(null);
    expect(withCeiling(base, 540, deal).band).toBe("excellent");
  });

  it("conditions inconnues : aucun verdict, comme pour un montant ferme", () => {
    const { deal } = composeAnalysis(offre(100, { conditions: false }) as never, { tier: "starter" });
    const base = priceFor(deal, "starter", CURRENT_RATE_TABLE);
    const avec = withCeiling(base, 540, deal);
    expect([avec.band, avec.score]).toEqual([null, null]);
    expect(avec.compared).toBe(540);
  });
});
