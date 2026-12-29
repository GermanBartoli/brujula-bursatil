import { test } from "node:test";
import assert from "node:assert/strict";
import worker, {
  type Env,
  entityAsset,
  iaConCupo,
  marketaux,
  parseAnalysis,
} from "../worker/index.ts";
import { fetchOfficial } from "../worker/official.ts";
import {
  matchesCountry,
  currencyFor,
  parseListingQuery,
  matchesSearch,
  catalog,
} from "../src/catalog.ts";
import { quoteFor, emptyData, parseBackup } from "../src/portfolio.ts";
import { savePortfolio } from "../src/portfolioStorage.ts";
import { loadPreferences } from "../src/preferences.ts";
const base: Env = {
  ASSETS: { fetch: async () => new Response("sitio") },
  MARKETAUX_API_KEY: "ejemplo",
  CUOTA_IA: { prepare: () => ({ first: async () => ({ id: 1 }) }) } as unknown as D1Database,
};
const pedir = (ruta: string, entorno = base, cuerpo?: unknown, ip = "cliente") =>
  worker.fetch(
    new Request("https://ejemplo.test/api/" + ruta, {
      headers: { "CF-Connecting-IP": ip },
      ...(cuerpo === undefined
        ? {}
        : { method: "POST", body: typeof cuerpo === "string" ? cuerpo : JSON.stringify(cuerpo) }),
    }),
    entorno,
  );
const rechazar = { limit: async () => ({ success: false }) };
const aceptar = { limit: async () => ({ success: true }) };

