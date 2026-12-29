import sampleExtraction from "@/lib/fixtures/sample-extraction.json";
import { composeAnalysis } from "@/lib/analysis/compose";
import { BAND_LABEL } from "@/lib/display";
import { extractionSchema } from "@/lib/llm/prompt";
import type { Analysis } from "@/lib/schema";

// LES HISTOIRES, ET D'OÙ VIENNENT LEURS CHIFFRES.
//
// Le format : une histoire en messages, lue à voix haute, sur un fond de jeu,
// où l'outil sert à répondre. Toutes les marques, créatrices et offres sont
// INVENTÉES, et chaque vidéo le dit à l'écran.
//
// Les écrans de l'outil sont de vraies captures de la page de résultat
// (app/dev/tournage). La fourchette et le verdict dits par la voix sortent du
// moteur ; un verdict qui ne serait plus celui du moteur arrête tout.

type Offre = { videos: number; propose: number; pub?: number | "vie"; repost?: number; exclusivite?: number; produit?: number };
type Bande = keyof typeof BAND_LABEL;

function analyser(offre: Offre): Analysis {
  const extraction = structuredClone(sampleExtraction) as unknown as ReturnType<typeof extractionSchema.parse>;
  const { deal } = extraction;
  deal.deliverables = [{ type: "video", platform: "tiktok", quantity: offre.videos, format: null }];
  deal.usage = {
    ...deal.usage,
    organic: offre.repost !== undefined,
    paid_ads: offre.pub !== undefined,
    perpetual: offre.pub === "vie",
    duration_months: typeof offre.pub === "number" ? offre.pub : (offre.repost ?? null),
  };
  deal.exclusivity = offre.exclusivite
    ? { ...deal.exclusivity, present: true, duration_months: offre.exclusivite, category: "maquillage" }
    : { ...deal.exclusivity, present: false, duration_months: null, category: null };
  deal.raw_footage = false;
  deal.ip_transfer = "none";
  deal.revisions = { count: null, unlimited: false };
  deal.payment = { ...deal.payment, amount_eur: offre.propose, terms_days: 30 };
  deal.in_kind_value_eur = offre.produit ?? null;
  return composeAnalysis(extractionSchema.parse(extraction), { tier: "starter" });
}

export type Resultat = { analyse: Analysis; bas: number; haut: number; verdict: string };

function resultat(offre: Offre, attendu: Bande): Resultat {
  const analyse = analyser(offre);
  const { total_low: bas, total_high: haut } = analyse.estimate;
  if (bas === null || haut === null) throw new Error("Offre sans fourchette : elle ne peut pas être filmée.");
  if (analyse.score?.band !== attendu) throw new Error(`Verdict attendu ${attendu}, moteur ${analyse.score?.band}.`);
  return { analyse, bas, haut, verdict: BAND_LABEL[attendu] };
}

// Ce que la voix dit se déduit de ce que l'écran écrit : pas de deuxième texte
// à tenir à jour. `pause` est le silence, en secondes, après la phrase.
export function dire(ecrit: string): string {
  return ecrit
    .replace(/\p{Extended_Pictographic}|\uFE0F/gu, "")
    .replace(/€/g, "euros")
    .replace(/%/g, "pour cent")
    .replace(/[«»]/g, "")
    .replace(/NegoScore/g, "Négoscore")
    .replace(/\s+/g, " ")
    .trim();
}

// Rien de ce qui va ensemble ne se coupe en fin de ligne : un nombre et ce qu'il
// compte, une ponctuation double, un emoji et le mot qu'il suit.
export function soude(texte: string): string {
  return texte.replace(/ (?=[€%:!?»]|\p{Extended_Pictographic})|(?<=[«\d]) /gu, "\u00a0");
}

// Le sous-titre des écrans de l'outil : la vidéo se comprend sans le son.
export function sousTitre(voix: string): string {
  return soude(
    voix
      .replace(/(\d)(\d{3})(?!\d)/g, "$1 $2")
      .replace(/ euros/g, " €")
      .replace(/Négoscore/g, "NegoScore")
      .replace(/\.$/, ""),
  );
}

