import { spawn } from "node:child_process";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";

// Chrome piloté par son protocole, sans dépendance npm.

export type Onglet = {
  aller(url: string): Promise<void>;
  evaluer<T>(expression: string): Promise<T>;
  attendre(expression: string): Promise<void>;
  photo(format: "jpeg" | "png"): Promise<Buffer>;
  ecrire(texte: string): Promise<void>;
  fermer(): void;
};

export async function ouvrir(largeur: number, hauteur: number, echelle = 1): Promise<Onglet> {
  const processus = spawn(
    process.env.CHROME ?? "google-chrome",
    ["--headless=new", "--remote-debugging-port=0", `--user-data-dir=${mkdtempSync(path.join(tmpdir(), "video-"))}`, "--no-sandbox", "--hide-scrollbars", "--force-color-profile=srgb", "--use-angle=swiftshader", "--enable-unsafe-swiftshader", "--ignore-gpu-blocklist", "--allow-file-access-from-files", "about:blank"],
    { stdio: ["ignore", "ignore", "pipe"] },
  );
  const adresse = await new Promise<string>((oui, non) => {
    let recu = "";
    processus.on("exit", () => non(new Error(`Chrome s'est arrêté : ${recu}`)));
    processus.stderr!.on("data", (d) => {
      recu += d;
      const trouve = recu.match(/ws:\/\/\S+/);
      if (trouve) oui(trouve[0]);
    });
  });
  const ws = new WebSocket(adresse);
  await new Promise((oui) => (ws.onopen = oui));

  let n = 0;
  let session: string | undefined = undefined;
  const attentes = new Map<number, { oui: (r: never) => void; non: (e: Error) => void }>();
  let charge = () => {};
  ws.onmessage = ({ data }) => {
    const m = JSON.parse(String(data));
    if (m.method === "Page.loadEventFired") charge();
    if (m.method === "Runtime.exceptionThrown") console.error("Page :", m.params.exceptionDetails.exception?.description ?? m.params.exceptionDetails.text);
    const attente = attentes.get(m.id);
    if (!attente) return;
    attentes.delete(m.id);
    if (m.error) attente.non(new Error(m.error.message));
    else attente.oui(m.result as never);
  };
  const envoyer = <T = unknown>(method: string, params: object = {}): Promise<T> => {
    const id = ++n;
    ws.send(JSON.stringify({ id, method, params, sessionId: session }));
    return new Promise((oui, non) => attentes.set(id, { oui, non }));
  };

  const { targetId } = await envoyer<{ targetId: string }>("Target.createTarget", { url: "about:blank" });
  session = (await envoyer<{ sessionId: string }>("Target.attachToTarget", { targetId, flatten: true })).sessionId;
  await envoyer("Emulation.setDeviceMetricsOverride", { width: largeur, height: hauteur, deviceScaleFactor: echelle, mobile: echelle > 1 });
  await envoyer("Page.enable");
  await envoyer("Runtime.enable");

  async function evaluer<T>(expression: string): Promise<T> {
    const r = await envoyer<{ result: { value: T }; exceptionDetails?: { exception?: { description?: string } } }>("Runtime.evaluate", { expression, awaitPromise: true, returnByValue: true });
    if (r.exceptionDetails) throw new Error(r.exceptionDetails.exception?.description ?? "Erreur dans la page.");
    return r.result.value;
  }
  return {
    evaluer,
    async aller(url) {
      const fini = new Promise<void>((oui) => (charge = oui));
      await envoyer("Page.navigate", { url });
      await fini;
    },
    async attendre(expression) {
      for (let essai = 0; essai < 300; essai++) {
        if (await evaluer<boolean>(`!!(${expression})`)) return;
        await new Promise((oui) => setTimeout(oui, 100));
      }
      throw new Error(`Jamais vrai en 30 s : ${expression}`);
    },
    async photo(format) {
      const { data } = await envoyer<{ data: string }>("Page.captureScreenshot", { format, optimizeForSpeed: true, ...(format === "jpeg" && { quality: 92 }) });
      return Buffer.from(data, "base64");
    },
    async ecrire(texte) {
      await envoyer("Input.insertText", { text: texte });
    },
    fermer() {
      ws.close();
      processus.kill();
    },
  };
}
