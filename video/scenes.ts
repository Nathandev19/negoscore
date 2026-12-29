import sampleExtraction from "@/lib/fixtures/sample-extraction.json";
import { composeAnalysis } from "@/lib/analysis/compose";
import { BAND_LABEL } from "@/lib/display";
import { extractionSchema } from "@/lib/llm/prompt";
import { formatEur } from "@/lib/money";
import { CURRENT_RATE_TABLE } from "@/lib/rates/tables";

// LES VIDÉOS, ET D'OÙ VIENNENT LEURS CHIFFRES.
//
// Toutes les offres sont INVENTÉES, et chaque vidéo le dit à l'écran. Tous les
// montants estimés sortent du moteur du produit, appelé ici : si la table de
// tarifs change, les vidéos et la voix changent avec elle. Aucune fourchette
// n'est écrite à la main (tests/video-chiffres.test.ts).

type Extraction = ReturnType<typeof extractionSchema.parse>;
type Deal = Extraction["deal"];
type Bande = keyof typeof BAND_LABEL;

type Offre = {
  videos: number;
  propose?: number;
  produits?: number;
  pub?: number | "vie";
  repost?: number;
  exclusivite?: number;
  rushs?: boolean;
  paiement?: number;
};

function chiffrer(offre: Offre) {
  const extraction = structuredClone(sampleExtraction) as unknown as { deal: Deal };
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
    ? { present: true, duration_months: offre.exclusivite, category: "beauté" }
    : { present: false, duration_months: null, category: null };
  deal.raw_footage = offre.rushs ?? false;
  deal.ip_transfer = "none";
  deal.revisions = { count: null, unlimited: false };
  deal.payment = { ...deal.payment, amount_eur: offre.propose ?? null, terms_days: offre.paiement ?? null };
  deal.in_kind_value_eur = offre.produits ?? null;

  const analyse = composeAnalysis(extractionSchema.parse(extraction), { tier: "starter" });
  const { total_low: bas, total_high: haut, lines } = analyse.estimate;
  if (bas === null || haut === null) throw new Error("Offre sans fourchette : elle ne peut pas être filmée.");
  return { bas, haut, lignes: lines, bande: (analyse.score?.band ?? null) as Bande | null };
}

// Une bande annoncée par le texte doit être celle du moteur : sinon le rendu
// s'arrête, plutôt que de publier un verdict que le produit ne donnerait pas.
function verdict(resultat: ReturnType<typeof chiffrer>, attendu: Bande): { bande: Bande; libelle: string } {
  if (resultat.bande !== attendu) throw new Error(`Verdict attendu ${attendu}, moteur ${resultat.bande}.`);
  return { bande: attendu, libelle: BAND_LABEL[attendu] };
}

const eur = (n: number) => formatEur(n).replace(/\u202f/g, "\u00a0");
const plage = (r: { bas: number; haut: number }) => `${eur(r.bas).replace(/\s*€/, "")} à ${eur(r.haut)}`;
const dit = (r: { bas: number; haut: number }) => `${r.bas} à ${r.haut}`;
const pct = (x: number) => Math.round(x * 100);

// a("pop", "@480") : l'élément entre quand la voix prononce « 480 ». Un nombre
// est un délai en secondes depuis le début de la scène.
const DUREE = { monte: 0.4, pop: 0.35, tampon: 0.3, fondu: 0.3, largeur: 0.7, hauteur: 0.7, surligne: 0.5, tape: 1.2, compte: 0.6, rebours: 5, anneau: 5 };
type Effet = keyof typeof DUREE;
type Son = "bulle" | "tic" | "coup" | "cloche" | "souffle";
function a(effet: Effet, quand: string | number, son?: Son, duree = DUREE[effet]): string {
  return `data-a="${effet} ${quand} ${duree}"${son ? ` data-son="${son}"` : ""}`;
}

type Scene = { fond: "bleu" | "creme" | "encre"; voix: string; pause?: number; html: string };
export type Video = { id: string; mention: string; scenes: Scene[] };

const dm = (texte: string, quand?: string) =>
  `<div class="dm" ${quand ?? ""}><div class="avatar">M</div><div class="bulle">${texte}</div></div>`;

