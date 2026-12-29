import type { Analysis } from "@/lib/schema";

// Évaluabilité d'une offre : peut-on lui donner un verdict ?
// Décidée uniquement à partir des champs extraits du deal, jamais d'un
// jugement du modèle. input_quality.missing_critical sert à afficher ce qui
// manque, il ne décide jamais de l'état.
//
//   complete       périmètre, prix et conditions connus → score et estimation habituels
//   terms_unknown  périmètre et prix connus, conditions inconnues
//                  → estimation comparée au montant proposé, aucun verdict
//   usage_unknown  contenus et prix connus, rien sur ce que la marque en fera
//                  → création chiffrée et prix par usage, aucun verdict (#217)
//   unpriced       périmètre connu, prix inconnu → estimation indicative, aucun verdict
//   incomplete     le reste : périmètre inconnu  → ni score ni estimation
//
// Le score ne pénalise que ce qui est écrit. Sans montant, il retombe vers 50,
// « Deal correct » : d'où « unpriced ». Sans conditions, aucune pénalité ne
// peut se déclencher et un prix aligné suffit à « Excellent deal » : d'où
// « terms_unknown ». Dans les deux cas, l'absence d'information serait lue
// comme une absence de risque.

type Deal = Analysis["deal"];
export type Evaluability = Analysis["evaluability"];

// Périmètre connu : on sait ce qui est livré et ce que la marque en fera.
// Un livrable dont la quantité n'est pas précisée (quantity null) COMPTE comme
// connu : son type, sa plateforme et l'usage qui en sera fait disent ce qui est
// demandé ; le nombre ne change que le montant, pas la nature du travail. Le
// moteur chiffre alors un contenu par type et l'écrit dans ses hypothèses, et
// le nombre est ajouté à ce qui manque. Le traiter comme un livrable absent
// ferait tomber en « incomplete » (sans fourchette ni score) le DM le plus
// courant, « quelques vidéos avec droits pub, 500 € ». Limite assumée : la
// fourchette est alors un plancher (un seul contenu), le score peut donc être
// généreux avec une offre qui en demandera plusieurs.
export function scopeKnown(deal: Deal): boolean {
  const { usage } = deal;
  return (
    deal.deliverables.length > 0 &&
    (usage.organic || usage.paid_ads || usage.whitelisting || usage.spark_ads || usage.perpetual)
  );
}

// Mission #217 — « 2 TikToks, 300 € ça te va ? » : on sait ce qui est à
// produire et ce que la marque paie, pas ce qu'elle en fera. La création se
// chiffre ; le verdict, non : la même offre va de « Bon deal » à « Deal faible »
// selon la réponse. Aucun usage n'est supposé (décision 20).
function onlyUsageMissing(deal: Deal): boolean {
  return deal.deliverables.length > 0 && priceKnown(deal) && !scopeKnown(deal);
}

// Prix connu : un montant ou une valeur de produits offerts est écrit.
export function priceKnown(deal: Deal): boolean {
  return deal.payment.amount_eur !== null || deal.in_kind_value_eur !== null;
}

// Conditions : ce qui fait qu'un même prix est un bon ou un mauvais échange.
// Un élément est connu quand l'offre l'écrit, y compris sans limite (usage à
// vie, révisions illimitées).
export const TERM_KEYS = ["duration", "territory", "payment_terms", "exclusivity", "ip_transfer", "revisions"] as const;
export type TermKey = (typeof TERM_KEYS)[number];

// Seuil choisi avant tout relevé : un seul élément ne suffit pas à juger un
// échange, les six seraient trop exigeants pour un DM ordinaire.
export const MIN_KNOWN_TERMS = 2;

function termKnown(deal: Deal, key: TermKey): boolean {
  switch (key) {
    case "duration":
      return deal.usage.duration_months !== null || deal.usage.perpetual;
    case "territory":
      return deal.usage.territory !== null;
    case "payment_terms":
      return deal.payment.terms_days !== null;
    case "exclusivity":
      return deal.exclusivity.present;
    case "ip_transfer":
      // Une cession totale est une clause lourde et explicite : elle compte.
      // « Licence » ne compte que si l'on sait ce qu'elle couvre (durée ou
      // territoire) : le modèle la coche dès que la marque réutilise le contenu,
      // seule elle ne dit donc rien des conditions.
      if (deal.ip_transfer === "full_assignment") return true;
      if (deal.ip_transfer !== "license") return false;
      return deal.usage.duration_months !== null || deal.usage.perpetual || deal.usage.territory !== null;
    case "revisions":
      return deal.revisions.count !== null || deal.revisions.unlimited;
  }
}