test("Mercados, filtros y respaldos heredados preservan listas válidas", async () => {
  assert.ok(matchesCountry("jp", "asia"));
  assert.ok(!matchesCountry("us", "asia"));
  assert.equal(currencyFor("ar"), "ARS");
  assert.equal(currencyFor("zz"), "XXX");
  assert.equal(parseListingQuery("ETR:NVD.DE")?.symbol, "NVD");
  const nvidia = catalog.find((a) => a.id === "NASDAQ:NVDA")!;
  assert.ok(matchesSearch(nvidia, "nvid"));
  assert.throws(() => parseBackup(null), /respaldo/);
  const restaurado = parseBackup({
    ...emptyData(),
    watchlist: [nvidia],
    lists: null,
    assignments: { [nvidia.id]: "Principal", otro: "Fuera" },
    lastVisit: "ayer",
  });
  assert.deepEqual(restaurado.lists, ["Principal"]);
  assert.deepEqual(restaurado.assignments, { [nvidia.id]: "Principal" });
  assert.equal(restaurado.lastVisit, new Date(0).toISOString());
  const referencia = { symbol: nvidia.symbol, price: 30, change: null, volume: null };
  assert.equal(
    quoteFor(nvidia, { usa: [referencia], cedears: [], ccl: null, fetchedAt: "", warnings: [] }),
    referencia,
  );
  const locks = {
    request: async (_clave: string, fn: () => unknown) => fn(),
  } as unknown as LockManager;
  await assert.rejects(
    savePortfolio({ getItem: () => null, setItem: () => assert.fail() }, locks, {
      ...restaurado,
      lists: Array(31).fill("Otra"),
    }),
    /30 listas/,
  );
});
test("Preferencias conservadas y recuperación de JSON dañado", (t) => {
  const anterior = Object.getOwnPropertyDescriptor(globalThis, "localStorage");
  t.after(() => {
    if (anterior) Object.defineProperty(globalThis, "localStorage", anterior);
    else Reflect.deleteProperty(globalThis, "localStorage");
  });
  let valor = '{"theme":"claro"}';
  Object.defineProperty(globalThis, "localStorage", {
    configurable: true,
    value: { getItem: () => valor },
  });
  assert.equal(loadPreferences().theme, "claro");
  valor = "{";
  assert.equal(loadPreferences().theme, "oscuro");
});
test("Salud, cupo por origen y limpieza de las ventanas vencidas en memoria", async (t) => {
  assert.equal((await pedir("health")).status, 200);
  assert.equal((await pedir("otra", { ...base, API_LIMITER: rechazar })).status, 429);
  let ahora = Date.now();
  t.mock.method(Date, "now", () => ahora);
  for (let i = 0; i < 30; i++)
    assert.equal((await pedir("otra", base, undefined, "limitado")).status, 404);
  assert.equal((await pedir("otra", base, undefined, "limitado")).status, 429);
  for (let i = 0; i < 5002; i++) await pedir("otra", base, undefined, "ficticio-" + i);
  ahora += 61000;
  assert.equal((await pedir("otra", base, undefined, "limitado")).status, 404);
});
test("Inflación, cotizaciones internacionales y fuentes con fallos parciales", async (t) => {
  t.mock.method(globalThis, "fetch", async (entrada: RequestInfo | URL) => {
    const url = String(entrada);
    if (url.includes("/USA/"))
      return Response.json([
        {},
        [
          { date: "2026", value: 1.5 },
          { date: "ayer", value: null },
        ],
      ]);
    if (url.includes("/ARG/")) return Response.json([]);
    if (url.includes("/AAPL?"))
      return Response.json({
        chart: {
          result: [
            {
              meta: {
                symbol: "AAPL",
                regularMarketPrice: 20,
                regularMarketTime: 1760000000,
                currency: "USD",
                regularMarketChangePercent: 2,
              },
              indicators: { quote: [{ close: [null, 18, 20] }] },
            },
          ],
        },
      });
    if (url.includes("/MSFT?")) return Response.json({});
    if (url.includes("arg_cedears")) return Response.json([{ symbol: "NVDA", c: 50 }]);
    return new Response(null, { status: 503 });
  });
  assert.equal((await pedir("inflation?currency=JPY")).status, 502);
  assert.equal((await pedir("inflation?currency=XX")).status, 400);
  assert.equal((await pedir("inflation?currency=ARS")).status, 502);
  const ipc = (await (await pedir("inflation")).json()) as { data: unknown[] };
  assert.deepEqual(ipc.data, [{ year: 2026, value: 1.5 }]);
  const accion = (await (await pedir("instrument?id=NASDAQ:AAPL")).json()) as {
    quote: { change: number };
  };
  assert.equal(accion.quote.change, 2);
  assert.equal((await pedir("instrument?id=DESCONOCIDO:Z")).status, 400);
  assert.equal((await pedir("instrument?id=NASDAQ:MSFT")).status, 502);
  const lote = (await (await pedir("quotes?ids=NASDAQ:AAPL,NASDAQ:MSFT")).json()) as {
    warnings: string[];
  };
  assert.match(lote.warnings[0], /MSFT/);
  assert.equal((await pedir("catalog")).status, 200);
});
test("El buscador distingue listados locales, códigos no válidos y empresas asiáticas", async (t) => {
  t.mock.method(globalThis, "fetch", async (entrada: RequestInfo | URL) => {
    assert.equal(new URL(String(entrada)).searchParams.get("countries"), "cn,hk,jp,in");
    return Response.json({
      data: [{ symbol: "ZZ", name: "Ejemplo", country: "jp" }],
      meta: { found: 60 },
    });
  });
  assert.equal(entityAsset({ symbol: "!" }), null);
  assert.equal(entityAsset({ symbol: "ZXY", country: "us", name: "Prueba" })?.currency, "USD");
  for (const valor of ["x", "BOLSA:ZZ"])
    assert.equal((await pedir("search?q=" + valor)).status, 400);
  const buscar = async (q: string) =>
    (await (await pedir("search?q=" + q)).json()) as { data: { id: string }[]; hasMore: boolean };
  assert.equal((await buscar("US67066G1040&country=us")).data[0].id, "NASDAQ:NVDA");
  assert.deepEqual((await buscar("US67066G1040&page=2")).data, []);
  assert.deepEqual((await buscar("ETR:NVD&country=asia")).data, []);
  assert.deepEqual((await buscar("US67066G1040&country=asia")).data, []);
  assert.equal((await pedir("search?q=prueba&country=invalido")).status, 400);
  const resultado = await buscar("Ejemplo&country=asia");
  assert.equal(resultado.hasMore, true);
  assert.equal(resultado.data[0].id, "OTROS:ZZ");
});
test("Las cuotas agotadas y las respuestas ilegibles se comunican sin perder el estado HTTP", async () => {
  await assert.rejects(
    marketaux(base, "news/all", {}, async () => new Response("texto")),
    { status: 502 },
  );
  await assert.rejects(
    marketaux(base, "news/all", {}, async () => Response.json({}, { status: 429 })),
    { status: 429 },
  );
  await assert.rejects(iaConCupo(base).run("local", {}), { status: 503 });
  assert.throws(() => parseAnalysis({ resumen: "parcial" }), /incompleto/);
});
test("Noticias oficiales, verificación de dominios, sectores y fallos de la fuente alternativa", async (t) => {
  const rss =
    "<rss><item><title>Resultados</title><link>https://nvidianews.nvidia.com/news/results</link><pubDate>Fri, 06 Nov 2026 12:00:00 GMT</pubDate></item><item><title>Anterior</title><link>https://nvidianews.nvidia.com/news/prior</link><pubDate>Thu, 05 Nov 2026 12:00:00 GMT</pubDate></item></rss>";
  let fallo = false;
  t.mock.method(globalThis, "fetch", async (entrada: RequestInfo | URL) => {
    const url = new URL(String(entrada));
    if (fallo) return new Response(null, { status: 503 });
    if (url.hostname.includes("nvidia")) return new Response(rss);
    return Response.json({
      data: ["https://noticias.apple.com/hoy", "https://otros.test", "incorrecta"].map(
        (url, i) => ({ uuid: String(i), url, title: "US Treasury bonds" }),
      ),
    });
  });
  assert.equal((await pedir("news?official=INVENTADO")).status, 400);
  const noticias = async (ruta: string) =>
    (await (await pedir("news?" + ruta)).json()) as {
      data: { title: string }[];
      warnings: string[];
    };
  assert.equal((await noticias("official=NVDA")).data[0].title, "Resultados");
  assert.equal((await noticias("official=AAPL")).data.length, 1);
  assert.equal((await noticias("mode=sector&sector=Bonos%20del%20Tesoro")).data.length, 2);
  fallo = true;
  await assert.rejects(fetchOfficial("NVDA"), /HTTP 503/);
  assert.ok(
    (await noticias("symbols=AAPL")).warnings.some((w) => w.includes("alternativa tampoco")),
  );
});
test("El resumen y el análisis comprueban el formato, la vigencia de la noticia y las cuotas", async (t) => {
  const previa = Object.getOwnPropertyDescriptor(globalThis, "caches");
  t.after(() => {
    if (previa) Object.defineProperty(globalThis, "caches", previa);
    else Reflect.deleteProperty(globalThis, "caches");
  });
  Object.defineProperty(globalThis, "caches", {
    configurable: true,
    value: {
      default: {
        match: async (r: Request) =>
          r.url.endsWith("article%3Auno")
            ? Response.json({
                uuid: "uno",
                title: "Ejemplo",
                description: "Extracto",
                url: "https://ejemplo.test",
              })
            : undefined,
        put: async () => {},
      },
    },
  });
  const articulo = { uuid: "uno", symbol: "NVDA" },
    resumen = { ids: ["uno"], sector: "Prueba" };
  const analisis = {
    resumen: "Texto",
    sentimiento: "otro",
    relevancia: "otra",
    impacto: "variable",
    justificacion: "prueba",
  };
  let salida: unknown = { response: "Texto" };
  const env = { ...base, AI: { run: async () => salida }, API_LIMITER: aceptar };
  const limitado = { ...env, AI_LIMITER: rechazar };
  const post = (ruta: string, cuerpo: unknown, entorno: Env = env, ip = ruta) =>
    pedir(ruta, entorno, cuerpo, ip);
  for (const ruta of ["news-summary", "analyze", "portfolio-analysis"])
    assert.equal((await post(ruta, "{")).status, 400);
  assert.equal((await post("analyze", "á".repeat(501))).status, 413);
  assert.equal((await post("analyze", { ...articulo, symbol: "!" })).status, 400);
  assert.equal((await post("news-summary", { ...resumen, sector: 1 })).status, 400);
  for (const [ruta, peticion] of [
    ["news-summary", resumen],
    ["analyze", articulo],
  ] as const) {
    assert.equal((await post(ruta, peticion, base)).status, 503);
    assert.equal((await post(ruta, peticion, limitado, "bloqueado")).status, 429);
  }
  assert.equal((await post("news-summary", { ...resumen, ids: ["otro"] })).status, 404);
  assert.equal((await post("news-summary", resumen)).status, 200);
  salida = { response: "" };
  assert.equal((await post("news-summary", resumen)).status, 502);
  assert.equal((await post("news-summary", resumen)).status, 429);
  const globalBloqueado = {
    ...env,
    AI_LIMITER: { limit: async ({ key }: { key: string }) => ({ success: key !== "global" }) },
  };
  assert.equal((await post("analyze", articulo, globalBloqueado)).status, 429);
  assert.equal((await post("analyze", { ...articulo, uuid: "otro" })).status, 404);
  salida = { response: JSON.stringify(analisis) };
  const dato = await (await post("analyze", articulo)).json();
  assert.deepEqual(dato, { ...analisis, sentimiento: "neutral", relevancia: "media" });
  assert.equal((await post("analyze", articulo)).status, 200);
  assert.equal((await post("analyze", articulo)).status, 429);
  const cartera = {
    positions: [
      {
        symbol: "XYZ",
        exchange: "NASDAQ",
        sector: "Otro",
        currency: "USD",
        weight: 100,
        risk: "medio",
      },
    ],
  };
  assert.equal((await post("portfolio-analysis", cartera, limitado)).status, 429);
  salida = null;
  assert.equal((await post("portfolio-analysis", cartera)).status, 502);
  salida = { response: "Perfil" };
  assert.equal((await post("portfolio-analysis", cartera)).status, 200);
  assert.equal((await post("portfolio-analysis", cartera)).status, 429);
  assert.equal((await post("analyze", "null")).status, 400);
});

