import { spawn, spawnSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { STATIC_PALETTE } from "@/lib/design/static-palette";
import { bruitage, HZ, musique } from "./son.ts";
import { VIDEOS, type Video } from "./scenes.ts";

// GÉNÉRATEUR DES VIDÉOS VERTICALES (1080 × 1920, 30 images/s).
//
//   node --import ./evals/register-alias.mjs video/rendre.ts --sortie=DOSSIER
//        [--seulement=3-le-ticket] [--voix] [--apercu=1.5,4,9]
//
// --sortie   dossier HORS du dépôt : ni vidéo ni voix ne se commitent.
// --voix     enregistre la voix chez ElevenLabs (payant) quand le texte n'a pas
//            déjà été enregistré dans ce dossier. Sans cette option, une voix
//            déjà présente sert ; sinon la vidéo sort sans voix, au même rythme.
// --apercu   n'écrit que des images fixes à ces instants.
//
// Il faut Chrome (CHROME=chemin) et ffmpeg. Aucune dépendance npm.

const ICI = path.dirname(fileURLToPath(import.meta.url));
const IPS = 30;

// Réglages de l'éditeur (29/12/2026) : voix Adina, Eleven v4, stabilité au
// maximum, français forcé, aucune balise dans le texte.
const VOIX = { id: "FvmvwvObRqIHojkEGh5N", modele: "eleven_v4", stabilite: 1, langue: "fr" } as const;
const VOIX_DELAI_MS = 120_000;

const option = (nom: string) => process.argv.find((x) => x.startsWith(`--${nom}=`))?.slice(nom.length + 3);
const demandee = option("sortie");
if (!demandee) throw new Error("--sortie=DOSSIER est obligatoire.");
const sortie = path.resolve(demandee);
if (!path.relative(path.join(ICI, ".."), sortie).startsWith("..")) throw new Error("Le dossier de sortie doit être hors du dépôt.");
mkdirSync(sortie, { recursive: true });

// ─── La voix, et l'instant de chaque lettre ────────────────────────────────

type Parole = { debuts: number[]; fins: number[]; son: Float32Array | null };

function executer(commande: string, args: string[], entree?: Buffer): Buffer {
  const r = spawnSync(commande, args, { input: entree, maxBuffer: 1 << 30 });
  if (r.status !== 0) throw new Error(`${commande} : ${r.stderr}`);
  return r.stdout;
}

async function dire(id: string, texte: string): Promise<Parole> {
  const fichier = path.join(sortie, `${id}.voix.json`);
  type Enregistre = { texte: string; audio: string; debuts: number[]; fins: number[] };
  let e: Enregistre | null = existsSync(fichier) ? JSON.parse(readFileSync(fichier, "utf8")) : null;
  if (e?.texte !== texte) e = null;
  if (!e && process.argv.includes("--voix")) {
    const reponse = await fetch(`https://api.elevenlabs.io/v1/text-to-speech/${VOIX.id}/with-timestamps?output_format=mp3_44100_128`, {
      method: "POST",
      headers: { "content-type": "application/json", "xi-api-key": process.env.ELEVENLABS_API_KEY ?? "" },
      body: JSON.stringify({ text: texte, model_id: VOIX.modele, language_code: VOIX.langue, voice_settings: { stability: VOIX.stabilite } }),
      signal: AbortSignal.timeout(VOIX_DELAI_MS),
    });
    if (!reponse.ok) throw new Error(`ElevenLabs ${reponse.status} : ${await reponse.text()}`);
    const { audio_base64: audio, alignment } = await reponse.json();
    if (alignment.characters.join("") !== texte) throw new Error(`${id} : la voix n'a pas été calée sur le texte envoyé.`);
    e = { texte, audio, debuts: alignment.character_start_times_seconds, fins: alignment.character_end_times_seconds };
    writeFileSync(fichier, JSON.stringify(e));
  }
  if (!e) {
    const lettre = 1 / 15;
    return { debuts: [...texte].map((_, i) => i * lettre), fins: [...texte].map((_, i) => (i + 1) * lettre), son: null };
  }
  const brut = executer("ffmpeg", ["-v", "error", "-i", "pipe:0", "-f", "f32le", "-ac", "1", "-ar", String(HZ), "pipe:1"], Buffer.from(e.audio, "base64"));
  return { debuts: e.debuts, fins: e.fins, son: new Float32Array(brut.buffer.slice(brut.byteOffset, brut.byteOffset + brut.length)) };
}

// ─── Le montage : chaque scène dure ce que dure sa phrase, plus sa pause ────

const SOUFFLE = 0.12;
type Montee = { html: string; debut: number; duree: number; sons: Array<{ nom: string; t: number }> };

async function monter(video: Video) {
  const texte = video.scenes.map((s) => s.voix).join(" ");
  const parole = await dire(video.id, texte);
  const finVoix = parole.son ? parole.son.length / HZ : parole.fins.at(-1)!;
  const montees: Montee[] = [];
  const morceaux: Array<{ de: number; a: number; vers: number }> = [];
  let curseur = 0;
  let horloge = 0;
  let coupe = 0;
  video.scenes.forEach((scene, i) => {
    const premier = curseur;
    const dernier = premier + scene.voix.length - 1;
    curseur = dernier + 2;
    // Coupe au milieu du silence qui sépare deux phrases.
    const suivante = i === video.scenes.length - 1 ? finVoix : (parole.fins[dernier] + parole.debuts[curseur]) / 2;
    const parle = suivante - coupe;
    const duree = Math.round((parle + (scene.pause ?? 0)) * IPS) / IPS;
    const instant = (quand: string): number => {
      if (!quand.startsWith("@")) return Number(quand);
      if (quand === "@FIN") return parole.fins[dernier] - coupe;
      const ou = scene.voix.indexOf(quand.slice(1));
      if (ou < 0) throw new Error(`${video.id}, scène ${i + 1} : « ${quand.slice(1)} » n'est pas dans la voix.`);
      return Math.max(0, parole.debuts[premier + ou] - coupe - SOUFFLE);
    };
    const sons: Montee["sons"] = [];
    const html = scene.html.replace(/data-a="(\w+) (@[^"]*|[\d.]+) ([\d.]+)"(?: data-son="(\w+)")?/g, (_, effet, quand, d, son) => {
      const t = instant(quand);
      if (son) sons.push({ nom: son, t: horloge + t });
      if (effet === "rebours") for (let s = 0; s < 5; s++) sons.push({ nom: "tic", t: horloge + t + s });
      return `data-a="${effet} ${t.toFixed(3)} ${d}"`;
    });
    morceaux.push({ de: coupe, a: suivante, vers: horloge });
    montees.push({ html: `<section class="scene ${scene.fond}" data-debut="${horloge}" data-duree="${duree}"><div class="cadre">${html}</div></section>`, debut: horloge, duree, sons });
    horloge += duree;
    coupe = suivante;
  });
  return { montees, morceaux, parole, duree: horloge };
}