function fourchette(r: { bas: number; haut: number }, propose: number, max: number, quandZone: string, quandCurseur: string): string {
  const x = (n: number) => `${(n / max) * 100}%`;
  return `<div class="plage"><div class="rail"></div>
    <div class="zone" style="left:${x(r.bas)};width:${x(r.haut - r.bas)}" ${a("largeur", quandZone, "souffle")}></div>
    <div class="borne" style="left:${x(r.bas)}">${eur(r.bas)}</div><div class="borne" style="left:${x(r.haut)}">${eur(r.haut)}</div>
    <div ${a("fondu", quandCurseur, "bulle")}><div class="curseur" style="left:${x(propose)}"></div><div class="etiquette" style="left:${x(propose)}">${eur(propose)}</div></div></div>`;
}

const ADRESSE_DITE = "Négoscore point F R";
function fin(accroche: string, voix: string): Scene {
  return {
    fond: "bleu",
    voix,
    pause: 0.9,
    html: `<div class="titre">${accroche}</div>
      <div class="adresse" ${a("pop", 0.5, "cloche")}>negoscore.fr</div>
      <div class="petit" ${a("monte", 0.9)}>Première négociation gratuite, sans compte.</div>`,
  };
}

const NIVEAU = "Offre inventée · niveau « Je débute »";

function cinqCentsOuTroisCentVingt(): Video {
  const A: Offre = { videos: 2, propose: 500, pub: 12, exclusivite: 6, paiement: 30 };
  const B: Offre = { videos: 2, propose: 320, repost: 3, paiement: 30 };
  const [a1, b1] = [chiffrer(A), chiffrer(B)];
  const [va, vb] = [verdict(a1, "fair"), verdict(b1, "excellent")];
  const cartes = (sa: string, sb: string) => `<div class="duo">
    <div class="carte"><div class="lettre">A</div><div class="prix">500&nbsp;€</div>${sa}</div>
    <div class="carte"><div class="lettre">B</div><div class="prix">320&nbsp;€</div>${sb}</div></div>`;
  return {
    id: "1-500-ou-320",
    mention: "Offres inventées · niveau « Je débute »",
    scenes: [
      {
        fond: "bleu",
        voix: "500 euros, ou 320 euros ? Deux marques, deux TikToks chacune. Tu prends laquelle ?",
        html: `<div class="gros">Tu prends<br>laquelle&nbsp;?</div>${cartes("<ul><li>2 TikToks</li></ul>", "<ul><li>2 TikToks</li></ul>")}`,
      },
      {
        fond: "bleu",
        voix: "La première veut 12 mois de pub, et 6 mois d'exclusivité. La deuxième reposte 3 mois, c'est tout.",
        html: `<div class="gros">Regarde<br>les droits</div>${cartes(
          `<ul><li>2 TikToks</li><li ${a("monte", "@12 mois", "bulle")}>12 mois de pub</li><li ${a("monte", "@6 mois", "bulle")}>Exclusivité 6 mois</li></ul>`,
          `<ul><li>2 TikToks</li><li ${a("monte", "@reposte", "bulle")}>Repost 3 mois</li></ul>`,
        )}`,
      },
      {
        fond: "creme",
        voix: `Quand tu débutes, ce que demande la première vaut ${dit(a1)} euros. À 500, t'es tout en bas.`,
        html: `<div class="titre">Ce que demande A vaut <span class="surligne" ${a("surligne", `@${a1.bas}`)}>${plage(a1)}</span></div>${fourchette(a1, 500, 1000, `@${a1.bas}`, "@À 500")}
          <div class="moyen" ${a("monte", "@tout en bas")}>Tout en bas.</div>`,
      },
      {
        fond: "creme",
        voix: `Ce que demande la deuxième vaut ${dit(b1)} euros. À 320, t'es dans le haut.`,
        html: `<div class="titre">Ce que demande B vaut <span class="surligne" ${a("surligne", `@${b1.bas}`)}>${plage(b1)}</span></div>${fourchette(b1, 320, 450, `@${b1.bas}`, "@À 320")}
          <div class="moyen" ${a("monte", "@dans le haut")}>Dans le haut.</div>`,
      },
      {
        fond: "encre",
        voix: "Donc 500 euros : deal correct, à négocier. Et 320 euros : excellent deal.",
        pause: 0.3,
        html: `<div class="gros">500&nbsp;€</div><div class="pastille ${va.bande}" ${a("tampon", "@deal correct", "coup")}>${va.libelle}</div>
          <div class="gros" style="margin-top:50px" ${a("monte", "@Et 320")}>320&nbsp;€</div><div class="pastille ${vb.bande}" ${a("tampon", "@excellent", "coup")}>${vb.libelle}</div>`,
      },
      fin("Le montant ne dit rien sans les droits.", `Le montant ne dit rien sans les droits. Vérifie ton offre sur ${ADRESSE_DITE}.`),
    ],
  };
}

