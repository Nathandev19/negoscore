import { composeAnalysis } from "@/lib/analysis/compose";
import { lockAnalysis, type ResultView } from "@/lib/analysis/lock";
import sampleExtraction from "@/lib/fixtures/sample-extraction.json";
import { extractionSchema, type Extraction } from "@/lib/llm/prompt";

// États de la page de résultat pour la prévisualisation de développement
// (app/dev/resultat) et pour les tests. Chaque analyse passe par le vrai
// moteur (composeAnalysis) : fourchette, score, évaluabilité et phrase de
// verdict sont ceux que verrait un utilisateur. Aucun appel au modèle.

export const PREVIEW_STATES = [
  "verrouille",
  "debloque",
  "complete",
  "au-dessus",
  "unpriced",
  "incomplete",
  "terms_unknown",
  "usage_unknown",
  "quantite-inconnue",
  "prix-plafonne",
  "commission",
  "exclusivite-supposee",
] as const;
export type PreviewState = (typeof PREVIEW_STATES)[number];

// L'extraction de l'exemple public, passée par le vrai moteur.
export function baseExtraction(): Extraction {
  return extractionSchema.parse(structuredClone(sampleExtraction));
}

function withAmount(extraction: Extraction, amount: number | null): Extraction {
  return { ...extraction, deal: { ...extraction.deal, payment: { ...extraction.deal.payment, amount_eur: amount } } };
}

