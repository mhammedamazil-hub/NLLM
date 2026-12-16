import { defineConfig, globalIgnores } from "eslint/config";
import nextCoreWebVitals from "eslint-config-next/core-web-vitals";

export default defineConfig([
  // Keep the starter on the flat config export that actually runs under the pinned ESLint/Next toolchain.
  ...nextCoreWebVitals,
  // Vendor-generated PDF worker and generated test evidence are not authored source.
  globalIgnores([".next/**", "out/**", "build/**", "next-env.d.ts", "public/pdf.worker.min.mjs", "artifacts/**"]),
]);