export type Message = { qui: "marque" | "elle"; ecrit: string; pause?: number };
export type Ecran =
  | { ecran: "saisie"; texte: string; voix: string; pause?: number }
  // reperes : les mots de la voix qui font apparaître les deux cadres roses.
  | { ecran: "resultat"; resultat: Resultat; voix: string; reperes: { verdict: string; prix: string }; pause?: number };
export type Page = Message[] | Ecran;
export type Histoire = { id: string; titre: string; marque: string; avatar: string; graine: number; ciel: "jour" | "soir" | "nuit"; pages: Page[] };

const M = (ecrit: string, pause?: number): Message => ({ qui: "marque", ecrit, pause });
const E = (ecrit: string, pause?: number): Message => ({ qui: "elle", ecrit, pause });
const saisie = (texte: string, voix = "Je colle son message dans Négoscore."): Ecran => ({ ecran: "saisie", texte, voix });
const premier = (r: Resultat): Ecran => ({
  ecran: "resultat", resultat: r, pause: 0.75,
  voix: `${r.verdict}. Ça vaut entre ${r.bas} et ${r.haut} euros.`, reperes: { verdict: r.verdict, prix: String(r.bas) },
});
const second = (r: Resultat, voix: string, prix: string): Ecran => ({
  ecran: "resultat", resultat: r, pause: 0.55, voix: `${voix} : ${r.verdict.toLowerCase()}.`, reperes: { verdict: r.verdict.toLowerCase(), prix },
});

function mauvaiseConversation(): Histoire {
  const offre = resultat({ videos: 3, propose: 300, pub: "vie" }, "weak");
  const accord = resultat({ videos: 3, propose: 600, pub: 3 }, "good");
  return {
    id: "1-mauvaise-conversation", titre: "La marque s’est trompée de conversation 💀", marque: "Marque de skincare", avatar: "🧴", graine: 7, ciel: "jour",
    pages: [
      [M("Elle va accepter 300 €. Elles acceptent toutes 😂", 0.35), E("Pardon ?"), M("Oups. C'était pas pour toi."), E("Ça parlait de moi, là ?")],
      [M("Non non. Bref ! On te propose 3 vidéos TikTok pour 300 €. On garde les droits pub à vie 😊"), E("À vie ?"), M("C'est standard. Tout le monde signe."), E("Ok. Deux secondes.")],
      saisie("On te propose 3 vidéos TikTok pour 300 €. On garde les droits pub à vie."),
      premier(offre),
      [E(`3 vidéos plus la pub à vie, c'est ${offre.bas} € minimum. Toi, t'en proposes 300.`), M("Mais t'as trouvé ça où ?"), E("C'est pas la question 😌"), M("On a pas ce budget."), E("Alors on enlève le « à vie ». 3 mois de pub, 600 €.")],
      [M("400.", 0.1), E("600.", 0.15), M("500 ?", 0.1), E("600.", 0.7), M("Bon. Ok pour 600. Mais tu le dis à personne.", 0.35)],
      second(accord, "Je revérifie. 600 euros, 3 mois de pub", "600"),
      [E("Envoie le contrat 🙂", 0.8), M("Elle a NegoScore. On est cuits 😭", 0.4), E("Ça non plus, c'était pas pour moi ?", 0.55), M("Non.")],
    ],
  };
}

// La même histoire en une trentaine de secondes, pour comparer les durées.
function mauvaiseConversationCourte(): Histoire {
  const longue = mauvaiseConversation();
  const offre = resultat({ videos: 3, propose: 300, pub: "vie" }, "weak");
  return {
    ...longue, id: "1-mauvaise-conversation-courte",
    pages: [
      longue.pages[0],
      [M("Non non. Bref ! 3 vidéos, 300 €, droits pub à vie 😊"), E("Deux secondes.")],
      { ...premier(offre), pause: 0.5 },
      [E(`C'est ${offre.bas} € minimum.`), M("On a pas ce budget."), E("Alors 3 mois de pub, pas à vie. 600 €."), M("Bon. Ok.", 0.6)],
      [M("Elle a NegoScore. On est cuits 😭", 0.4), E("Ça non plus, c'était pas pour moi ?", 0.55), M("Non.")],
    ],
  };
}