type Montage = Awaited<ReturnType<typeof monter>>;

function mixer({ montees, morceaux, parole, duree }: Montage): Float32Array {
  const n = Math.ceil(duree * HZ);
  const voix = new Float32Array(n);
  if (parole.son) {
    for (const m of morceaux) {
      const de = Math.round(m.de * HZ);
      const vers = Math.round(m.vers * HZ);
      const long = Math.round((m.a - m.de) * HZ);
      const fondu = 0.008 * HZ;
      for (let i = 0; i < long; i++) {
        if (de + i >= parole.son.length || vers + i >= n) break;
        voix[vers + i] += parole.son[de + i] * Math.min(1, i / fondu, (long - i) / fondu);
      }
    }
  }
  const effets = new Float32Array(n);
  for (const scene of montees) for (const s of scene.sons) bruitage(effets, s.nom, s.t);
  const fond = musique(duree);
  const crete = voix.reduce((m, x) => Math.max(m, Math.abs(x)), 0) || 1;
  // La musique s'efface sous la voix, et finit en fondu.
  let presence = 0;
  const niveau = parole.son ? 0.11 : 0.3;
  for (let i = 0; i < n; i++) {
    const v = (voix[i] / crete) * 0.8;
    presence = Math.max(Math.abs(v), presence * 0.99995);
    const fin = Math.min(1, (n - i) / (0.6 * HZ));
    voix[i] = v + effets[i] * 0.55 + fond[i] * niveau * (1 - 0.45 * Math.min(1, presence * 2)) * fin;
  }
  return voix;
}

// ─── La page, puis les images ──────────────────────────────────────────────

