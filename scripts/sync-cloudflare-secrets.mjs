import { execFileSync } from "node:child_process";
// Se ejecuta únicamente desde un entorno autenticado; no registra valores secretos.
const names = [
  "CLOUDFLARE_API_TOKEN",
  "CLOUDFLARE_ACCOUNT_ID",
  "MARKETAUX_API_KEY",
  "MARKETAUX_API_KEY_BACKUP",
  "MARKETAUX_API_KEY_THIRD",
];
for (const name of names)
  if (!process.env[name]) throw new Error(`Falta configurar ${name}.`);
const claves = Object.fromEntries(
  names.filter(n => n.startsWith("MARKETAUX")).map(n => [n, process.env[n]]),
);
// Las claves viajan por la entrada estándar y nunca se escriben en el repositorio.
execFileSync(process.execPath, ["node_modules/wrangler/bin/wrangler.js", "secret", "bulk"], {
  input: JSON.stringify(claves),
  stdio: ["pipe", "inherit", "inherit"],
});
