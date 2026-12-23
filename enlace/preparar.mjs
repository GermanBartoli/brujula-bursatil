import { cpSync, readdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";

const origen = "dist";
const destino = "enlace/dist";
cpSync("enlace/public", destino, { recursive: true });
cpSync(join(origen, "_headers"), join(destino, "_headers"));

// Solo se excluyen archivos de esta compilación. Los módulos nuevos con otro
// nombre siguen llegando al Worker mientras se actualiza el dominio de Pages.
const exclude = [];
for (const archivo of readdirSync(origen, { recursive: true }).sort()) {
  const ruta = "/" + archivo.replaceAll("\\", "/");
  if (!/^\/[a-zA-Z0-9_./-]+\.(css|js|png|jpg|webp|svg|woff2|txt|json)$/.test(ruta)) continue;
  if (ruta.startsWith("/api/") || ruta.startsWith("/_")) continue;
  if (exclude.length >= 99 || ruta.length > 100) continue;
  exclude.push(ruta);
  cpSync(join(origen, archivo), join(destino, archivo));
}
writeFileSync(join(destino, "_routes.json"), JSON.stringify({ version: 1, include: ["/*"], exclude }));
