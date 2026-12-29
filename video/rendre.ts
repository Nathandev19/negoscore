import { spawn, spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { copyFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { ouvrir } from "./chrome.ts";
import { dire, HISTOIRES, soude, sousTitre, type Histoire } from "./histoires.ts";
import { bruit, HZ, poserSon } from "./son.ts";

// GÉNÉRATEUR DES VIDÉOS VERTICALES (1080 × 1920, 30 images/s).
//
//   node --import ./evals/register-alias.mjs video/rendre.ts --sortie=DOSSIER
//        [--seulement=3-ma-tete-dans-une-pub] [--ecrans=http://localhost:3000]
//        [--voix] [--apercu=1.5,4,9]
//
// --sortie   dossier HORS du dépôt : ni vidéo, ni voix, ni capture ne se commite.
// --ecrans   refait les captures de l'outil sur un `next dev` en marche. Sans
//            cette option, celles du dossier de sortie servent.
// --voix     enregistre chez ElevenLabs (payant) les phrases qui manquent.
// --apercu   n'écrit que des images fixes à ces instants.
//
// Il faut Chrome (CHROME=chemin), ffmpeg, et la police Noto Color Emoji.

const ICI = path.dirname(fileURLToPath(import.meta.url));
const IPS = 30;
const SAUT = 0.62;
// Débit : un peu plus vif que la voix d'origine, sans dépasser ce qui se suit.
const VITESSE = { min: 0.9, max: 1.1, lettresParSeconde: 21 };
const SOUFFLE = 0.28;
const MOTEURS = 4;

// Réglages de l'éditeur (29/12/2026) : Eleven v4, stabilité au maximum,
// français forcé, aucune balise. Adina est la créatrice.
const VOIX = { elle: "FvmvwvObRqIHojkEGh5N", marque: "KGV4bLP8m7z8zXo2kC2X" } as const;
const VOIX_DELAI_MS = 120_000;

const option = (nom: string) => process.argv.find((x) => x.startsWith(`--${nom}=`))?.slice(nom.length + 3);
const demandee = option("sortie");
if (!demandee) throw new Error("--sortie=DOSSIER est obligatoire.");
const sortie = path.resolve(demandee);
if (!path.relative(path.join(ICI, ".."), sortie).startsWith("..")) throw new Error("Le dossier de sortie doit être hors du dépôt.");

// ─── Les voix ──────────────────────────────────────────────────────────────

type Phrase = { qui: keyof typeof VOIX; texte: string; pause: number };
type Parole = { son: Float32Array; quand: (mot: string) => number };

function executer(commande: string, args: string[], entree?: Buffer): Buffer {
  const r = spawnSync(commande, args, { input: entree, maxBuffer: 1 << 30 });
  if (r.status !== 0) throw new Error(`${commande} : ${r.stderr}`);
  return r.stdout;
}

async function parler({ qui, texte }: Phrase, dossier: string): Promise<Parole> {
  type Enregistre = { texte: string; voix: string; audio: string; debuts: number[]; fins: number[] };
  // Rangée par voix et par texte : une phrase déjà payée sert à toutes les histoires.
  const fichier = path.join(dossier, `voix-${createHash("sha1").update(`${VOIX[qui]}|${texte}`).digest("hex").slice(0, 12)}.json`);
  let e: Enregistre | null = existsSync(fichier) ? JSON.parse(readFileSync(fichier, "utf8")) : null;
  if (!e) {
    if (!process.argv.includes("--voix")) throw new Error(`Voix absente pour « ${texte} » : relancer avec --voix.`);
    const reponse = await fetch(`https://api.elevenlabs.io/v1/text-to-speech/${VOIX[qui]}/with-timestamps?output_format=mp3_44100_128`, {
      method: "POST",
      headers: { "content-type": "application/json", "xi-api-key": process.env.ELEVENLABS_API_KEY ?? "" },
      body: JSON.stringify({ text: texte, model_id: "eleven_v4", language_code: "fr", voice_settings: { stability: 1 } }),
      signal: AbortSignal.timeout(VOIX_DELAI_MS),
    });
    if (!reponse.ok) throw new Error(`ElevenLabs ${reponse.status} : ${await reponse.text()}`);
    const { audio_base64: audio, alignment } = await reponse.json();
    if (alignment.characters.join("") !== texte) throw new Error(`Voix mal calée sur « ${texte} ».`);
    e = { texte, voix: VOIX[qui], audio, debuts: alignment.character_start_times_seconds, fins: alignment.character_end_times_seconds };
    writeFileSync(fichier, JSON.stringify(e));
  }
  const { debuts, fins } = e;
  const debit = texte.length / (fins.at(-1)! - debuts[0]);
  const vitesse = Math.min(VITESSE.max, Math.max(VITESSE.min, VITESSE.lettresParSeconde / debit));
  const brut = executer("ffmpeg", ["-v", "error", "-i", "pipe:0", "-af", `atempo=${vitesse}`, "-f", "f32le", "-ac", "1", "-ar", String(HZ), "pipe:1"], Buffer.from(e.audio, "base64"));
  const tout = new Float32Array(brut.buffer.slice(brut.byteOffset, brut.byteOffset + brut.length));
  const audible = (x: number) => Math.abs(x) > 0.008;
  const de = Math.max(0, tout.findIndex(audible) - 0.01 * HZ);
  const a = Math.min(tout.length, tout.findLastIndex(audible) + 0.03 * HZ);
  const coupe = tout.slice(de, a);
  // Même force pour toutes les phrases, mesurée hors des silences.
  const fortes = coupe.filter((x) => Math.abs(x) > 0.02);
  const force = Math.sqrt(fortes.reduce((s, x) => s + x * x, 0) / fortes.length);
  const son = coupe.map((x) => Math.max(-0.95, Math.min(0.95, (x * 0.13) / force)));
  return {
    son,
    quand(mot) {
      const ou = texte.indexOf(mot);
      if (ou < 0) throw new Error(`« ${mot} » n'est pas dans « ${texte} ».`);
      return Math.max(0, debuts[ou] / vitesse - de / HZ);
    },
  };
}

// ─── Les captures de l'outil ───────────────────────────────────────────────

type Boite = { x: number; y: number; l: number; h: number };
type Capture = { image: string; verdict?: Boite; prix?: Boite; bouton?: Boite };
// `entete` : le bandeau du site, coupé pour laisser la place au sous-titre.
const TELEPHONE = { largeur: 390, hauteur: 700, entete: 56 };

async function capturer(histoire: Histoire, dossier: string, serveur: string): Promise<void> {
  const onglet = await ouvrir(TELEPHONE.largeur, TELEPHONE.hauteur, 3);
  // La boîte du plus petit élément dont le texte est exactement celui-là.
  const boite = (texte: string) => `(() => {
    const propre = (s) => s.replace(/[\\s\\u00a0\\u202f]/g, "");
    const el = [...document.querySelectorAll("main *, body *")].filter((e) => propre(e.textContent) === propre(${JSON.stringify(texte)}) && e.getBoundingClientRect().width > 0).at(-1);
    if (!el) return null;
    const zone = document.createRange(); zone.selectNodeContents(el);
    const r = getComputedStyle(el).backgroundColor === "rgba(0, 0, 0, 0)" ? zone.getBoundingClientRect() : el.getBoundingClientRect();
    return { x: r.x, y: r.y, l: r.width, h: r.height };
  })()`;
  try {
    for (const [i, page] of histoire.pages.entries()) {
      if (Array.isArray(page)) continue;
      const image = `${histoire.id}-${i}.png`;
      const capture: Capture = { image };
      if (page.ecran === "saisie") {
        await onglet.aller(`${serveur}/analyse`);
        await onglet.attendre(`document.querySelector("textarea")`);
        await new Promise((oui) => setTimeout(oui, 1500));
        await onglet.evaluer(`document.querySelector("textarea").focus()`);
        await onglet.ecrire(page.texte);
      } else {
        await onglet.aller(`${serveur}/dev/tournage?histoire=${histoire.id}&page=${i}`);
      }
      await onglet.evaluer(`document.head.insertAdjacentHTML("beforeend", "<style>nextjs-portal{display:none!important}</style>")`);
      await new Promise((oui) => setTimeout(oui, 1200));
      if (page.ecran === "saisie") {
        if ((await onglet.evaluer<string>(`document.querySelector("textarea").value`)) !== page.texte) throw new Error(`${histoire.id} : le message n'est pas dans le champ.`);
        capture.bouton = (await onglet.evaluer<Boite | null>(boite("Analyser mon deal"))) ?? undefined;
      } else {
        const { verdict, bas, haut } = page.resultat;
        capture.verdict = (await onglet.evaluer<Boite | null>(boite(verdict))) ?? undefined;
        capture.prix = (await onglet.evaluer<Boite | null>(boite(`${bas}€–${haut}€`))) ?? undefined;
      }
      const manque = page.ecran === "saisie" ? !capture.bouton : !capture.verdict || !capture.prix;
      if (manque) throw new Error(`${histoire.id}, page ${i} : l'écran ne montre pas ce qui est attendu.`);
      writeFileSync(path.join(dossier, image), await onglet.photo("png"));
      writeFileSync(path.join(dossier, `${histoire.id}-${i}.json`), JSON.stringify(capture));
    }
  } finally {
    onglet.fermer();
  }
}

// ─── Le montage ────────────────────────────────────────────────────────────

const echapper = (s: string) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;");

async function monter(histoire: Histoire, dossier: string) {
  const phrases: Phrase[][] = histoire.pages.map((page) =>
    Array.isArray(page)
      ? page.map((m) => ({ qui: m.qui, texte: dire(m.ecrit), pause: m.pause ?? SOUFFLE }))
      : [{ qui: "elle", texte: page.voix, pause: page.pause ?? SOUFFLE }],
  );
  // Trois voix à la fois au plus.
  const file = phrases.flatMap((l, i) => l.map((p, j) => ({ p, i, j })));
  const paroles: Parole[][] = phrases.map(() => []);
  await Promise.all([0, 1, 2].map(async () => {
    for (let s = file.shift(); s; s = file.shift()) paroles[s.i][s.j] = await parler(s.p, dossier);
  }));

  const sons: Array<(p: Float32Array) => void> = [];
  const pages: Array<{ debut: number; ecran: boolean }> = [];
  const html: string[] = [];
  let horloge = 0.12;
  let clic = 0;
  let titreJusqua = 0;
  histoire.pages.forEach((page, i) => {
    pages.push({ debut: i === 0 ? 0 : horloge - 0.1, ecran: !Array.isArray(page) });
    const debuts = paroles[i].map(({ son }, j) => {
      const t = horloge;
      sons.push((p) => poserSon(p, son, t, 1));
      horloge += son.length / HZ + phrases[i][j].pause;
      return t;
    });
    if (Array.isArray(page)) {
      page.forEach((m, j) => sons.push((p) => bruit[m.qui === "elle" ? "envoye" : "recu"](p, debuts[j] - 0.06)));
      if (i === 0) titreJusqua = debuts[2] - 0.1;
      html.push(`<div class="chat" data-page><div class="tete"><i>${histoire.avatar}</i><div>${echapper(histoire.marque)}<small>en ligne</small></div></div>${page
        .map((m, j) => `<div class="message ${m.qui}" data-t="${debuts[j] - 0.08}"><b>${echapper(soude(m.ecrit.replace(/\.$/, "")))}</b></div>`)
        .join("")}</div>`);
      return;
    }
    sons.push((p) => bruit.ecran(p, debuts[0] - 0.25));
    const capture: Capture = JSON.parse(readFileSync(path.join(dossier, `${histoire.id}-${i}.json`), "utf8"));
    const k = 812 / TELEPHONE.largeur;
    const haut = (y: number) => 74 + (y - TELEPHONE.entete) * k;
    const cadre = (b: Boite, t: number, marge: number) => `<div class="cadre" data-t="${t}" style="left:${b.x * k - marge}px;top:${haut(b.y) - marge}px;width:${b.l * k + 2 * marge}px;height:${b.h * k + 2 * marge}px"></div>`;
    let gestes: string;
    if (page.ecran === "saisie") {
      clic = debuts[0] + paroles[i][0].son.length / HZ - 0.05;
      sons.push((p) => bruit.clic(p, clic));
      const b = capture.bouton!;
      gestes = `<div class="doigt" data-t="0" style="left:${(b.x + b.l / 2) * k - 55}px;top:${haut(b.y + b.h / 2) - 55}px"></div>`;
    } else {
      const [verdict, prix] = [page.reperes.verdict, page.reperes.prix].map((mot) => debuts[0] + paroles[i][0].quand(mot));
      const bon = ["good", "excellent", "fair"].includes(page.resultat.analyse.score!.band);
      sons.push((p) => bruit[bon ? "gagne" : "perdu"](p, verdict));
      gestes = cadre(capture.verdict!, verdict, 14) + cadre(capture.prix!, prix, 8);
    }
    html.push(`<div class="outil" data-page><div class="appli"><div class="adresse">negoscore.fr</div><div class="vue"><img src="${pathToFileURL(path.join(dossier, capture.image)).href}" alt="" style="margin-top:${-TELEPHONE.entete * k}px"></div>${gestes}</div><div class="soustitre">${echapper(sousTitre(page.voix))}</div></div>`);
  });
  const duree = Math.round((horloge + 0.7) * IPS) / IPS;
  for (let t = SAUT; t < duree; t += SAUT) sons.push((p) => bruit.pas(p, t));

  const piste = new Float32Array(Math.round(duree * HZ));
  for (const s of sons) s(piste);
  const fondu = 0.05 * HZ;
  for (let i = 0; i < fondu; i++) piste[piste.length - 1 - i] *= i / fondu;

  const plan = { pages, titreJusqua, clic, fond: { graine: histoire.graine, ciel: histoire.ciel, saut: SAUT, largeur: 540, hauteur: 960 } };
  return { duree, piste, plan, corps: `<div class="titre">${echapper(soude(histoire.titre))}</div>${html.join("")}` };
}

type Montage = Awaited<ReturnType<typeof monter>>;

function ecrirePage(montage: Montage): string {
  const dossier = mkdtempSync(path.join(tmpdir(), "page-"));
  const paquets = createRequire(import.meta.url);
  const inter = path.dirname(paquets.resolve("@fontsource/inter/package.json"));
  const police = (graisse: number) => `@font-face{font-family:Inter;font-weight:${graisse};src:url(${pathToFileURL(path.join(inter, `files/inter-latin-${graisse}-normal.woff2`)).href})}`;
  const three = path.join(path.dirname(paquets.resolve("three")), "three.module.js");
  for (const f of ["monde.js", "page.js"]) copyFileSync(path.join(ICI, f), path.join(dossier, f));
  const fichier = path.join(dossier, "index.html");
  writeFileSync(fichier, `<!doctype html><html lang="fr"><meta charset="utf-8">
    <style>${[500, 600, 700].map(police).join("")}${readFileSync(path.join(ICI, "style.css"), "utf8")}</style>
    <script type="importmap">{"imports":{"three":"${pathToFileURL(three).href}"}}</script>
    <canvas></canvas><div class="mention"><span>Histoire inventée · estimation niveau « Je débute »</span></div>${montage.corps}
    <script>window.PLAN = ${JSON.stringify(montage.plan)}</script><script type="module" src="page.js"></script></html>`);
  return fichier;
}

async function filmer(histoire: Histoire, montage: Montage): Promise<void> {
  const page = ecrirePage(montage);
  const preparer = async () => {
    const onglet = await ouvrir(1080, 1920);
    await onglet.aller(pathToFileURL(page).href);
    await onglet.attendre("window.pret");
    return onglet;
  };
  const image = async (onglet: Awaited<ReturnType<typeof preparer>>, t: number) => {
    await onglet.evaluer(`poser(${t})`);
    return onglet.photo("jpeg");
  };

  const apercu = option("apercu");
  if (apercu) {
    const onglet = await preparer();
    const instants = apercu === "pages" ? montage.plan.pages.map((_, i) => (montage.plan.pages[i + 1]?.debut ?? montage.duree) - 0.05) : apercu.split(",").map(Number);
    for (const [i, t] of instants.entries()) writeFileSync(path.join(sortie, `${histoire.id}.apercu-${String(i).padStart(2, "0")}.jpg`), await image(onglet, t));
    // Rien ne doit passer sous les boutons de TikTok, en bas et à droite.
    for (const [i, p] of montage.plan.pages.entries()) {
      await onglet.evaluer(`poser(${(montage.plan.pages[i + 1]?.debut ?? montage.duree) - 0.05})`);
      const bas = await onglet.evaluer<number>(`document.querySelectorAll("[data-page]")[${i}].getBoundingClientRect().bottom`);
      if (bas > 1540) console.warn(`${histoire.id}, page ${i}${p.ecran ? " (écran)" : ""} : descend à ${Math.round(bas)} px.`);
    }
    onglet.fermer();
    return;
  }

  // Le film est coupé en morceaux filmés en même temps, puis recollés.
  const dossier = path.dirname(page);
  const total = Math.round(montage.duree * IPS);
  const morceaux = await Promise.all(Array.from({ length: MOTEURS }, async (_, k) => {
    const fichier = path.join(dossier, `${k}.mp4`);
    const onglet = await preparer();
    const ffmpeg = spawn("ffmpeg", ["-y", "-v", "error", "-f", "image2pipe", "-c:v", "mjpeg", "-framerate", String(IPS), "-i", "pipe:0",
      "-vf", "scale=out_color_matrix=bt709:out_range=tv,format=yuv420p", "-c:v", "libx264", "-preset", "veryfast", "-crf", "18", "-threads", "1", "-colorspace", "bt709", "-color_primaries", "bt709", "-color_trc", "bt709", fichier], { stdio: ["pipe", "inherit", "inherit"] });
    const fini = new Promise<void>((oui, non) => ffmpeg.on("exit", (code) => (code === 0 ? oui() : non(new Error(`ffmpeg ${code}`)))));
    for (let i = Math.floor((total * k) / MOTEURS); i < Math.floor((total * (k + 1)) / MOTEURS); i++) {
      if (!ffmpeg.stdin.write(await image(onglet, i / IPS))) await new Promise((oui) => ffmpeg.stdin.once("drain", oui));
    }
    ffmpeg.stdin.end();
    await fini;
    onglet.fermer();
    return fichier;
  }));
  writeFileSync(path.join(dossier, "liste.txt"), morceaux.map((f) => `file '${f}'`).join("\n"));
  writeFileSync(path.join(dossier, "son.f32"), Buffer.from(montage.piste.buffer));
  const mp4 = path.join(sortie, `${histoire.id}.mp4`);
  executer("ffmpeg", ["-y", "-v", "error", "-f", "concat", "-safe", "0", "-i", path.join(dossier, "liste.txt"), "-f", "f32le", "-ar", String(HZ), "-ac", "1", "-i", path.join(dossier, "son.f32"),
    "-c:v", "copy", "-af", "loudnorm=I=-13:TP=-1.5:LRA=11,aresample=44100", "-c:a", "aac", "-b:a", "192k", "-ac", "2", "-movflags", "+faststart", mp4]);
  console.log(`${mp4} : ${montage.duree.toFixed(1)} s`);
}

const dossier = path.join(sortie, "sources");
mkdirSync(dossier, { recursive: true });
const serveur = option("ecrans");
for (const faire of HISTOIRES) {
  const histoire = faire();
  if (option("seulement") && option("seulement") !== histoire.id) continue;
  if (serveur) await capturer(histoire, dossier, serveur);
  const montage = await monter(histoire, dossier);
  console.log(histoire.id, montage.duree.toFixed(1), "s");
  await filmer(histoire, montage);
}