export function knownTerms(deal: Deal): TermKey[] {
  return TERM_KEYS.filter((key) => termKnown(deal, key));
}

export function missingTermKeys(deal: Deal): TermKey[] {
  return TERM_KEYS.filter((key) => !termKnown(deal, key));
}

export function termsKnown(deal: Deal): boolean {
  return knownTerms(deal).length >= MIN_KNOWN_TERMS;
}

export function evaluability(deal: Deal): Evaluability {
  if (onlyUsageMissing(deal)) return "usage_unknown";
  if (!scopeKnown(deal)) return "incomplete";
  if (!priceKnown(deal)) return "unpriced";
  return termsKnown(deal) ? "complete" : "terms_unknown";
}

// États dont le message est écrit par le moteur, pas par le modèle : il demande
// ce qui manque et ne cite aucun prix. Rien à compléter, à réécrire ni à
// recalculer dedans.
export function messageFromEngine(state: Evaluability): boolean {
  return state === "incomplete" || state === "usage_unknown" || state === "terms_unknown";
}

// États qui ouvrent la relance gratuite (lib/analysis/retry.ts, CGV). Une offre
// sans usage l'ouvrait déjà quand elle ressortait « incomplete » : mieux la
// chiffrer ne la retire pas (mission #217).
export function opensRetry(state: string | null): boolean {
  return state === "incomplete" || state === "usage_unknown";
}

// Manques déterministes du périmètre et du prix, dans l'ordre du deal.
export type MissingKey = "deliverables" | "quantity" | "usage" | "price";

export function missingKeys(deal: Deal): MissingKey[] {
  const { usage } = deal;
  const keys: MissingKey[] = [];
  if (deal.deliverables.length === 0) keys.push("deliverables");
  else if (deal.deliverables.some((d) => d.quantity === null)) keys.push("quantity");
  if (!(usage.organic || usage.paid_ads || usage.whitelisting || usage.spark_ads || usage.perpetual)) keys.push("usage");
  if (!priceKnown(deal)) keys.push("price");
  return keys;
}

const MISSING_LABEL: Record<MissingKey, string> = {
  deliverables: "Les contenus attendus : combien, de quel type, sur quelles plateformes",
  quantity: "Le nombre de contenus attendus",
  usage: "Les droits d'utilisation : ce que la marque fera des contenus et pendant combien de temps",
  price: "La rémunération proposée",
};

// Mots qui indiquent que le modèle a déjà signalé ce manque, pour ne pas le
// répéter avec d'autres mots. Sert uniquement à l'affichage de la liste.
const MISSING_HINT: Record<MissingKey, RegExp> = {
  deliverables: /livrable|contenu|vid[ée]o|photo|story|stories|format|nombre de/i,
  quantity: /nombre de|combien|quantit/i,
  usage: /droit|usage|utilisation|diffusion|licence|pub/i,
  price: /r[ée]mun[ée]ration|budget|prix|montant|tarif|paiement|cachet|€/i,
};

const TERM_LABEL: Record<TermKey, string> = {
  duration: "La durée d'utilisation des contenus",
  territory: "Le territoire de diffusion",
  payment_terms: "Le délai de paiement",
  exclusivity: "L'existence ou non d'une exclusivité",
  ip_transfer: "Qui détient les droits sur les contenus : licence ou cession",
  revisions: "Le nombre de révisions prévues",
};

const TERM_HINT: Record<TermKey, RegExp> = {
  duration: /dur[ée]e|combien de temps|p[ée]riode/i,
  territory: /territoire|pays|zone|g[ée]ograph/i,
  payment_terms: /paiement|r[èe]glement|facturation/i,
  exclusivity: /exclusivit/i,
  ip_transfer: /propri[ée]t|cession|licence|droits? d'auteur/i,
  revisions: /r[ée]vision|retours?\b|modification/i,
};

export const MAX_MISSING_ITEMS = 4;

// Rang d'importance d'un manque, du plus au moins important : rémunération,
// droits d'usage et durée, exclusivité, délai de paiement, puis le reste.
// Les contenus attendus sont rangés avec les droits d'usage : sans eux, le
// périmètre de l'offre n'est pas connu.
const PRIORITY = { price: 0, usage: 1, exclusivity: 2, payment_terms: 3, other: 4 } as const;

const MISSING_RANK: Record<MissingKey, number> = {
  price: PRIORITY.price,
  usage: PRIORITY.usage,
  deliverables: PRIORITY.usage,
  quantity: PRIORITY.usage,
};

const TERM_RANK: Record<TermKey, number> = {
  duration: PRIORITY.usage,
  ip_transfer: PRIORITY.usage,
  exclusivity: PRIORITY.exclusivity,
  payment_terms: PRIORITY.payment_terms,
  territory: PRIORITY.other,
  revisions: PRIORITY.other,
};

