import { getCloudProvider } from "../../config/providerCatalog";
import { getLocalRunner } from "../../config/localRunnerCatalog";

/** A provider id as the person knows it. */
export function providerLabel(id: string): string {
  return getCloudProvider(id)?.name ?? getLocalRunner(id)?.name ?? id;
}

