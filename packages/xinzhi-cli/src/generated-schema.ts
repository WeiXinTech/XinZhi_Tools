/** SHA-256 of the server's generated /schema text when this SDK was built.
 * Regenerate after any server schema change: node --import tsx packages/xinzhi-cli/scripts/generate-schema-digest.mjs
 * When the live schema no longer matches this digest (and the user has not explicitly accepted it),
 * old-structure high-level writes are stopped and the SDK tells the user to upgrade. */
export const GENERATED_SCHEMA_DIGEST = "c5f6d961693197626efaec06761ead7e7a3849418880e44be1bb42a4afe8e066";