const police = (nom: string, fichier: string) =>
  `@font-face{font-family:${nom};src:url(data:font/ttf;base64,${readFileSync(path.join(ICI, "../assets/fonts", fichier)).toString("base64")})}`;

function page(video: Video, montees: Montee[]): string {
  const { bandOnMarque: b, marque, marqueDeep, creme, encre, filet } = STATIC_PALETTE;
  const couleurs = { marque, marqueDeep, creme, encre, filet, ...b };
  const signe = readFileSync(path.join(ICI, "../public/brand/negoscore-mark.svg"), "utf8").replace(/stroke="#[0-9a-f]{6}"/i, 'stroke="currentColor"');
  return `<!doctype html><html lang="fr"><meta charset="utf-8"><style>
    ${police("Bricolage", "BricolageGrotesque-ExtraBold.ttf")}${police("Familjen", "FamiljenGrotesk-SemiBold.ttf")}
    :root{${Object.entries(couleurs).map(([k, v]) => `--${k}:${v}`).join(";")}}
    ${readFileSync(path.join(ICI, "style.css"), "utf8")}</style>
    <div class="entete"><div class="logo">${signe}negoscore</div><div class="mention">${video.mention}</div></div>
    ${montees.map((m) => m.html).join("")}
    <script>${readFileSync(path.join(ICI, "moteur.js"), "utf8")}</script></html>`;
}

class Chrome {
  private n = 0;
  private attentes = new Map<number, { oui: (r: never) => void; non: (e: Error) => void }>();
  private evenements = new Map<string, () => void>();
  private ws: WebSocket;
  private processus: ReturnType<typeof spawn>;
  private constructor(ws: WebSocket, processus: ReturnType<typeof spawn>) {
    this.ws = ws;
    this.processus = processus;
    ws.onmessage = ({ data }) => {
      const m = JSON.parse(String(data));
      const attente = this.attentes.get(m.id);
      if (attente) {
        this.attentes.delete(m.id);
        if (m.error) attente.non(new Error(m.error.message));
        else attente.oui(m.result as never);
      } else this.evenements.get(m.method)?.();
    };
  }
  static async ouvrir(): Promise<Chrome> {
    const p = spawn(process.env.CHROME ?? "google-chrome", ["--headless=new", "--remote-debugging-port=0", `--user-data-dir=${mkdtempSync(path.join(tmpdir(), "video-"))}`, "--no-sandbox", "--hide-scrollbars", "--force-color-profile=srgb", "about:blank"], { stdio: ["ignore", "ignore", "pipe"] });
    const adresse = await new Promise<string>((oui, non) => {
      let recu = "";
      p.on("exit", () => non(new Error(`Chrome s'est arrêté : ${recu}`)));
      p.stderr!.on("data", (d) => {
        recu += d;
        const trouve = recu.match(/ws:\/\/\S+/);
        if (trouve) oui(trouve[0]);
      });
    });
    const ws = new WebSocket(adresse);
    await new Promise((oui) => (ws.onopen = oui));
    return new Chrome(ws, p);
  }
  envoyer<T = Record<string, never>>(method: string, params: object = {}, sessionId?: string): Promise<T> {
    const id = ++this.n;
    this.ws.send(JSON.stringify({ id, method, params, sessionId }));
    return new Promise((oui, non) => this.attentes.set(id, { oui, non }));
  }
  attendre(evenement: string): Promise<void> {
    return new Promise((oui) => this.evenements.set(evenement, oui));
  }
  fermer(): void {
    this.ws.close();
    this.processus.kill();
  }
}

