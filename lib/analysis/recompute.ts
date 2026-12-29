import { isDeducedExclusivity } from "@/lib/analysis/assumed-durations";
import { engineParts, pricePhrase, topicImpact } from "@/lib/analysis/engine-parts";
import { evaluability, messageFromEngine } from "@/lib/analysis/evaluability";
import type { ResultView } from "@/lib/analysis/lock";
import { LEGACY_ENGINE_ASSUMPTIONS, type EstimateLine } from "@/lib/rates/engine";
import { rateTable } from "@/lib/rates/tables";
import type { Tier } from "@/lib/rates/tier";
import { computeEscalation } from "@/lib/legal/escalate";
import { computeFrLegal } from "@/lib/legal/fr";
import type { Analysis } from "@/lib/schema";

type Deal = Analysis["deal"];

// Changement de niveau sur la page de résultat (mission #039) : tout ce qui
// dépend du niveau est recalculé DANS LE NAVIGATEUR, par le même code que
// l'analyse (lib/analysis/engine-parts.ts). Aucun appel au modèle, aucune
// requête serveur, aucun crédit.
//
// Recalculé : fourchette et détail, hypothèses du moteur, score, impact en euros
// des points à négocier, montants de la contre-offre, prix cité dans le message.
// Inchangé, car indépendant du niveau : le deal, l'évaluabilité, les textes du
// modèle, la couche légale, l'escalade. La confiance reste celle de l'analyse :
// la valeur donnée par le modèle n'est pas conservée, on ne peut donc pas savoir
// si l'alarme de vraisemblance l'avait abaissée (elle n'est affichée que sans
// montant, où elle vaut toujours « low »).

// Mission #085 — tout recalcul d'une analyse se fait avec SA table, celle
// enregistrée dans estimate.rate_table_version (lib/rates/tables.ts), jamais
// avec la table actuelle à sa place. La version affichée sous l'estimation est
// donc toujours celle des chiffres à l'écran. Table disparue du code : aucun
// recalcul, les chiffres enregistrés restent, et la page le dit.
export function tableOf(analysis: Pick<ResultView, "estimate">) {
  return rateTable(analysis.estimate.rate_table_version);
}

export function tierChangeAvailable(analysis: Pick<ResultView, "evaluability" | "estimate">): boolean {
  return analysis.evaluability !== "incomplete" && tableOf(analysis) !== null;
}

export function recomputeForTier<T extends ResultView>(analysis: T, tier: Tier): T {
  if (analysis.profile_tier === tier || !tierChangeAvailable(analysis)) return analysis;
  const { deal, evaluability: state, language } = analysis;
  const table = tableOf(analysis) ?? undefined;

  // Ce que le moteur avait écrit au niveau d'origine. Les hypothèses qui n'en
  // viennent pas (texte tronqué…) sont conservées, en tête comme à l'analyse.
  const before = engineParts(deal, state, analysis.profile_tier, [], table);
  const engineWritten = new Set([...before.estimate.assumptions, ...LEGACY_ENGINE_ASSUMPTIONS]);
  const extra = analysis.estimate.assumptions.filter((assumption) => !engineWritten.has(assumption));
  const after = engineParts(deal, state, tier, extra, table);

  const next: T = {
    ...analysis,
    profile_tier: tier,
    estimate: after.estimate,
    score: after.score,
    negotiate: recomputeNegotiate(analysis.negotiate, before.lines, after.lines),
  };
  // Champs absents de la vue verrouillée : rien à recalculer.
  if (analysis.counter_offer) {
    next.counter_offer = { ...analysis.counter_offer, amount_low: after.counter.low, amount_high: after.counter.high };
  }
  // Un message écrit par le moteur ne cite aucun prix.
  if (analysis.ready_to_send_message && !messageFromEngine(state)) {
    next.ready_to_send_message = {
      ...analysis.ready_to_send_message,
      text: analysis.ready_to_send_message.text.replaceAll(pricePhrase(language, before.counter), pricePhrase(language, after.counter)),
    };
  }
  return next;
}

// Mission #084 — après un tour de négociation, les termes ont changé. Tout ce
// que le CODE déduit des termes est recalculé sur le deal actuel, par le même
// moteur, sans appel au modèle : évaluabilité, fourchette et détail, score,
// couche légale, escalade. Au même niveau que l'analyse affichée, avec la table
// de l'analyse. Table disparue du code (mission #085) : null, rien n'est
// recalculé, l'appelant garde les chiffres enregistrés et le dit.
// Inchangé ici, et traité par la page : ce qui vient du modèle (points forts,
// red flags, points à négocier) et ce qui a été ENVOYÉ (contre-offre et premier
// message), qui décrivent l'offre d'origine.
export function recomputeForDeal<T extends ResultView>(analysis: T, deal: Deal): T | null {
  const table = tableOf(analysis);
  if (!table) return null;
  const state = evaluability(deal);
  const before = engineParts(analysis.deal, analysis.evaluability, analysis.profile_tier, [], table);
  const engineWritten = new Set([...before.estimate.assumptions, ...LEGACY_ENGINE_ASSUMPTIONS]);
  // La déduction porte sur l'exclusivité d'origine : la marque l'a changée
  // depuis, la phrase n'a plus d'objet (mission #218).
  const sameExclusivity =
    deal.exclusivity.present === analysis.deal.exclusivity.present &&
    deal.exclusivity.duration_months === analysis.deal.exclusivity.duration_months;
  const extra = analysis.estimate.assumptions.filter(
    (assumption) => !engineWritten.has(assumption) && (sameExclusivity || !isDeducedExclusivity(assumption)),
  );
  const after = engineParts(deal, state, analysis.profile_tier, extra, table);
  return {
    ...analysis,
    deal,
    evaluability: state,
    estimate: after.estimate,
    score: after.score,
    fr_legal: computeFrLegal(deal),
    escalate_to_professional: computeEscalation(deal),
  };
}

// Impact de chaque point recalculé sur son sujet. Une analyse antérieure au
// schéma 1.4 n'enregistre pas le sujet : il est retrouvé en cherchant le sujet
// dont les lignes, au niveau d'origine, donnent exactement l'impact enregistré.
// Introuvable : le point garde ses montants.
function recomputeNegotiate(items: ResultView["negotiate"], before: EstimateLine[], after: EstimateLine[]): ResultView["negotiate"] {
  const topics = [...new Set(before.map((line) => line.topic))];
  const taken = new Set<string>();
  return items.map((item) => {
    let topic = item.topic;
    if (topic === undefined && item.eur_impact_low !== null) {
      topic = topics.find((candidate) => {
        const impact = topicImpact(candidate, before);
        return !taken.has(candidate) && impact.low === item.eur_impact_low && impact.high === item.eur_impact_high;
      });
    }
    if (topic === undefined) return item;
    taken.add(topic);
    const impact = topicImpact(topic, after);
    return { ...item, eur_impact_low: impact.low, eur_impact_high: impact.high };
  });
}