test("Filtra el mercado argentino y ordena titulares de dominios permitidos", async (t) => {
  const { fallbackNews } = await import("../worker/newsFallback.ts");
  t.mock.method(globalThis, "fetch", async (entrada: RequestInfo | URL) => {
    const url = new URL(String(entrada));
    if (url.pathname.includes("arg_stocks"))
      return Response.json([
        { symbol: "BMA.5", c: 101 },
        { symbol: "FICTICIO", c: 100 },
      ]);
    if (url.hostname !== "news.google.com") return Response.json([]);
    assert.match(url.searchParams.get("q") ?? "", /site:medio.test/);
    const item = (dia: string) =>
      "<item><title>Título " +
      dia +
      "</title><link>https://news.google.com/noticia/" +
      dia +
      '</link><source url="https://medio.test">Medio</source><pubDate>2026-11-' +
      dia +
      "T12:00:00Z</pubDate></item>";
    return new Response("<rss>" + item("01") + item("02") + "</rss>");
  });
  const m = (await (await pedir("market", base, undefined, "cotizaciones")).json()) as {
    argentina: { symbol: string }[];
  };
  assert.deepEqual(
    m.argentina.map((a) => a.symbol),
    ["BMA.5"],
  );
  const noticias = await fallbackNews([], "", ["medio.test"], "en,es", "");
  assert.deepEqual(
    noticias.map((n) => n.title),
    ["Título 02", "Título 01"],
  );
});
