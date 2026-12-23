/** SHA-256 of the server's generated /schema text when this SDK was built.
 * Regenerate after any server schema change: node --import tsx packages/xinzhi-cli/scripts/generate-schema-digest.mjs
 * When the live schema no longer matches this digest (and the user has not explicitly accepted it),
 * old-structure high-level writes are stopped and the SDK tells the user to upgrade. */
export const GENERATED_SCHEMA_DIGEST = "05c9143f44110b8f9017eb7d7202e9344e9b1db5d849491c13c4bf439f9f7ebc";
