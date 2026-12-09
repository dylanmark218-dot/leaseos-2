import { USAGE_INTENTS } from "../../../../server/_core/externalDataRegistry";
import { ALL_DATA_SOURCES, sourceLicenceLookup } from "../../../../server/_core/externalSourceSeeds";

const [sourceKey, requestedIntent, ...extra] = process.argv.slice(2);
const intent = USAGE_INTENTS.find(value => value === requestedIntent);
if (!sourceKey || !intent || extra.length) {
  console.error(`Usage: lookup.ts <sourceKey> <${USAGE_INTENTS.join("|")}>`);
  process.exitCode = 2;
} else {
  const source = ALL_DATA_SOURCES.find(row => row.sourceKey === sourceKey);
  if (source) {
    console.log(JSON.stringify({ origin: "repository_seed", ...sourceLicenceLookup(source, intent) }, null, 2));
  } else {
    console.error(`Unknown repository source: ${sourceKey}`);
    process.exitCode = 1;
  }
}
