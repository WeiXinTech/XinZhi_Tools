/** SHA-256 of the server's generated /schema text when this SDK was built.
 * Regenerate after any server schema change: node --import tsx packages/xinzhi-cli/scripts/generate-schema-digest.mjs
 * When the live schema no longer matches this digest (and the user has not explicitly accepted it),
 * old-structure high-level writes are stopped and the SDK tells the user to upgrade. */
export const GENERATED_SCHEMA_DIGEST = "44e030d8dcd66b843e5afb05fbe296d5388e2868f703536d41a6aa1d8036d7f1";
