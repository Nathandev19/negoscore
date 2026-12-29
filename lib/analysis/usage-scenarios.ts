import { computeEstimate } from "@/lib/rates/engine";
import { hasUnknownQuantity } from "@/lib/rates/score";
import type { RateTable } from "@/lib/rates/tables";
import type { Tier } from "@/lib/rates/tier";
import type { Analysis } from "@/lib/schema";

// Mission #217 — ce que vaut la même offre selon ce que la marque fera des
// contenus, quand elle ne le dit pas (état « usage_unknown »).
//
// RIEN N'EST SUPPOSÉ (décision 20) : aucun de ces usages n'est retenu, ils sont
// montrés côte à côte et la créatrice pose la question. Chaque fourchette sort
// du moteur ordinaire, avec la table et le niveau de l'analyse : un usage
// montré ici vaut exactement ce que vaudra l'offre si la marque le confirme.
//
// Calculé à l'affichage, jamais enregistré : le payload ne porte que la
// fourchette de ce qui est écrit.

type Deal = Analysis["deal"];

export type UsageScenario = { label: string; low: number; high: number };
export type UsageScenarios = {
  rows: UsageScenario[];
  // Nombre de contenus absent de l'offre : le moteur en chiffre un seul.
  singleContent: boolean;
};

const ADS_MONTHS = [3, 12] as const;

export function usageScenarios(deal: Deal, tier: Tier, table: RateTable): UsageScenarios {
  const price = (label: string, usage: Partial<Deal["usage"]>): UsageScenario[] => {
    const { total_low: low, total_high: high } = computeEstimate({ ...deal, usage: { ...deal.usage, ...usage } }, { tier, table });
    return low === null || high === null ? [] : [{ label, low, high }];
  };
  // Une durée écrite sans dire l'usage : c'est elle qu'on chiffre, pas les
  // durées types, qui contrediraient l'offre.
  const written = deal.usage.duration_months;
  const months = written === null ? ADS_MONTHS : [written];
  return {
    rows: [
      ...price(asked(deal), {}),
      ...months.flatMap((duration) => price(`Avec publicité pendant ${duration} mois`, { paid_ads: true, duration_months: duration })),
      ...(written === null ? price("Avec publicité à vie", { paid_ads: true, perpetual: true }) : []),
    ],
    singleContent: hasUnknownQuantity(deal),
  };
}

// Sans supplément écrit, la première ligne est la création et rien d'autre. Une
// exclusivité ou des rushs déjà demandés sont compris dedans : on le dit.
function asked(deal: Deal): string {
  return computeEstimate(deal).lines.length === 0 ? "Création seule" : "Ce que l'offre demande déjà";
}
