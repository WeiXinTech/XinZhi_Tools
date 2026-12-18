/** SHA-256 of the server's generated /schema text when this SDK was built.
 * Regenerate after any server schema change: node --import tsx packages/xinzhi-xiezuo/scripts/generate-schema-digest.mjs
 * When the live schema no longer matches this digest (and the user has not explicitly accepted it),
 * old-structure high-level writes are stopped and the SDK tells the user to upgrade. */
export const GENERATED_SCHEMA_DIGEST = "9a20b3c370aa13d0e513f4d56f88650134a02ebf6b7f7ef924544a6cfc046d99";