// Rang d'un élément écrit librement par le modèle, lu dans ses mots. Le délai
// de paiement est testé avant la rémunération : « modalités de paiement » ne
// parle pas du montant.
function modelItemRank(item: string): number {
  if (/exclusivit/i.test(item)) return PRIORITY.exclusivity;
  if (/(d[ée]lai|modalit[ée]s|conditions?|date).{0,20}(paiement|r[èe]glement)|facturation/i.test(item)) {
    return PRIORITY.payment_terms;
  }
  if (/r[ée]mun[ée]ration|budget|prix|montant|tarif|cachet|€|paiement/i.test(item)) return PRIORITY.price;
  if (/droit|usage|utilisation|dur[ée]e|licence|cession|diffusion|livrable|contenus? attendus?/i.test(item)) return PRIORITY.usage;
  return PRIORITY.other;
}

// Liste affichée quand l'offre n'est pas évaluable : ce que le modèle a relevé
// et les manques déterministes qu'il n'a pas signalés (conditions inconnues :
// les conditions ; sinon le périmètre et le prix). Au plus quatre éléments,
// les plus importants d'abord ; à importance égale, ceux du modèle d'abord.
export function missingInformation(analysis: Pick<Analysis, "deal" | "input_quality" | "evaluability">): string[] {
  const fromModel = analysis.input_quality.missing_critical.map((item) => item.trim()).filter(Boolean);
  const notFlagged = (hint: RegExp) => !fromModel.some((item) => hint.test(item));
  const added =
    analysis.evaluability === "terms_unknown"
      ? missingTermKeys(analysis.deal)
          .filter((key) => notFlagged(TERM_HINT[key]))
          .map((key) => ({ label: TERM_LABEL[key], rank: TERM_RANK[key] }))
      : missingKeys(analysis.deal)
          .filter((key) => notFlagged(MISSING_HINT[key]))
          .map((key) => ({ label: MISSING_LABEL[key], rank: MISSING_RANK[key] }));
  const candidates = [
    ...fromModel.map((label) => ({ label, rank: modelItemRank(label), source: 0 })),
    ...added.map((item) => ({ ...item, source: 1 })),
  ];
  // Tri stable : l'ordre d'origine départage le reste.
  return candidates
    .sort((a, b) => a.rank - b.rank || a.source - b.source)
    .slice(0, MAX_MISSING_ITEMS)
    .map((item) => item.label);
}

const REQUEST_ITEM: Record<Analysis["language"], Record<MissingKey, string>> = {
  fr: {
    deliverables: "Quels contenus attendez-vous (nombre, format et plateformes) ?",
    quantity: "Combien de contenus attendez-vous ?",
    usage: "Comment utiliserez-vous les contenus (publication, publicité, durée) ?",
    price: "Quel budget prévoyez-vous pour cette collaboration ?",
  },
  en: {
    deliverables: "What content do you expect (number, format and platforms)?",
    quantity: "How many pieces of content do you expect?",
    usage: "How will you use the content (posting, paid ads, duration)?",
    price: "What budget do you have in mind for this collaboration?",
  },
};

const TERM_REQUEST: Record<Analysis["language"], Record<TermKey, string>> = {
  fr: {
    duration: "Pendant combien de temps utiliserez-vous les contenus ?",
    territory: "Dans quels pays ou zones diffuserez-vous les contenus ?",
    payment_terms: "Quel est le délai de paiement ?",
    exclusivity: "Une exclusivité est-elle prévue, et pour combien de temps ?",
    ip_transfer: "Souhaitez-vous une licence d'utilisation ou une cession des droits ?",
    revisions: "Combien de révisions sont prévues ?",
  },
  en: {
    duration: "How long will you use the content?",
    territory: "In which countries or regions will you use the content?",
    payment_terms: "What are the payment terms?",
    exclusivity: "Is there any exclusivity, and for how long?",
    ip_transfer: "Do you need a usage licence or a transfer of rights?",
    revisions: "How many revision rounds are included?",
  },
};

function requestMessage(language: Analysis["language"], items: string[], intro: { fr: string; en: string }): string {
  const lines = items.map((item) => `- ${item}`);
  if (language === "en") {
    return ["Hello,", "", intro.en, ...lines, "", "With these details, I will get back to you quickly.", "", "Best regards,"].join("\n");
  }
  return ["Bonjour,", "", intro.fr, ...lines, "", "Avec ces éléments, je vous réponds rapidement.", "", "Belle journée,"].join("\n");
}