function troisCentsCaTeVa(): Video {
  const cas = [
    { nom: "Création seule", cue: "@juste", r: chiffrer({ videos: 2, propose: 300 }) },
    { nom: "+ 3 mois de pub", cue: "@Avec 3 mois", r: chiffrer({ videos: 2, propose: 300, pub: 3 }) },
    { nom: "+ 12 mois de pub", cue: "@Avec 12 mois", r: chiffrer({ videos: 2, propose: 300, pub: 12 }) },
    { nom: "+ pub à vie", cue: "@Et à vie", r: chiffrer({ videos: 2, propose: 300, pub: "vie" }) },
  ];
  return {
    id: "2-300-euros-ca-te-va",
    mention: NIVEAU,
    scenes: [
      {
        fond: "bleu",
        voix: "Une marque t'écrit : deux TikToks, 300 euros, ça te va ? Ne réponds pas oui.",
        html: `${dm("Hello ! On aimerait 2&nbsp;TikToks pour notre marque, 300&nbsp;€ ça te va&nbsp;?")}
          <div class="gros">Ne réponds<br><span class="surligne" ${a("surligne", "@pas oui", "coup")}>pas oui.</span></div>`,
      },
      {
        fond: "encre",
        voix: "Il manque une info. Qu'est-ce qu'elle va faire de tes vidéos ?",
        html: `<div class="texte">Il manque une info.</div><div class="gros jaune" ${a("monte", "@Qu'est-ce", "souffle")}>Elle va en faire quoi, de tes vidéos&nbsp;?</div>`,
      },
      {
        fond: "creme",
        voix: `Quand tu débutes, juste la création, ça vaut ${dit(cas[0].r)} euros. Avec 3 mois de pub, ${dit(cas[1].r)}. Avec 12 mois, ${dit(cas[2].r)}. Et à vie, ${dit(cas[3].r)}.`,
        pause: 0.3,
        html: `<div class="titre">Les mêmes 2&nbsp;vidéos</div><div class="lignes">${cas
          .map((c) => `<div class="ligne" ${a("monte", c.cue, "bulle")}><span>${c.nom}</span><b>${plage(c.r)}</b></div>`)
          .join("")}</div>`,
      },
      {
        fond: "bleu",
        voix: "Alors réponds avec une question : c'est pour un repost, ou pour de la pub ? Et pendant combien de temps ?",
        pause: 0.4,
        html: `<div class="titre">Réponds ça&nbsp;:</div>
          <div class="bulle moi" style="background:#fff;color:var(--encre)" ${a("pop", 0.3, "bulle")}>Merci&nbsp;! Avant de valider, c'est pour un <span class="surligne" ${a("surligne", "@repost")}>repost</span> ou vous comptez passer les vidéos <span class="surligne" ${a("surligne", "@de la pub")}>en pub</span>&nbsp;? Sur quelle <span class="surligne" ${a("surligne", "@combien")}>durée</span> et quels territoires&nbsp;? Je fixe mon tarif là-dessus.</div>`,
      },
      fin("Fais une capture. Tu t'en resserviras.", `Fais une capture, tu t'en resserviras. Et pour chiffrer ton offre : ${ADRESSE_DITE}.`),
    ],
  };
}