export function previewAnalysis(state: PreviewState): { analysis: ResultView; unlocked: boolean } {
  const base = baseExtraction();
  const reference = composeAnalysis(base);
  const { total_low: low, total_high: high } = reference.estimate;

  switch (state) {
    case "verrouille":
      return { analysis: lockAnalysis(reference), unlocked: false };
    case "debloque":
      return { analysis: reference, unlocked: true };
    case "complete": {
      // Montant au milieu de la fourchette calculée : « dans les prix ».
      const middle = low !== null && high !== null ? Math.round((low + high) / 2) : 800;
      return { analysis: composeAnalysis(withAmount(base, middle)), unlocked: true };
    }
    case "au-dessus":
      return { analysis: composeAnalysis(withAmount(base, (high ?? 1000) + 300)), unlocked: true };
    case "unpriced":
      return { analysis: composeAnalysis(withAmount(base, null)), unlocked: true };
    case "incomplete":
      return {
        analysis: composeAnalysis({ ...base, deal: { ...base.deal, deliverables: [] } }),
        unlocked: true,
      };
    case "quantite-inconnue":
      // Bonne offre dont la marque ne dit pas combien de vidéos elle veut : score
      // plafonné à « Deal correct », raison affichée près du score.
      return {
        analysis: composeAnalysis({
          ...base,
          deal: {
            ...base.deal,
            deliverables: [{ type: "video", platform: "tiktok", quantity: null, format: null }],
            usage: { ...base.deal.usage, paid_ads: false, duration_months: 6, territory: "France" },
            exclusivity: { present: false, duration_months: null, category: null },
            raw_footage: false,
            revisions: { count: 2, unlimited: false },
            payment: { ...base.deal.payment, amount_eur: 900, terms_days: 30 },
          },
        }),
        unlocked: true,
      };
    case "commission": {
      // Mission #116 — l'offre réelle du 24/09 : 2 vidéos TikTok, 15 % sur les
      // ventes via un code promo, aucun fixe, droits pub 6 mois. Elle sert à
      // voir de ses yeux les cinq points à obtenir et la ligne « Commission »,
      // sans lancer d'analyse payante.
      return {
        analysis: composeAnalysis({
          ...base,
          deal: {
            ...base.deal,
            deliverables: [{ type: "video", platform: "tiktok", quantity: 2, format: null }],
            usage: { ...base.deal.usage, paid_ads: true, duration_months: 6, territory: null },
            exclusivity: { present: false, duration_months: null, category: null },
            raw_footage: false,
            revisions: { count: 2, unlimited: false },
            payment: { ...base.deal.payment, amount_eur: null, terms_days: null },
            in_kind_value_eur: null,
            variable_pay: { present: true, rate_percent: 15, base: null, per_sale_eur: null, attribution_days: null, payout: null },
          },
          red_flags: [
            { label: "Aucune rémunération fixe", severity: "high", why: "Tu n'as aucune garantie de paiement si les ventes générées sont faibles." },
          ],
        }),
        unlocked: true,
      };
    }
    case "exclusivite-supposee":
      // Mission #218 — « exclusivité pendant la durée du contrat » : demandée,
      // sans nombre de mois. La ligne du chiffrage doit le dire.
      return {
        analysis: composeAnalysis({
          ...base,
          deal: { ...base.deal, exclusivity: { present: true, duration_months: null, category: "cosmétique" } },
        }),
        unlocked: true,
      };
    case "prix-plafonne": {
      // Mission #050 : offre correcte sur tout le reste (droits limités, délai
      // court, pas d'exclusivité), mais payée un peu plus de la moitié du bas
      // de la fourchette. Le score est plafonné par le prix, et la raison est
      // affichée près du score.
      const clean = {
        ...base,
        deal: {
          ...base.deal,
          usage: { ...base.deal.usage, paid_ads: false, duration_months: 6, territory: "France" },
          exclusivity: { present: false, duration_months: null, category: null },
          raw_footage: false,
          revisions: { count: 2, unlimited: false },
          payment: { ...base.deal.payment, terms_days: 30 },
        },
      };
      const floor = composeAnalysis(clean).estimate.total_low;
      return { analysis: composeAnalysis(withAmount(clean, Math.round((floor ?? 500) * 0.56))), unlocked: true };
    }
    case "usage_unknown":
      // Mission #217 — « On aimerait 2 TikToks pour notre marque, 300 € ça te
      // va ? » : contenus et prix, rien sur la diffusion.
      return {
        analysis: composeAnalysis({
          ...base,
          input_quality: { readable: true, missing_critical: [] },
          good_points: [{ label: "Rémunération annoncée", why: "Le montant total est écrit dès le premier message." }],
          negotiate: [
            { label: "Faire écrire l'usage des vidéos", why: "Une publicité vaut plus qu'une simple publication.", priority: 1, topic: "paid_ads" },
          ],
          red_flags: [{ label: "Usage non précisé", severity: "high", why: "Tu ne sais pas si la marque veut utiliser tes vidéos en publicité." }],
          counter_offer: { changes: ["Usage et durée écrits avant de confirmer le prix"] },
          deal: {
            ...base.deal,
            deliverables: [{ type: "video", platform: "tiktok", quantity: 2, format: null }],
            publication_required: false,
            diffusion: "unspecified",
            usage: {
              organic: false,
              paid_ads: false,
              whitelisting: false,
              spark_ads: false,
              duration_months: null,
              territory: null,
              territory_zones: [],
              perpetual: false,
            },
            exclusivity: { present: false, duration_months: null, category: null },
            raw_footage: false,
            ip_transfer: "none",
            revisions: { count: null, unlimited: false },
            payment: { amount_eur: 300, currency: "EUR", terms_days: null, schedule: null },
            in_kind_value_eur: null,
            deadlines: [],
          },
        }),
        unlocked: true,
      };
    case "terms_unknown":
      return {
        analysis: composeAnalysis({
          ...base,
          deal: {
            ...base.deal,
            usage: { ...base.deal.usage, duration_months: null, territory: null, perpetual: false },
            exclusivity: { present: false, duration_months: null, category: null },
            ip_transfer: "unclear",
            revisions: { count: null, unlimited: false },
            payment: { ...base.deal.payment, terms_days: null },
          },
        }),
        unlocked: true,
      };
  }
}
