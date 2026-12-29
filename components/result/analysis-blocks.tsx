import type { ReactNode } from "react";
import { CollapsibleSection, Section } from "@/components/result/section";
import {
  dealRecapRows,
  formatEurRange,
  SEVERITY_BADGE,
  SEVERITY_LABEL,
  sortByPriority,
} from "@/lib/display";
import { assumedDuration } from "@/lib/analysis/assumed-durations";
import type { UsageScenarios } from "@/lib/analysis/usage-scenarios";
import { legalNoticeView } from "@/lib/legal/fr";
import { rateTable } from "@/lib/rates/tables";
import type { Analysis } from "@/lib/schema";
import { DEVOILE_CLASSE, devoileDelai, type PlanDevoile } from "@/lib/ui/devoile";
import { cn } from "@/lib/utils";

// Mission #084 — blocs écrits par le modèle sur l'offre d'origine, affichés
// après un ou plusieurs tours : ils le disent, et les points dont le terme a
// changé depuis sont retirés (lib/negotiation/current.ts), nommés ici.
export type OriginOnly = { withdrawn: string[] };

function OriginNote() {
  return (
    <p className="text-small text-attenue">
      D&apos;après l&apos;offre d&apos;origine, avant l&apos;échange avec la marque. Ce bloc n&apos;est pas recalculé après
      les tours.
    </p>
  );
}

function Withdrawn({ origin }: { origin: OriginOnly }) {
  if (origin.withdrawn.length === 0) return null;
  return (
    <p className="text-small">
      Retiré, car le terme a changé pendant l&apos;échange avec la marque :{" "}
      {origin.withdrawn.map((label) => `« ${label} »`).join(", ")}.
    </p>
  );
}

// Après un tour (mission #084) : les termes actuels, et le bloc le dit. Le
// titre reste « Le deal proposé » : les hypothèses du moteur y renvoient.
export function DealRecap({ deal, updatedAtTurn = null }: { deal: Analysis["deal"]; updatedAtTurn?: number | null }) {
  const rows = dealRecapRows(deal);
  if (rows.length === 0) return null;
  return (
    // Mission #097 : replié. C'est la vérification de ce que l'outil a lu, on
    // la consulte une fois ; rien n'en est retiré.
    <CollapsibleSection
      title="Le deal proposé"
      hint={`Vérifie ce que l'outil a lu de l'offre : ${rows.length} points relevés.`}
    >
      {updatedAtTurn !== null ? <p className="text-small text-attenue">À jour des termes du tour {updatedAtTurn}.</p> : null}
      <dl className="flex flex-col divide-y divide-filet border-y border-filet">
        {rows.map((row) => (
          <div key={row.label} className="flex justify-between gap-4 py-2.5">
            <dt className="text-small text-attenue">{row.label}</dt>
            <dd className="text-right text-small font-semibold text-encre first-letter:uppercase">{row.value}</dd>
          </div>
        ))}
      </dl>
    </CollapsibleSection>
  );
}

// Mission #097 — condensé, pas replié : une ligne par point, l'explication à
// un clic. Le titre de chaque point reste visible, rien n'est retiré.
export function GoodPoints({ items, origin }: { items: Analysis["good_points"]; origin?: OriginOnly }) {
  if (items.length === 0 && !origin?.withdrawn.length) return null;
  return (
    <Section title="Ce qui est bon">
      {origin ? <OriginNote /> : null}
      <ul className="flex flex-col divide-y divide-filet border-y border-filet">
        {items.map((item) => (
          <li key={item.label}>
            <details className="py-2.5">
              <summary className="flex cursor-pointer list-none items-baseline gap-2 font-semibold text-encre focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-marque">
                <span aria-hidden className="details-chevron font-normal text-attenue">
                  ›
                </span>
                {item.label}
              </summary>
              <p className="mt-1 pl-5 text-small">{item.why}</p>
            </details>
          </li>
        ))}
      </ul>
      {origin ? <Withdrawn origin={origin} /> : null}
    </Section>
  );
}

