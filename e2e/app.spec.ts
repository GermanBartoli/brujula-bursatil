import { test, expect, type Page } from "@playwright/test";
import { catalog, cedearSeeds } from "../src/catalog";
import { emptyData } from "../src/portfolio";

test("Dos pestañas sincronizan sus cambios sin reemplazar listas ajenas", async ({ page, context }) => {
  await page.goto("/ajustes");
  const other = await context.newPage();
  await other.route("**/api/**", route => route.fulfill({ json: { data: [], warnings: [] } }));
  await other.route("https://www.tradingview-widget.com/embed-widget/**", route => route.abort());
  await other.goto("/ajustes");
  await page.getByLabel("Nombre de la lista").fill("Primera pestaña");
  await other.getByLabel("Nombre de la lista").fill("Segunda pestaña");
  await Promise.all([
    page.getByRole("button", { name: "Crear", exact: true }).click(),
    other.getByRole("button", { name: "Crear", exact: true }).click(),
  ]);
  for (const tab of [page, other]) {
    await expect(tab.getByLabel("Eliminar lista Primera pestaña")).toBeVisible();
    await expect(tab.getByLabel("Eliminar lista Segunda pestaña")).toBeVisible();
  }
  await page.reload();
  await expect(page.getByLabel("Eliminar lista Segunda pestaña")).toBeVisible();
  await other.close();
});

