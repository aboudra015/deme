import "dotenv/config";
import { closeDb } from "../src/db/client";
import { runSlaCheck } from "../src/server/sla/service";

/** Tâche planifiée (toutes les 5 minutes) : alertes à 75 % et dépassements de SLA. */
runSlaCheck()
  .then((r) => console.log(`SLA : ${r.warnings} alerte(s), ${r.breaches} dépassement(s).`))
  .catch((err) => {
    console.error(err);
    process.exitCode = 1;
  })
  .finally(closeDb);