async function filmer(video: Video, montage: Montage): Promise<void> {
  const html = path.join(mkdtempSync(path.join(tmpdir(), "page-")), "index.html");
  writeFileSync(html, page(video, montage.montees));
  const chrome = await Chrome.ouvrir();
  try {
    const { targetId } = await chrome.envoyer<{ targetId: string }>("Target.createTarget", { url: "about:blank" });
    const { sessionId } = await chrome.envoyer<{ sessionId: string }>("Target.attachToTarget", { targetId, flatten: true });
    await chrome.envoyer("Emulation.setDeviceMetricsOverride", { width: 1080, height: 1920, deviceScaleFactor: 1, mobile: false }, sessionId);
    await chrome.envoyer("Page.enable", {}, sessionId);
    const charge = chrome.attendre("Page.loadEventFired");
    await chrome.envoyer("Page.navigate", { url: pathToFileURL(html).href }, sessionId);
    await charge;
    const evaluer = async (expression: string) => {
      const r = await chrome.envoyer<{ result: { value: unknown }; exceptionDetails?: { exception?: { description?: string } } }>("Runtime.evaluate", { expression, awaitPromise: true, returnByValue: true }, sessionId);
      if (r.exceptionDetails) throw new Error(r.exceptionDetails.exception?.description ?? "Erreur dans la page.");
      return r.result.value;
    };
    await evaluer("document.fonts.ready.then(() => 1)");
    const image = async (t: number) => {
      await evaluer(`poser(${t})`);
      const { data } = await chrome.envoyer<{ data: string }>("Page.captureScreenshot", { format: "jpeg", quality: 93, optimizeForSpeed: true }, sessionId);
      return Buffer.from(data, "base64");
    };

    // Rien ne doit sortir de la zone lisible, ni déborder de sa boîte.
    for (const [i, s] of montage.montees.entries()) {
      await evaluer(`poser(${s.debut + s.duree - 0.01})`);
      const soucis = (await evaluer(`(() => {
        const cadre = document.querySelectorAll(".scene")[${i}].querySelector(".cadre");
        const mal = [];
        const r = cadre.getBoundingClientRect();
        if (r.top < 235 || r.bottom > 1540) mal.push("hauteur " + Math.round(r.top) + "-" + Math.round(r.bottom));
        for (const el of cadre.querySelectorAll("*")) {
          const b = el.getBoundingClientRect();
          if (b.width && (b.left < 60 || b.right > 985)) mal.push((el.className || el.tagName) + " " + Math.round(b.left) + "-" + Math.round(b.right));
        }
        return mal;
      })()`)) as string[];
      if (soucis.length) console.warn(`${video.id}, scène ${i + 1} : ${soucis.join(" ; ")}`);
    }

    const apercu = option("apercu");
    if (apercu) {
      const instants = apercu === "scenes" ? montage.montees.map((m) => m.debut + m.duree - 0.05) : apercu.split(",").map(Number);
      for (const [i, t] of instants.entries()) writeFileSync(path.join(sortie, `${video.id}.apercu-${i + 1}.jpg`), await image(t));
      return;
    }

    const son = mixer(montage);
    const wav = path.join(path.dirname(html), "son.f32");
    writeFileSync(wav, Buffer.from(son.buffer));
    const mp4 = path.join(sortie, `${video.id}${montage.parole.son ? "" : ".sans-voix"}.mp4`);
    const ffmpeg = spawn("ffmpeg", ["-y", "-v", "error", "-f", "image2pipe", "-c:v", "mjpeg", "-framerate", String(IPS), "-i", "pipe:0", "-f", "f32le", "-ar", String(HZ), "-ac", "1", "-i", wav,
      "-vf", "scale=out_color_matrix=bt709:out_range=tv,format=yuv420p", "-c:v", "libx264", "-preset", "medium", "-crf", "17", "-colorspace", "bt709", "-color_primaries", "bt709", "-color_trc", "bt709",
      "-af", "loudnorm=I=-14:TP=-1.5:LRA=11,aresample=44100", "-c:a", "aac", "-b:a", "192k", "-ac", "2", "-shortest", "-movflags", "+faststart", mp4], { stdio: ["pipe", "inherit", "inherit"] });
    const fini = new Promise<void>((oui, non) => ffmpeg.on("exit", (code) => (code === 0 ? oui() : non(new Error(`ffmpeg ${code}`)))));
    const total = Math.round(montage.duree * IPS);
    for (let i = 0; i < total; i++) {
      if (!ffmpeg.stdin.write(await image(i / IPS))) await new Promise((oui) => ffmpeg.stdin.once("drain", oui));
    }
    ffmpeg.stdin.end();
    await fini;
    console.log(`${mp4} : ${montage.duree.toFixed(1)} s`);
  } finally {
    chrome.fermer();
  }
}

for (const faire of VIDEOS) {
  const video = faire();
  if (option("seulement") && option("seulement") !== video.id) continue;
  const montage = await monter(video);
  console.log(video.id, montage.duree.toFixed(1), "s,", video.scenes.map((s) => s.voix).join(" ").length, "caractères");
  await filmer(video, montage);
}