test("El instrumento 501 se rechaza con un aviso y conserva un guardado legible", async ({ page }) => {
  const data = emptyData();
  data.watchlist = Array.from({ length: 500 }, (_, i) => ({ ...catalog[0], id: `PRUEBA${i}`, symbol: `P${i}` }));
  await page.evaluate(data => localStorage.setItem("brujula-bursatil:v1", JSON.stringify(data)), data);
  await page.reload();
  await page.getByRole("button", { name: "Agregar acción", exact: true }).click();
  await page.getByRole("button", { name: `Seguir ${catalog[0].symbol} ${catalog[0].exchange}`, exact: true }).click();
  await expect(page.getByRole("dialog").getByRole("alert")).toContainText("500");
  await page.keyboard.press("Escape");
  await page.reload();
  const saved = await page.evaluate(() => JSON.parse(localStorage.getItem("brujula-bursatil:v1")!));
  expect(saved.watchlist).toHaveLength(500);
  await expect(page.getByText("No se pudo leer tu guardado local.", { exact: false })).toHaveCount(0);
});
test.beforeEach(async ({ page }) => {
  await page.route("**/api/**", async (route) => {
    const path = new URL(route.request().url()).pathname;
    const body =
      path === "/api/market"
        ? {
            usa: [
              { symbol: "NVDA", price: 150, change: 2, volume: 100 },
              { symbol: "AAPL", price: 200, change: -1, volume: 200 },
            ],
            cedears: [],
            ccl: 1000,
            fetchedAt: new Date().toISOString(),
            warnings: [],
          }
        : path === "/api/news"
          ? { data: [], fetchedAt: "", source: "Marketaux" }
          : path === "/api/catalog"
            ? { data: [...catalog, ...cedearSeeds] }
            : { data: [], hasMore: false };
    await route.fulfill({ json: body });
  });
  await page.route("https://www.tradingview-widget.com/embed-widget/**", (route) => route.abort());
  await page.goto("/");
});
test("Registra una posición, persiste al recargar y exporta respaldo", async ({
  page,
}) => {
  await page
    .getByRole("button", { name: "Agregar acción", exact: true })
    .click();
  await page
    .getByRole("button", { name: "Registrar", exact: true })
    .first()
    .click();
  await page.getByLabel("Cantidad de títulos").fill("10");
  await page.getByLabel(/Precio promedio/).fill("100");
  await page.getByRole("button", { name: "Guardar posición" }).click();
  await expect(page.getByRole("status")).toContainText("Posición guardada");
  await page.reload();
  const saved = await page.evaluate(() =>
    JSON.parse(localStorage.getItem("brujula-bursatil:v1")!),
  );
  expect(saved.positions[0].quantity).toBe(10);
  if (await page.getByRole("button", { name: "Abrir menú" }).isVisible())
    await page.getByRole("button", { name: "Abrir menú" }).click();
  await page.getByRole("button", { name: "Preferencias y respaldo" }).click();
  const download = page.waitForEvent("download");
  await page.getByRole("button", { name: "Exportar respaldo" }).click();
  expect((await download).suggestedFilename()).toMatch(/brujula-respaldo/);
});
test("La barra lateral y el radar se distinguen y el menú devuelve el foco", async ({ page }) => {
  const radar = page.getByRole("complementary", { name: "Tu radar" });
  await expect(radar).toBeVisible();
  const menu = page.getByRole("complementary", { name: "Espacio personal" });
  const abrir = page.getByRole("button", { name: "Abrir menú" });
  if (await abrir.isVisible()) {
    await abrir.press("Enter");
    await expect(menu.getByRole("navigation")).toBeVisible();
    await expect(menu.locator("nav button.active")).toBeFocused();
    await page.keyboard.press("Escape");
    await expect(menu).toBeHidden();
    await expect(abrir).toBeFocused();
  } else {
    await expect(menu).toBeVisible();
    await expect(page.getByRole("complementary")).toHaveCount(2);
  }
});
test("El aviso sin coincidencias pertenece a los resultados del mercado", async ({ page }) => {
  await page.goto("/mercados");
  await page.getByLabel("Buscar acciones", { exact: true }).fill("sin-coincidencias-de-prueba");
  await expect(page.getByRole("heading", { name: "Resultados de la búsqueda", level: 2 })).toHaveCount(1);
  await expect(page.getByRole("heading", { name: "No encontramos coincidencias", level: 3 })).toBeVisible();
});
test("La pantalla no desborda horizontalmente y el buscador es accesible por teclado", async ({
  page,
}) => {
  await expect(
    page.getByRole("heading", { name: "Tu próximo horizonte." }),
  ).toBeVisible();
  expect(
    await page.evaluate(
      () => document.documentElement.scrollWidth <= window.innerWidth,
    ),
  ).toBe(true);
  const agregar = page.getByRole("button", { name: "Agregar acción", exact: true });
  await agregar.press("Enter");
  await expect(page.getByRole("dialog")).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(page.getByRole("dialog")).toHaveCount(0);
  await expect(agregar).toBeFocused();
});
test("Importa un respaldo con confirmación y conserva los datos ante un archivo inválido", async ({
  page,
}) => {
  if (await page.getByRole("button", { name: "Abrir menú" }).isVisible())
    await page.getByRole("button", { name: "Abrir menú" }).click();
  await page.getByRole("button", { name: "Preferencias y respaldo" }).click();
  await page
    .locator("input[type=file]")
    .setInputFiles({
      name: "invalido.json",
      mimeType: "application/json",
      buffer: Buffer.from('{"version":99}'),
    });
  await expect(page.getByRole("status")).toContainText("incompatible");
  expect(
    await page.evaluate(
      () =>
        JSON.parse(localStorage.getItem("brujula-bursatil:v1")!).watchlist
          .length,
    ),
  ).toBe(3);
  const backup = {
    version: 1,
    watchlist: [catalog[0]],
    positions: [],
    currency: "ARS",
    lastVisit: "2026-01-01T00:00:00Z",
    lists: ["Principal"],
    assignments: {},
  };
  await page
    .locator("input[type=file]")
    .setInputFiles({
      name: "respaldo.json",
      mimeType: "application/json",
      buffer: Buffer.from(JSON.stringify(backup)),
    });
  await expect(page.getByRole("dialog")).toBeVisible();
  expect(
    await page.evaluate(
      () =>
        JSON.parse(localStorage.getItem("brujula-bursatil:v1")!).watchlist
          .length,
    ),
  ).toBe(3);
  await page.getByRole("button", { name: "Reemplazar e importar" }).click();
  await expect(page.getByRole("status")).toContainText("Respaldo importado");
  expect(
    await page.evaluate(
      () =>
        JSON.parse(localStorage.getItem("brujula-bursatil:v1")!).watchlist
          .length,
    ),
  ).toBe(1);
});