export function NegotiateList({ items, origin }: { items: Analysis["negotiate"]; origin?: OriginOnly }) {
  if (items.length === 0 && !origin?.withdrawn.length) return null;
  return (
    <Section title="Ce qu'il faut négocier">
      {origin ? <OriginNote /> : null}
      <ol className="flex flex-col divide-y divide-filet">
        {sortByPriority(items).map((item, index) => {
          const impact = formatEurRange(item.eur_impact_low, item.eur_impact_high);
          return (
            <li key={item.label} className="grid grid-cols-[2.25rem_1fr] gap-x-3 py-3 first:pt-0">
              <span aria-hidden className="figures text-3xl leading-none text-attenue">
                {index + 1}
              </span>
              <div className="flex min-w-0 flex-col gap-1">
                <p className="font-semibold text-encre">{item.label}</p>
                {/* Ce que l'œil doit attraper : un cran au-dessus du titre du point. */}
                {impact ? <p className="figures text-2xl leading-tight text-encre">+ {impact}</p> : null}
                <p className="text-small">{item.why}</p>
              </div>
            </li>
          );
        })}
      </ol>
      {origin ? <Withdrawn origin={origin} /> : null}
    </Section>
  );
}

export function RedFlags({ items, origin }: { items: Analysis["red_flags"]; origin?: OriginOnly }) {
  if (items.length === 0 && !origin?.withdrawn.length) return null;
  return (
    <Section title="Red flags">
      {origin ? <OriginNote /> : null}
      <ul className="flex flex-col divide-y divide-filet">
        {items.map((item) => {
          // Mission #097 — le titre et la gravité restent visibles dans tous les
          // cas. Seule l'explication d'un point non grave se replie : un
          // « Grave » se lit en entier, sans geste.
          const serious = item.severity === "high";
          // <span> et non <p> : ce titre se retrouve dans un <summary>, dont le
          // contenu doit rester du contenu de phrase.
          const head = (
            <>
              <span className="headline text-h3 text-encre">{item.label}</span>
              <span
                className={cn(
                  "inline-flex w-fit shrink-0 rounded-pill px-2.5 py-0.5 text-xs font-bold whitespace-nowrap",
                  SEVERITY_BADGE[item.severity],
                )}
              >
                {SEVERITY_LABEL[item.severity]}
              </span>
            </>
          );
          return (
            <li key={item.label} className="flex flex-col gap-1.5 py-3 first:pt-0">
              {serious ? (
                <>
                  <div className="flex flex-wrap items-center justify-between gap-2">{head}</div>
                  <p className="text-small">{item.why}</p>
                </>
              ) : (
                <details>
                  <summary className="flex cursor-pointer list-none flex-wrap items-center justify-between gap-2 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-marque">
                    <span className="flex items-baseline gap-2">
                      <span aria-hidden className="details-chevron text-attenue">
                        ›
                      </span>
                      {head}
                    </span>
                  </summary>
                  <p className="mt-1.5 pl-5 text-small">{item.why}</p>
                </details>
              )}
            </li>
          );
        })}
      </ul>
      {origin ? <Withdrawn origin={origin} /> : null}
    </Section>
  );
}

// Mission #097 — replié, avec un résumé visible : ce qui décide d'ouvrir, ce
// sont les mentions qui manquent. Le texte de loi, lui, se lit une fois.
export function LegalNotice({ legal }: { legal: Analysis["fr_legal"] }) {
  if (!legal.applicable) return null;
  // Mission #100, point 3, renforcée par #104, A2 — vu en production : « 4
  // mentions obligatoires absentes » et quatre puces vides. Une entrée qui ne
  // s'affiche pas n'est pas une mention : elle n'est ni rendue, ni comptée. Le
  // nombre annoncé et les puces sortent de la MÊME liste, filtrée par la même
  // fonction que le calcul (lib/legal/fr.ts).
  // Mission #115, B1 — un seul objet : la liste rendue EST celle qui a été
  // comptée. Le composant ne recompte rien et ne refiltre rien.
  // Mission #214 — DEUX LISTES, UN SEUL RÉSUMÉ. Les mentions du contrat écrit
  // ne s'affichent que dans le champ de la loi du 9 juin 2023 ; le volet
  // L131-3, lui, s'affiche dès qu'il y a cession de droits. Le composant ne
  // décide ni l'un ni l'autre : les deux listes et le résumé sortent du même
  // objet, comme la #115 l'exige.
  const { clauses, rights, rightsTransfer, hint } = legalNoticeView(legal);
  return (
    <CollapsibleSection title="Bon à savoir côté loi française" hint={hint}>
      <div className="flex flex-col gap-2 text-small">
        <p>{legal.note}</p>
        {clauses.length > 0 ? (
          <div>
            <p className="font-semibold text-encre">Mentions absentes de l&apos;offre :</p>
            <ul className="list-disc pl-5">
              {clauses.map((clause) => (
                <li key={clause}>{clause}</li>
              ))}
            </ul>
          </div>
        ) : null}
        {rightsTransfer && rights.length > 0 ? (
          <div>
            <p className="font-semibold text-encre">Cession de droits — ce que l&apos;offre ne délimite pas :</p>
            <ul className="list-disc pl-5">
              {rights.map((clause) => (
                <li key={clause}>{clause}</li>
              ))}
            </ul>
          </div>
        ) : null}
        <p className="text-xs text-attenue">Information générale, pas un conseil juridique.</p>
      </div>
    </CollapsibleSection>
  );
}

