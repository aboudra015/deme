import "dotenv/config";
import { closeDb } from "../src/db/client";
import { processTrials, syncAgentUsage } from "../src/server/billing/service";
import { runSlaCheck } from "../src/server/sla/service";

/** Tâche planifiée (toutes les 5 minutes) : SLA, fins d'essai, usage envoyé à Nafa Billing. */
async function main() {
  const sla = await runSlaCheck();
  const trials = await processTrials();
  const usage = await syncAgentUsage();
  console.log(
    `SLA : ${sla.warnings} alerte(s), ${sla.breaches} dépassement(s) · essais : ${trials.reminded} rappel(s), ${trials.expired} terminé(s) · usage : ${usage} abonnement(s)`,
  );
}

main()
  .catch((err) => {
    console.error(err);
    process.exitCode = 1;
  })
  .finally(closeDb);