function leTicket(): Video {
  const seule = chiffrer({ videos: 1, propose: 150 });
  const tout: Offre = { videos: 1, propose: 150, pub: 6, exclusivite: 3, rushs: true };
  const r = chiffrer(tout);
  const v = verdict(r, "weak");
  if (seule.bas * 2 >= r.bas || seule.haut * 2 >= r.haut) throw new Error("La vidéo pèse plus de la moitié : l'accroche serait fausse.");
  const cues = ["@6 mois", "@3 mois", "@Tes rushs"];
  return {
    id: "3-le-ticket",
    mention: NIVEAU,
    scenes: [
      {
        fond: "bleu",
        voix: "Ta vidéo, c'est même pas la moitié de la facture.",
        html: `<div class="gros">Ta vidéo, c'est même pas <span class="jaune">la moitié</span> de la facture.</div>`,
      },
      {
        fond: "encre",
        voix: `Une vidéo, quand tu débutes, c'est ${dit(seule)} euros. 6 mois de pub, ça s'ajoute. 3 mois d'exclusivité, ça s'ajoute. Tes rushs, ça s'ajoute. Total : ${dit(r)} euros.`,
        pause: 0.5,
        html: `<div class="ticket"><div class="moyen">Ta facture</div>
          <div class="l" ${a("fondu", `@${seule.bas}`, "tic")}><span>1 vidéo TikTok</span><b>${plage(seule)}</b></div>
          ${r.lignes.map((l, i) => `<div class="l" ${a("fondu", cues[i], "tic")}><span>${l.label}</span><b>+ ${plage({ bas: l.eur_low, haut: l.eur_high })}</b></div>`).join("")}
          <div class="total l" ${a("pop", "@Total", "cloche")}><span>Total</span><span>${plage(r)}</span></div></div>`,
      },
      {
        fond: "creme",
        voix: `Si on te propose 150 pour tout ça, il manque au moins ${r.bas - 150} euros.`,
        pause: 0.3,
        html: `<div class="texte">On te propose</div><div class="gros">150&nbsp;€ pour tout ça&nbsp;?</div>
          <div class="pastille ${v.bande}" ${a("tampon", "@il manque", "coup")}>${v.libelle}</div>
          <div class="titre" ${a("monte", "@au moins")}>Il manque au moins ${eur(r.bas - 150)}.</div>`,
      },
      fin("Demande le détail, ligne par ligne.", `Demande toujours le détail, ligne par ligne. Le tien est sur ${ADRESSE_DITE}.`),
    ],
  };
}

function leProduitOffert(): Video {
  const r = chiffrer({ videos: 2, produits: 89, pub: 3 });
  return {
    id: "4-le-produit-offert",
    mention: NIVEAU,
    scenes: [
      {
        fond: "bleu",
        voix: "On t'offre le produit. Mais regarde ce qu'on te demande en échange.",
        html: `<div class="gros">«&nbsp;C'est<br>offert&nbsp;»</div>${dm(`On adore ton profil&nbsp;! On t'envoie notre routine (89&nbsp;€) en échange de <span class="surligne" ${a("surligne", "@regarde")}>2&nbsp;vidéos</span>, qu'on passera <span class="surligne" ${a("surligne", "@demande")}>3&nbsp;mois en pub</span>.`)}`,
      },
      {
        fond: "creme",
        voix: `Toi, tu reçois une routine à 89 euros. La marque, elle, reçoit deux vidéos, et 3 mois de pub. Quand tu débutes, ça vaut déjà ${dit(r)} euros.`,
        pause: 0.4,
        html: `<div class="titre">Qui offre quoi&nbsp;?</div><div class="colonnes" style="height:760px">
          <div class="colonne"><b ${a("fondu", "@89")}>89&nbsp;€</b><i style="height:${(89 / r.haut) * 560}px;background:var(--fair)" ${a("hauteur", "@tu reçois", "souffle")}></i><span>Toi, tu reçois<br>une routine</span></div>
          <div class="colonne"><b ${a("fondu", `@${r.bas}`, "cloche")}>${plage(r)}</b><i style="height:560px" ${a("hauteur", "@elle, reçoit", "souffle")}></i><span>La marque reçoit 2&nbsp;vidéos et 3&nbsp;mois de&nbsp;pub</span></div></div>`,
      },
      {
        fond: "creme",
        voix: "Dis oui si tu voulais vraiment le produit, si la vidéo reste sur ton compte, et sans pub, ni exclusivité.",
        html: `<div class="titre">Tu peux dire oui si&nbsp;:</div><div class="coches">
          <div ${a("monte", "@tu voulais", "bulle")}><span>✓</span>Tu l'aurais acheté de toute façon</div>
          <div ${a("monte", "@la vidéo reste", "bulle")}><span>✓</span>La vidéo reste sur ton compte</div>
          <div ${a("monte", "@sans pub", "bulle")}><span>✓</span>Ni pub, ni exclusivité</div></div>`,
      },
      {
        fond: "bleu",
        voix: "Sinon, réponds ça : je travaille avec une rémunération, et je peux inclure les produits dans l'accord.",
        pause: 0.5,
        html: `<div class="titre">Sinon, réponds&nbsp;:</div>
          <div class="bulle moi" style="background:#fff;color:var(--encre)" ${a("pop", 0.3, "bulle")}>Merci beaucoup&nbsp;! Le produit m'intéresse. Pour ce format-là, je travaille <span class="surligne" ${a("surligne", "@une rémunération")}>avec une rémunération</span>, et je peux inclure les produits dans l'accord.</div>`,
      },
      fin("Un colis ne paie pas une pub.", `Un colis, ça paie pas une pub. Vérifie ton offre sur ${ADRESSE_DITE}.`),
    ],
  };
}