test("Las secciones conservan su URL al recargar y al navegar atrás y adelante", async ({ page }) => {
  await page.goto("/analisis");
  await expect(page.getByRole("button", { name: "Buscar otro ticker" })).toBeVisible();
  if (await page.getByRole("button", { name: "Abrir menú" }).isVisible())
    await page.getByRole("button", { name: "Abrir menú" }).click();
  await page.getByRole("button", { name: "Mi cartera", exact: true }).click();
  await expect(page).toHaveURL(/\/cartera$/);
  await page.reload();
  await expect(page).toHaveURL(/\/cartera$/);
  await page.goBack();
  await expect(page.getByRole("button", { name: "Buscar otro ticker" })).toBeVisible();
  await page.goForward();
  await expect(page).toHaveURL(/\/cartera$/);
});

test("Permite analizar otro ticker sin registrar una posición", async ({ page }) => {
  await page.goto("/analisis");
  await page.getByRole("button", { name: "Buscar otro ticker" }).click();
  await page.getByRole("textbox", { name: "Buscar instrumento" }).fill("AAPL");
  await page.locator(".search-result").filter({ hasText: "Apple" }).first().getByRole("button", { name: "Analizar", exact: true }).click();
  await expect(page.getByRole("heading", { name: "Apple · AAPL", exact: true })).toBeVisible();
  await expect(page.getByRole("dialog")).toHaveCount(0);
  await expect(page).toHaveURL(/\/analisis$/);
  expect(await page.evaluate(() => JSON.parse(localStorage.getItem("brujula-bursatil:v1")!).positions)).toHaveLength(0);
  const fundamentos = await leerMarco(page, "financials", "financials");
  expect(fundamentos.opciones.symbol).toBe("NASDAQ:AAPL");
  const tecnico = await leerMarco(page, "technical", "technical-analysis");
  expect(tecnico.opciones.symbol).toBe("NASDAQ:AAPL");
});

async function leerMarco(page: Page, tipo: string, recurso: string) {
  const contenedor = page.locator(".widget-" + tipo + " .tradingview-widget-container");
  await contenedor.scrollIntoViewIfNeeded();
  const marco = contenedor.locator("iframe");
  await expect(marco).toBeVisible();
  await expect(marco).toHaveAttribute("title", /.+ · TradingView/);
  await expect(marco).toHaveAttribute("referrerpolicy", "origin");
  const url = new URL((await marco.getAttribute("src"))!);
  expect(url.origin).toBe("https://www.tradingview-widget.com");
  expect(url.pathname).toBe("/embed-widget/" + recurso + "/");
  expect(url.searchParams.get("locale")).toBe("es");
  return { url, opciones: JSON.parse(decodeURIComponent(url.hash.slice(1))) };
}

test("El gráfico de TradingView se integra en un marco externo sin scripts en la cartera", async ({ page }) => {
  const { opciones } = await leerMarco(page, "chart", "advanced-chart");
  expect(opciones.symbol).toBeTruthy();
  expect(opciones.interval).toBe("D");
  await expect(page.locator('script[src*="tradingview"]')).toHaveCount(0);
});

test("El calendario y el perfil mantienen su configuración en marcos separados", async ({ page }) => {
  await page.goto("/calendario");
  const calendario = await leerMarco(page, "calendar", "events");
  expect(calendario.opciones.countryFilter.split(",")).toContain("ar");
  const perfil = await leerMarco(page, "profile", "symbol-profile");
  expect(perfil.url.searchParams.get("symbol")).toBeTruthy();
});