// children : le choix du niveau, posé au-dessus de la fourchette qu'il change.
// counterSame (mission #082) : la contre-offre est exactement la fourchette
// (offre sous le bas de la fourchette, lib/analysis/anchoring.ts). Une seule
// ligne alors, qui le dit, plutôt que deux fois le même chiffre.
export function Estimate({
  estimate,
  children,
  counterSame = false,
  devoile = null,
  scenarios = null,
}: {
  estimate: Analysis["estimate"];
  children?: ReactNode;
  counterSame?: boolean;
  // Positions du dévoilement échelonné (lib/ui/devoile.ts). null : aucune
  // séquence, le bloc s'affiche d'un coup comme avant. Purement
  // présentationnel — aucun chiffre ne dépend de ce paramètre.
  devoile?: PlanDevoile | null;
  // Mission #217 : prix selon l'usage, quand la marque ne le dit pas.
  scenarios?: UsageScenarios | null;
}) {
  const base = formatEurRange(estimate.base_low, estimate.base_high);
  const total = formatEurRange(estimate.total_low, estimate.total_high);
  // Les classes de la ligne, plus son tour de dévoilement s'il en a un. Les
  // positions viennent de planDevoile, qui applique les MÊMES conditions de
  // rendu que ci-dessous : une ligne absente ne laisse pas de trou de 90 ms.
  const ligne = (classes: string, position?: number | null) =>
    position === null || position === undefined
      ? { className: classes }
      : { className: cn(classes, DEVOILE_CLASSE), style: devoileDelai(position) };
  return (
    <Section title="Ce que ça vaut">
      <div className="flex flex-col gap-5">
        {children}
        {total ? (
          <div className="flex flex-col gap-1">
            <p className="text-small text-attenue">
              {counterSame ? "Fourchette estimée, et ta contre-offre" : scenarios ? "Fourchette estimée, hors droits de publicité" : "Fourchette estimée"}
            </p>
            <p className="figures text-5xl leading-none text-encre sm:text-6xl">{total}</p>
          </div>
        ) : null}

        {scenarios ? <UsagePrices scenarios={scenarios} /> : null}

        {total && base ? (
          <div className="flex flex-col gap-2 border-l-2 border-marque pl-3 text-small" aria-label="Comment lire la fourchette">
            <p className="font-semibold text-encre">Pourquoi cet écart ?</p>
            <p>
              <strong className="text-encre">En bas</strong>, la création et les suppléments sont chiffrés au bas de leurs repères.
              {" "}<strong className="text-encre">En haut</strong>, ce sont les mêmes contenus et conditions, chiffrés au haut de ces repères.
            </p>
            <p>
              La création va déjà de <strong className="text-encre tabular-nums">{base}</strong>.
              {estimate.lines.length > 0
                ? ` Sont aussi compris dans les deux montants : ${estimate.lines.map((line) => (assumedDuration(line.label, estimate.assumptions) ? `${line.label} (durée supposée)` : line.label)).join(", ")}.`
                : " Aucun supplément n'est chiffré dans cette offre."}
            </p>
            <p className="text-attenue">L&apos;outil ne choisit pas un montant précis entre les deux : aucun critère caché ne fait basculer d&apos;une borne à l&apos;autre. Tu peux défendre le haut pour ce même périmètre.</p>
          </div>
        ) : null}

        <dl className="flex flex-col divide-y divide-filet border-y border-filet text-small">
          {base ? (
            <div {...ligne("flex justify-between gap-4 py-2", devoile?.creation)}>
              <dt className="text-attenue">Création (base)</dt>
              <dd className="text-right font-semibold text-encre tabular-nums">{base}</dd>
            </div>
          ) : null}
          {/* Libellé et montant en euros seulement. Les pourcentages et tarifs
              unitaires (line.low, line.high) restent dans les données pour le
              calcul et le débogage : ils n'apprennent rien à une créatrice. */}
          {estimate.lines.map((line, index) => {
            // Mission #218 — une durée que la marque n'a pas écrite se dit SUR
            // la ligne qu'elle chiffre. Dans la seule liste « Hypothèses », plus
            // bas, « Exclusivité 3 mois » se lisait comme un terme de l'offre.
            const assumed = assumedDuration(line.label, estimate.assumptions);
            return (
              <div key={line.label} {...ligne("flex justify-between gap-4 py-2", devoile?.lignes[index])}>
                <dt className="text-attenue">
                  {line.label}
                  {assumed ? <span className="block font-semibold text-encre">{assumed}</span> : null}
                </dt>
                <dd className="text-right font-semibold whitespace-nowrap text-encre tabular-nums">
                  + {formatEurRange(line.eur_low, line.eur_high)}
                </dd>
              </div>
            );
          })}
          {total ? (
            <div {...ligne("flex justify-between gap-4 py-2 font-bold text-encre", devoile?.total)}>
              <dt>Total</dt>
              <dd className="text-right tabular-nums">{total}</dd>
            </div>
          ) : null}
        </dl>

        <Assumptions items={estimate.assumptions} />

        <p className="text-xs text-attenue">
          Estimation fondée sur des benchmarks de marché, pas un tarif officiel.
          {" "}
          Table de tarifs <span className="tabular-nums">{estimate.rate_table_version}</span>.
        </p>
        {/* Mission #085 : la version affichée est toujours celle des chiffres.
            Disparue du code : on ne lui substitue pas la table actuelle, on le dit. */}
        {rateTable(estimate.rate_table_version) === null ? (
          <p role="note" className="border-l-4 border-encre py-1 pl-3 text-small">
            La table {estimate.rate_table_version} n&apos;existe plus dans l&apos;outil. Ces chiffres sont ceux calculés le
            jour de l&apos;analyse : ils ne sont plus recalculés, ni au changement de niveau, ni après les tours de
            négociation.
          </p>
        ) : null}
      </div>
    </Section>
  );
}

