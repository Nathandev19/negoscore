import { formatNumber } from "@/lib/display";
import {
  EXCLUSIVITY_DURATION_ASSUMPTION,
  MONTHLY_RIGHTS_DURATION_ASSUMPTION,
  PAID_ADS_DURATION_ASSUMPTION,
} from "@/lib/rates/engine";
import type { Analysis } from "@/lib/schema";

// Mission #218 — une durée que la marque n'a pas écrite ne se lit jamais comme
// un terme de l'offre.
//
// Deux chemins mènent à « Exclusivité 3 mois » sans qu'aucun nombre de mois ne
// soit écrit pour elle :
//   1. le modèle rend null, le moteur suppose 3 mois. L'hypothèse était écrite,
//      mais seulement tout en bas du bloc, loin de la ligne ;
//   2. le modèle rend un nombre qu'il a DÉDUIT (« exclusivité pendant la durée
//      du contrat ») malgré la consigne. Rien ne le disait nulle part.
//
// Aucun montant ne dépend de ce module : il signale, il ne chiffre pas.

type Deal = Analysis["deal"];

// « exclusivité […] pendant la durée du contrat », « le temps de la campagne ».
// Ni chiffre ni fin de phrase entre les deux : « 3 mois pendant la campagne »
// est une durée écrite.
const PERIOD_FR =
  "(?:pendant|durant|tout au long|pour (?:toute )?la dur[ée]e|sur (?:toute )?la dur[ée]e|le temps|jusqu['’][àa] la fin)[^.!?;\\d]{0,30}?(?:contrat|campagne|partenariat|collaboration|collab|mission|op[ée]ration)";
const PERIOD_EN =
  "(?:during|throughout|for the (?:full |entire )?(?:duration|term|length)|until the end)[^.!?;\\d]{0,30}?(?:contract|agreement|campaign|partnership|collaboration|collab)";
const PERIOD = `(?:${PERIOD_FR}|${PERIOD_EN})`;
const EXCLUSIVITY = "(?:exclusivit[ée]s?|exclusivity)(?![a-zà-ÿ])";
const RELATIVE = new RegExp(`${EXCLUSIVITY}([^.!?;\\d]{0,80}?)${PERIOD}|${PERIOD}([^.!?;\\d]{0,60}?)${EXCLUSIVITY}`, "giu");

const NUMBER_WORD = "un|une|deux|trois|quatre|cinq|six|sept|huit|neuf|dix|onze|douze|dix-huit|vingt-quatre|one|two|three|four|five|seven|eight|nine|ten|eleven|twelve";
const LENGTH = `(?:\\d+|${NUMBER_WORD})\\)?\\s*(?:\\(\\d+\\)\\s*)?(?:mois|semaines?|jours?|ans?|months?|weeks?|days?|years?)(?![a-zà-ÿ])`;
// La durée peut être donnée juste après : « du contrat (3 mois) », « du
// contrat, soit 6 mois », « du contrat de trois mois ».
const LENGTH_AFTER = new RegExp(`^s?\\s*[,(:–-]?\\s*(?:soit|c['’]est-à-dire|de|d['’]|i\\.e\\.|of)?\\s*${LENGTH}`, "iu");
// Écrite ailleurs dans l'offre pour la même exclusivité : « 3 mois
// d'exclusivité », « exclusivité : 3 mois ». Une durée de droits ou de paiement
// citée dans la même phrase n'est pas la sienne.
const LENGTH_OF_EXCLUSIVITY = new RegExp(
  `${LENGTH}\\s*(?:d['’]|of\\s+)exclusiv|exclusivit(?:(?!droits|pub|paiement|r[èe]glement|whitelisting|spark|usage|rights)[^.!?;,]){0,40}?(?<![a-zà-ÿ])${LENGTH}`,
  "iu",
);
const LENGTH_INSIDE = new RegExp(`(?<![a-zà-ÿ])${LENGTH}`, "iu");

export function exclusivityWithoutLength(offerText: string): boolean {
  const matches = [...offerText.matchAll(RELATIVE)];
  return (
    matches.length > 0 &&
    !LENGTH_OF_EXCLUSIVITY.test(offerText) &&
    matches.every((match) => !LENGTH_INSIDE.test(match[0]) && !LENGTH_AFTER.test(offerText.slice(match.index + match[0].length)))
  );
}

const DEDUCED_START = "L'offre lie l'exclusivité à la durée du contrat ou de la campagne, sans écrire de nombre de mois pour elle : ";

// Chemin 2 : le modèle a rendu une durée, le texte de l'offre n'en donne pas
// pour l'exclusivité. Le nombre retenu reste (il peut venir d'un « contrat de
// 6 mois » écrit plus haut), mais il est annoncé comme une déduction. Photo ou
// PDF : pas de texte de notre côté, rien à vérifier.
export function deducedExclusivityNote(deal: Deal, offerText: string | null): string | null {
  const months = deal.exclusivity.duration_months;
  if (!deal.exclusivity.present || months === null || offerText === null) return null;
  return exclusivityWithoutLength(offerText) ? `${DEDUCED_START}${formatNumber(months)} mois comptés.` : null;
}

export function isDeducedExclusivity(assumption: string): boolean {
  return assumption.startsWith(DEDUCED_START);
}

// La fin de l'exclusivité est à demander à la marque.
export function exclusivityEndUnknown(deal: Deal, assumptions: readonly string[]): boolean {
  return deal.exclusivity.present && (deal.exclusivity.duration_months === null || assumptions.some(isDeducedExclusivity));
}

// Ligne du chiffrage → ce qui est écrit dessous quand sa durée n'est pas celle
// de l'offre. Lu dans les hypothèses, donc valable aussi pour les analyses déjà
// enregistrées. Une ligne « à vie » n'est jamais concernée : le moteur n'écrit
// alors pas ces hypothèses.
const LINES: ReadonlyArray<{ line: RegExp; assumed: (assumption: string) => boolean }> = [
  { line: /^Exclusivité /, assumed: (a) => a === EXCLUSIVITY_DURATION_ASSUMPTION || isDeducedExclusivity(a) },
  { line: /^Droits pub /, assumed: (a) => a === PAID_ADS_DURATION_ASSUMPTION },
  { line: /^(?:Whitelisting|Spark Ads) /, assumed: (a) => a === MONTHLY_RIGHTS_DURATION_ASSUMPTION },
];

export const ASSUMED_DURATION_NOTE = "Durée supposée, pas écrite dans l'offre.";

export function assumedDuration(lineLabel: string, assumptions: readonly string[]): string | null {
  const rule = LINES.find(({ line }) => line.test(lineLabel));
  return rule && assumptions.some(rule.assumed) ? ASSUMED_DURATION_NOTE : null;
}