function payeeEnVisibilite(): Histoire {
  const offre = resultat({ videos: 2, propose: 0, repost: 3, produit: 45 }, "bad");
  const accord = resultat({ videos: 2, propose: 200, repost: 3, produit: 45 }, "fair");
  return {
    id: "2-payee-en-visibilite", titre: "Quoi répondre à « on te paye en visibilité » 💀", marque: "Marque de bougies", avatar: "🕯️", graine: 31, ciel: "soir",
    pages: [
      [M("On a pas de budget. Mais on te paye en visibilité 😊", 0.35), E("Super. Mon propriétaire prend la visibilité ?"), M("On a une énorme communauté."), E("T'as 212 abonnés.", 0.45), M("213, tu viens de t'abonner 😊")],
      [E("C'est quoi, l'offre ?"), M("2 vidéos TikTok, et on t'offre une bougie à 45 €. On reposte pendant 3 mois."), E("Ok. Deux secondes.")],
      saisie("2 vidéos TikTok, et on t'offre une bougie à 45 €. On reposte pendant 3 mois."),
      premier(offre),
      [E(`2 vidéos, c'est ${offre.bas} € minimum. Ta bougie, c'est 45.`), M("Et si on t'en met deux ?"), E("Deux quoi ?", 0.2), M("Deux bougies 😊", 0.5), E(`${offre.bas} €.`)],
      [M("Trois bougies ?", 0.15), E(`${offre.bas} €.`, 0.6), M(`Bon. Ok pour ${offre.bas} €. Du coup je garde la bougie ?`), E("La bougie aussi 😌", 0.35)],
      second(accord, "Je revérifie. 200 euros, plus la bougie", "200"),
      [E("Envoie le contrat 🙂", 0.6), M("Tu restes abonnée, hein ?", 0.7), M("Allô ?", 0.7), M("On est repassés à 212 😭")],
    ],
  };
}

function maTeteDansUnePub(): Histoire {
  const offre = resultat({ videos: 1, propose: 120, pub: 6 }, "weak");
  const accord = resultat({ videos: 1, propose: 300, pub: 6 }, "good");
  return {
    id: "3-ma-tete-dans-une-pub", titre: "Sa vidéo tourne en pub. Personne ne lui a dit 💀", marque: "Marque de gourdes", avatar: "🥤", graine: 58, ciel: "nuit",
    pages: [
      [E("Pourquoi ma mère vient de voir ma tête dans une pub ?", 0.35), M("Quelle pub ?"), E("La vôtre.", 0.5), M("Ah. Cette pub 😅")],
      [E("On avait dit 1 vidéo à 120 €. Et zéro pub."), M("C'est presque pareil, non ?"), E("Elle tourne depuis quand ?"), M("6 mois. Mais elle est bloquée depuis ce matin, on sait pas pourquoi."), E("Ok. Deux secondes.")],
      saisie("1 vidéo TikTok pour 120 €, avec 6 mois de pub.", "Je mets la vraie offre dans Négoscore."),
      premier(offre),
      [E(`Avec 6 mois de pub, ça peut monter à ${offre.haut} €. Vous m'en avez payé 120.`), M("On peut te faire un code promo ?", 0.4), E("Un code promo."), M("Moins 10 % 😊", 0.5), E("Il manque 180 €.")],
      [M("50 ?", 0.1), E("180.", 0.15), M("100 ?", 0.1), E("180.", 0.7), M("Bon. 180 €, et on n'en parle plus.", 0.35)],
      second(accord, "Je revérifie. 300 euros en tout", "300"),
      [M("C'est envoyé. Et ta mère, elle a aimé la pub ?", 0.4), E("Elle l'a signalée 😌", 0.9), M("Attends. C'était elle ?!")],
    ],
  };
}