function lePiege(): Video {
  const m = CURRENT_RATE_TABLE.multipliers;
  const plus = (x: { low: number; high: number }) => ({ ecrit: `+${pct(x.low)} à ${pct(x.high)}\u00a0%`, dit: `${pct(x.low)} à ${pct(x.high)} pour cent` });
  const [trois, six] = [plus(m.exclusivity_3m), plus(m.exclusivity_6m_plus)];
  const message = (s: string) => dm(`2&nbsp;TikToks, 400&nbsp;€. Paiement à 30&nbsp;jours, un aller-retour de retouches, ${s}. On signe&nbsp;?`);
  return {
    id: "5-trouve-le-piege",
    mention: "Offre inventée",
    scenes: [
      {
        fond: "bleu",
        voix: "Il y a un piège dans ce message. Tu as 5 secondes.",
        pause: 5,
        html: `<div class="gros">Trouve<br>le piège.</div>${message("exclusivité beauté pendant la campagne")}
          <div class="chrono" ${a("pop", "@5 secondes")}><svg viewBox="0 0 100 100"><circle cx="50" cy="50" r="44" fill="none" stroke="#fff" stroke-opacity=".25" stroke-width="10"/><circle cx="50" cy="50" r="44" fill="none" stroke="var(--fair)" stroke-width="10" stroke-linecap="round" stroke-dasharray="276.5" data-v="276.5" ${a("anneau", "@FIN")}/></svg><b data-v="5" data-rebours ${a("rebours", "@FIN")}>5</b></div>`,
      },
      {
        fond: "bleu",
        voix: "C'est là : exclusivité beauté, pendant la campagne. Beauté, c'est tout un secteur. Et pendant la campagne, c'est pas une date.",
        html: `${message(`<span class="surligne" ${a("surligne", 0.15, "coup")}>exclusivité beauté pendant la campagne</span>`)}
          <div class="moyen" ${a("monte", "@Beauté,", "bulle")}>«&nbsp;Beauté&nbsp;»&nbsp;: tout un secteur.</div>
          <div class="moyen" ${a("monte", "@Et pendant", "bulle")}>«&nbsp;Pendant la campagne&nbsp;»&nbsp;: aucune date de fin.</div>`,
      },
      {
        fond: "creme",
        voix: `Une exclusivité, ça se paie. 3 mois, c'est ${trois.dit} en plus. 6 mois, ${six.dit}.`,
        pause: 0.3,
        html: `<div class="titre">Une exclusivité, ça se paie.</div><div class="lignes">
          <div class="ligne" ${a("monte", "@3 mois", "bulle")}><span>3 mois</span><b>${trois.ecrit}</b></div>
          <div class="ligne" ${a("monte", "@6 mois", "bulle")}><span>6 mois et plus</span><b>${six.ecrit}</b></div></div>
          <div class="petit" ${a("fondu", "@en plus")}>En plus du prix de création. Estimation Negoscore, pas un tarif officiel.</div>`,
      },
      {
        fond: "bleu",
        voix: "Réponds juste : quelle catégorie exactement, et jusqu'à quelle date ?",
        pause: 0.5,
        html: `<div class="titre">Réponds ça&nbsp;:</div>
          <div class="bulle moi" style="background:#fff;color:var(--encre)" ${a("pop", 0.2, "bulle")}>Pas de souci sur le principe, c'est une ligne à part chez moi. Tu me précises la <span class="surligne" ${a("surligne", "@catégorie")}>catégorie exacte</span> et la <span class="surligne" ${a("surligne", "@quelle date")}>date de fin</span>&nbsp;? Je t'envoie le devis derrière.</div>`,
      },
      fin("Tu l'avais vu&nbsp;? <span style=\"white-space:nowrap\">Dis-le</span> en commentaire.", `Tu l'avais vu ? Dis-le en commentaire. Et vérifie ton offre sur ${ADRESSE_DITE}.`),
    ],
  };
}

