import { notFound } from "next/navigation";
import { AnalysisResult } from "@/components/result/analysis-result";
import { SiteHeader } from "@/components/site-header";
import { lockAnalysis } from "@/lib/analysis/lock";
import { HISTOIRES } from "@/video/histoires";

// DÉVELOPPEMENT UNIQUEMENT (extension .dev.tsx) : l'écran de résultat d'une
// offre inventée de video/histoires.ts, filmé par video/rendre.ts.
// /dev/tournage?histoire=1-mauvaise-conversation&page=3
export default async function TournagePage({ searchParams }: { searchParams: Promise<{ histoire?: string; page?: string }> }) {
  const { histoire, page } = await searchParams;
  const ecran = HISTOIRES.map((faire) => faire()).find((h) => h.id === histoire)?.pages[Number(page)];
  if (!ecran || Array.isArray(ecran) || ecran.ecran !== "resultat") notFound();
  return (
    <>
      <SiteHeader tone="marque" />
      <AnalysisResult analysis={lockAnalysis(ecran.resultat.analyse)} unlockHref="/connexion" />
    </>
  );
}