// Mission #217 — le même travail, chiffré selon ce que la marque en fera
// (lib/analysis/usage-scenarios.ts). Aucune ligne n'est mise en avant : aucune
// n'est supposée.
function UsagePrices({ scenarios }: { scenarios: UsageScenarios }) {
  return (
    <div data-usage-prices className="flex flex-col gap-2 text-small">
      <p className="font-semibold text-encre">Ce que ça vaut selon ce que la marque en fera</p>
      {scenarios.singleContent ? <p>Pour un seul contenu : la marque ne dit pas combien elle en veut.</p> : null}
      <dl className="flex flex-col divide-y divide-filet border-y border-filet">
        {scenarios.rows.map((row) => (
          <div key={row.label} className="flex justify-between gap-4 py-2">
            <dt className="text-encre">{row.label}</dt>
            <dd className="text-right font-semibold whitespace-nowrap text-encre tabular-nums">{formatEurRange(row.low, row.high)}</dd>
          </div>
        ))}
      </dl>
      <p className="text-attenue">
        Une republication sur les comptes de la marque, sans publicité et jusqu&apos;à 12 mois, est déjà comprise dans
        la première ligne.
      </p>
    </div>
  );
}

// Hypothèses retenues par l'analyse. Rendu dans le bloc Estimation, et aussi
// seul quand l'offre est incomplète (mission #062, D1) : ce bloc n'est alors
// pas affiché, et l'avertissement de texte tronqué disparaissait avec lui.
export function Assumptions({ items }: { items: readonly string[] }) {
  if (items.length === 0) return null;
  return (
    <div className="text-small">
      <p className="font-semibold text-encre">Hypothèses</p>
      <ul className="list-disc pl-5">
        {items.map((assumption) => (
          <li key={assumption}>{assumption}</li>
        ))}
      </ul>
    </div>
  );
}