function laPageSept(): Histoire {
  const offre = resultat({ videos: 2, propose: 250, pub: 3, exclusivite: 12 }, "weak");
  const accord = resultat({ videos: 2, propose: 400, pub: 3 }, "good");
  return {
    id: "4-la-page-sept", titre: "Ils avaient caché ça page 7 du contrat 💀", marque: "Marque de maquillage", avatar: "💄", graine: 93, ciel: "jour",
    pages: [
      [E("C'est quoi, la page 7 ?", 0.35), M("Quelle page 7 ?"), E("« Aucune autre marque de maquillage pendant 12 mois. »", 0.5), M("Ah. D'habitude personne la lit 😅")],
      [E("Redis-moi l'offre complète ?"), M("2 vidéos TikTok, 3 mois de pub, 250 €. Et 12 mois d'exclusivité."), E("Ok. Deux secondes.")],
      saisie("2 vidéos TikTok, 3 mois de pub, 250 €. Et 12 mois d'exclusivité."),
      premier(offre),
      [E("Ton exclusivité, elle se paye. Avec, c'est 800 €. Sans, c'est 400."), M("800 ?!"), E("Un an sans les autres marques, oui."), M("Et si on la met page 12 ?", 0.45), E("Je lis aussi la page 12 😌")],
      [M("Bon. On l'enlève. 400 €, sans exclusivité.", 0.35)],
      second(accord, "Je revérifie. 400 euros, sans exclusivité", "400"),
      [E("Renvoie le contrat 🙂", 0.6), M("Voilà ! Tu peux signer les yeux fermés 😊", 0.6), E("C'est quoi, la page 9 ?", 0.9), M("Oh non 😭")],
    ],
  };
}

function sousLaDouche(): Histoire {
  const fin = resultat({ videos: 2, propose: 400, pub: 3 }, "good");
  const debut = resultat({ videos: 2, propose: 200, pub: 3 }, "weak");
  return {
    id: "5-sous-la-douche", titre: "Elle n’a rien répondu. Le prix a doublé 💀", marque: "Marque de bijoux", avatar: "💍", graine: 124, ciel: "soir",
    pages: [
      [M("2 vidéos TikTok, 3 mois de pub, 200 €. T'as 10 minutes pour dire oui.", 0.6), M("Allô ?", 0.6), M("Ok, 250 €.", 0.7), M("Tu boudes ?")],
      [M("300 €. Ma cheffe me regarde 😭", 0.6), M("350 !", 0.6), M("Bon. 400 €. C'est mon dernier prix.", 0.7), M("Mais dis quelque chose !")],
      [E("Pardon, j'étais sous la douche 🚿", 0.8), M("Sous la douche ?"), E("Bouge pas, je regarde ton offre.")],
      saisie("2 vidéos TikTok, 3 mois de pub, 400 €."),
      premier(fin),
      { ...second(debut, "Et à 200 euros, au début", "200"), pause: 0.7 },
      [E("400 €, ça me va 😌"), M("Ouf. Tu signes maintenant ?"), E("Demain. Là, je retourne sous la douche 🚿", 0.9), M("450 !")],
    ],
  };
}

function lAutreCreatrice(): Histoire {
  const offre = resultat({ videos: 2, propose: 150, pub: 6 }, "weak");
  const accord = resultat({ videos: 2, propose: 500, pub: 6 }, "good");
  return {
    id: "6-l-autre-creatrice", titre: "La marque a cité la mauvaise copine 💀", marque: "Marque de thé", avatar: "🍵", graine: 177, ciel: "nuit",
    pages: [
      [M("Une autre créatrice nous fait ça pour 150 € 🙄", 0.35), E("Ah bon ? Qui ?"), M("Léa. Très pro, elle.", 0.4), E("Léa est à côté de moi 😌", 0.5), M("Quelle Léa ?")],
      [E("Celle à qui vous avez proposé 500 €.", 0.5), M("Ah. Cette Léa."), E("Redis-moi l'offre ?"), M("2 vidéos TikTok, 6 mois de pub, 150 €."), E("Ok. Deux secondes.")],
      saisie("2 vidéos TikTok, 6 mois de pub, 150 €."),
      premier(offre),
      [E(`Même le minimum, c'est ${offre.bas} €. Et Léa a 500.`), M("Elle négocie mieux que toi 😅"), E("Elle vient de me montrer comment."), M(`${offre.bas} alors ?`), E("500. Comme Léa.")],
      [M("400.", 0.1), E("Léa dit 500.", 0.7), M("Bon. 500 €.", 0.35)],
      second(accord, "Je revérifie. 500 euros, 6 mois de pub", "500"),
      [M("Mais le dis pas à Inès. Elle a eu 200.", 0.5), E("Inès est là aussi 👋", 0.8), M("Mais vous êtes combien ?!")],
    ],
  };
}

export const HISTOIRES: Array<() => Histoire> = [mauvaiseConversation, mauvaiseConversationCourte, payeeEnVisibilite, maTeteDansUnePub, laPageSept, sousLaDouche, lAutreCreatrice];
