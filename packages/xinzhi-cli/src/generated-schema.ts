/** SHA-256 of the server's generated /schema text when this SDK was built.
 * Regenerate after any server schema change: node --import tsx packages/xinzhi-cli/scripts/generate-schema-digest.mjs
 * When the live schema no longer matches this digest (and the user has not explicitly accepted it),
 * old-structure high-level writes are stopped and the SDK tells the user to upgrade. */
export const GENERATED_SCHEMA_DIGEST = "e233e9bb66894bf1babcff9950a5e391745506f4c91b3f16421175a4f349d415";