function aVie(): Video {
  const cas = [
    { nom: "3 mois", cue: "@3 mois", r: chiffrer({ videos: 1, propose: 200, pub: 3 }) },
    { nom: "12 mois", cue: "@12 mois", r: chiffrer({ videos: 1, propose: 200, pub: 12 }) },
    { nom: "À vie", cue: "@À vie", r: chiffrer({ videos: 1, propose: 200, pub: "vie" }) },
  ];
  const max = cas[2].r.haut;
  return {
    id: "6-a-vie",
    mention: NIVEAU,
    scenes: [
      {
        fond: "bleu",
        voix: "Elle paie une fois. Elle diffuse à vie.",
        html: `<div class="gros">Elle paie<br>une fois.</div><div class="gros jaune" ${a("tampon", "@Elle diffuse", "coup")}>Elle diffuse<br>à vie.</div>
          ${dm(`200&nbsp;€ la vidéo, <span class="surligne" ${a("surligne", "@à vie")}>droits pub à vie</span> inclus.`)}`,
      },
      {
        fond: "creme",
        voix: `Regarde. La même vidéo, quand tu débutes. 3 mois de pub : ${dit(cas[0].r)} euros. 12 mois : ${dit(cas[1].r)}. À vie : ${dit(cas[2].r)}.`,
        pause: 0.4,
        html: `<div class="titre">La même vidéo, en&nbsp;pub pendant…</div><div class="colonnes" style="height:760px">${cas
          .map((c, i) => `<div class="colonne ${i === 2 ? "vie" : ""}"><b ${a("fondu", c.cue)}>${plage(c.r).replace(" à ", "<br>à ")}</b><i style="height:${(c.r.haut / max) * 540}px" ${a("hauteur", c.cue, i === 2 ? "coup" : "souffle")}></i><span>${c.nom}</span></div>`)
          .join("")}</div>`,
      },
      {
        fond: "encre",
        voix: "À vie, c'est pas une durée. C'est une vente.",
        pause: 0.3,
        html: `<div class="gros">«&nbsp;À vie&nbsp;», c'est pas une durée.</div><div class="gros jaune" ${a("tampon", "@C'est une vente", "coup")}>C'est une vente.</div>`,
      },
      {
        fond: "bleu",
        voix: "Propose plutôt ça : 6 mois, renouvelables. Si elle veut plus longtemps, elle repaie.",
        pause: 0.5,
        html: `<div class="titre">Propose plutôt&nbsp;:</div>
          <div class="bulle moi" style="background:#fff;color:var(--encre)" ${a("pop", 0.3, "bulle")}>Je pars sur <span class="surligne" ${a("surligne", "@6 mois")}>6&nbsp;mois de droits pub, renouvelables</span>. Si vous préférez une durée illimitée, je vous fais un devis à part.</div>`,
      },
      fin("Enregistre avant de signer.", `Enregistre cette vidéo avant de signer. Et chiffre ton offre sur ${ADRESSE_DITE}.`),
    ],
  };
}

export const VIDEOS = [cinqCentsOuTroisCentVingt, troisCentsCaTeVa, leTicket, leProduitOffert, lePiege, aVie];
