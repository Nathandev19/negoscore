import { describe, expect, it } from "vitest";
import { composeAnalysis } from "@/lib/analysis/compose";
import { baseExtraction } from "@/lib/fixtures/preview-states";
import { priceFor, withCeiling } from "@/lib/negotiation/pricing";
import { bandFor, bandWithinRange, RATIO_ZERO } from "@/lib/rates/score";
import { CURRENT_RATE_TABLE } from "@/lib/rates/tables";
import { TIERS } from "@/lib/rates/tier";

// Mission #221 — UN EURO DE PLUS NE FAIT PAS BAISSER LE VERDICT.
//
// Sous le plancher, la garde de la #167 imposait « faible » dès 40 %, même
// quand les clauses avaient déjà fait tomber la note sous 30. Au plancher
// exact, elle se taisait et la note reprenait la main : 699 € disait « Deal
// faible », 700 € « Mauvais deal ». Offres inventées, vrai moteur.

type Clauses = "lourdes" | "legeres" | "mixtes";

function offre(montant: number | null, clauses: Clauses, produits: number | null = null) {
  const base = baseExtraction();
  const lourdes = clauses === "lourdes";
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
        perpetual: clauses !== "legeres",
        duration_months: clauses === "legeres" ? 3 : null,
        territory: "France",
      },
      exclusivity: { present: clauses !== "legeres", duration_months: clauses === "legeres" ? null : 6, category: null },
      ip_transfer: lourdes ? ("full_assignment" as const) : ("none" as const),
      ai_training_rights: lourdes ? ("present" as const) : ("absent" as const),
      raw_footage: false,
      revisions: { count: 2, unlimited: false },
      payment: { ...base.deal.payment, amount_eur: montant, terms_days: clauses === "legeres" ? 30 : 60 },
      in_kind_value_eur: produits,
    },
  };
}

const analyse = (...args: Parameters<typeof offre>) => composeAnalysis(offre(...args) as never, { tier: "starter" });

const RANG = { bad: 0, weak: 1, fair: 2, good: 3, excellent: 4 } as const;

describe("clauses très lourdes, sous le bas de la fourchette", () => {
  it("le cas tranché par l'éditeur : 699 € et 700 € disent tous deux « Mauvais deal »", () => {
    const sous = analyse(699, "lourdes");
    expect([sous.estimate.total_low, sous.estimate.total_high]).toEqual([700, 1260]);
    expect(sous.score?.band).toBe("bad");
    expect(analyse(700, "lourdes").score?.band).toBe("bad");
  });

  it("la même règle vaut pour une offre payée en produits", () => {
    expect(analyse(null, "lourdes", 699).score?.band).toBe("bad");
    expect(analyse(null, "legeres", Math.ceil(0.5 * (analyse(null, "legeres", 100).estimate.total_low as number))).score?.band).toBe("weak");
  });

  it("sans clauses lourdes, rien ne change : « Deal faible » de 40 % jusqu'au plancher", () => {
    const low = analyse(100, "legeres").estimate.total_low as number;
    expect(analyse(Math.ceil(RATIO_ZERO * low) - 1, "legeres").score?.band).toBe("bad");
    for (const ratio of [RATIO_ZERO, 0.6, 0.85]) expect(analyse(Math.ceil(ratio * low), "legeres").score?.band, `${ratio}`).toBe("weak");
    expect(analyse(low - 1, "legeres").score?.band).toBe("weak");
    expect(analyse(low, "legeres").score?.band).toBe("fair");
  });
});

describe("à clauses égales, un montant plus haut ne donne jamais un verdict plus bas", () => {
  it.each(["lourdes", "mixtes", "legeres"] as const)("clauses %s, à tous les niveaux", (clauses) => {
    for (const tier of TIERS) {
      const { total_low, total_high } = composeAnalysis(offre(100, clauses) as never, { tier }).estimate;
      const pas = Math.max(1, Math.floor((total_low as number) / 100));
      const montants = [(total_low as number) - 1, total_low as number, total_high as number];
      for (let montant = 1; montant <= (total_high as number) + pas; montant += pas) montants.push(montant);
      let precedent = -1;
      for (const montant of montants.sort((a, b) => a - b)) {
        const { score } = composeAnalysis(offre(montant, clauses) as never, { tier });
        const contexte = `${tier}, ${montant} € dans ${total_low} – ${total_high}`;
        const rang = RANG[score!.band];
        expect(rang, contexte).toBeGreaterThanOrEqual(precedent);
        // La bande et la note racontent la même chose, partout.
        expect(score!.band, contexte).toBe(bandFor(score!.value));
        precedent = rang;
      }
    }
  });
});

describe("la carte d'un plafond annoncé (« jusqu'à X € »)", () => {
  const chiffrage = (montant: number, clauses: Clauses) => priceFor(offre(montant, clauses).deal as never, "starter", CURRENT_RATE_TABLE);

  it("clauses lourdes : « mauvais » sous le plancher aussi", () => {
    const base = chiffrage(400, "lourdes");
    expect(base.total_low).toBe(700);
    expect(withCeiling(base, 699).band).toBe("bad");
    expect(withCeiling(base, 700).band).toBe("bad");
  });

  it("note plafonnée par un premier prix très bas : le plafond annoncé reste jugé sur sa position", () => {
    const low = chiffrage(100, "legeres").total_low as number;
    const base = chiffrage(Math.floor(0.2 * low), "legeres");
    expect(base.score).toBe(29);
    // 29 vient du prix de départ, pas des clauses : ce n'est pas le cas tranché.
    expect(bandWithinRange(base.score as number, Math.ceil(0.8 * low), low)).toBe("bad");
    expect(withCeiling(base, Math.ceil(0.8 * low)).band).toBe("weak");
    expect(withCeiling(base, Math.floor(0.3 * low)).band).toBe("bad");
  });
});