// Une offre courte ne dit pas qui produit quoi. Ces questions ne dépendent que
// des champs absents, jamais du prix proposé ou du verdict. « raw_footage =
// false » seul ne prouve pas que la marque a exclu les fichiers bruts : le
// drapeau historique confondait silence et refus explicite.
//
// askExclusivityEnd (mission #218) : une exclusivité demandée sans nombre de
// mois. L'écran dit qu'on en a supposé un, le message demande le vrai.
export function missingBriefQuestions(
  deal: Deal,
  language: Analysis["language"],
  includeKnownTermQuestions = true,
  askExclusivityEnd = false,
): string[] {
  const fr = language === "fr";
  const questions: string[] = [];
  if (askExclusivityEnd) {
    questions.push(fr ? "À quelle date l'exclusivité prend-elle fin ?" : "On what date does the exclusivity end?");
  }
  if (deal.script_by == null) questions.push(fr ? "Qui écrit le script ?" : "Who writes the script?");
  if (deal.editing_by == null) questions.push(fr ? "Qui fait le montage ?" : "Who edits the video?");
  if (!deal.raw_footage && deal.raw_footage_clarified !== true) {
    questions.push(fr ? "Les rushs bruts doivent-ils être fournis, et par qui ?" : "Do you need the raw footage, and who supplies it?");
  }
  if (includeKnownTermQuestions && deal.revisions.count === null && !deal.revisions.unlimited) {
    questions.push(fr ? "Combien de révisions sont prévues ?" : "How many revision rounds are included?");
  }
  if (deal.deadlines.length === 0) questions.push(fr ? "Quelle est la date de livraison attendue ?" : "What is the delivery deadline?");
  if (includeKnownTermQuestions && deal.payment.terms_days === null && deal.payment.schedule === null) {
    questions.push(fr ? "Quel est le délai de paiement ?" : "What is the payment deadline?");
  }
  return questions;
}

// Le message du modèle parle déjà de la durée de l'exclusivité : la question
// ferait doublon.
const EXCLUSIVITY_LENGTH_RAISED =
  /(?:exclusivit[ée]|exclusivity)[^.!?]{0,80}(?:dur[ée]e|combien|date|limit|mois|months?|how long|duration)|(?:dur[ée]e|combien|date|limit|mois|months?|how long|duration)[^.!?]{0,60}(?:exclusivit[ée]|exclusivity)/iu;

export function addMissingBriefQuestions(
  message: string,
  deal: Deal,
  language: Analysis["language"],
  askExclusivityEnd = false,
): string {
  const questions = missingBriefQuestions(deal, language, true, askExclusivityEnd && !EXCLUSIVITY_LENGTH_RAISED.test(message));
  if (questions.length === 0) return message;
  const informal = /(?<!\p{L})(?:tu|te|ton|ta|tes)(?!\p{L})/iu.test(message);
  const intro = language === "en"
    ? "To clarify the scope, could you also tell me:"
    : informal
      ? "Pour préciser le périmètre, peux-tu aussi me dire :"
      : "Pour préciser le périmètre, pourriez-vous aussi me dire :";
  return `${message.trim()} ${intro} ${questions.join(" ")}`;
}

// Message pour une offre incomplète : aucun tarif, seulement les questions
// nécessaires pour pouvoir chiffrer.
export function incompleteRequestMessage(deal: Deal, language: Analysis["language"], askExclusivityEnd = false): string {
  return requestMessage(
    language,
    [...missingKeys(deal).map((key) => REQUEST_ITEM[language][key]), ...missingBriefQuestions(deal, language, true, askExclusivityEnd)],
    {
      fr: "Merci pour votre message, cette collaboration m'intéresse. Avant de vous faire une proposition, pourriez-vous me préciser :",
      en: "Thank you for your message, I would be happy to discuss this collaboration. Before I send you a proposal, could you tell me:",
    },
  );
}

// Message pour une offre aux conditions inconnues : aucun tarif, on demande
// les conditions avant de pouvoir s'engager.
export function termsRequestMessage(deal: Deal, language: Analysis["language"], askExclusivityEnd = false): string {
  return requestMessage(
    language,
    [
      ...missingTermKeys(deal)
        .filter((key) => key !== "payment_terms" || deal.payment.schedule === null)
        .map((key) => TERM_REQUEST[language][key]),
      ...missingBriefQuestions(deal, language, false, askExclusivityEnd),
    ],
    {
      fr: "Merci pour votre proposition, elle m'intéresse. Avant de confirmer, pourriez-vous me préciser les conditions de la collaboration :",
      en: "Thank you for your offer, I am interested. Before confirming, could you specify the terms of the collaboration:",
    },
  );
}
