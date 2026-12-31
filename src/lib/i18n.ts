export type Locale = "en" | "es" | "fr";

export interface DashboardCopy {
  navHashIndex: string;
  navPoolDashboard: string;
  navDocs: string;
  navProCalculator: string;
  spotBarDelayed: string;
  spotBarLive: string;
  spotBarNet: string;
  heroTitle: string;
  heroSubtitle: string;
  regimeRentHash: string;
  regimeNeutral: string;
  regimeBuySpot: string;
  kpiP50Label: string;
  kpiHashpriceLabel: string;
  kpiNetworkYieldLabel: string;
  kpiSpreadLabel: string;
  kpiUtilLabel: string;
  chartTitle: string;
  chartSubtitle: string;
  sheetTitle: string;
  sheetDescPrefix: string;
  sheetDescSuffix: string;
  sheetOpen: string;
  sheetDownload: string;
  proTitle: string;
  proBadge: string;
  proDesc: string;
  proBullet1: string;
  proBullet2: string;
  proBullet3: string;
  proLaunch: string;
}

export const DASHBOARD_COPY: Record<Locale, DashboardCopy> = {
  en: {
    navHashIndex: "Hash Index",
    navPoolDashboard: "Pool Dashboard",
    navDocs: "Docs",
    navProCalculator: "Pro Calculator",
    spotBarDelayed: "Delayed",
    spotBarLive: "Live",
    spotBarNet: "Net",
    heroTitle: "Arc Hash Index",
    heroSubtitle:
      "Blake2b rental clearing rates (xbt_blake2b) benchmarked against Bitcoin XBT hashprice.",
    regimeRentHash: "Rent Hash Regime",
    regimeNeutral: "Neutral Regime",
    regimeBuySpot: "Buy Spot Regime",
    kpiP50Label: "P50 Clearing Rate",
    kpiHashpriceLabel: "Hashprice",
    kpiNetworkYieldLabel: "Network Yield",
    kpiSpreadLabel: "Spread vs. Yield",
    kpiUtilLabel: "Utilization Rate",
    chartTitle: "Hashprice vs. P50 Clearing Rate",
    chartSubtitle: "Delayed 30 min · Independent XBT (Blake2b) order-book median benchmark",
    sheetTitle: "Free Google Sheets Live CSV Feed",
    sheetDescPrefix: "Pull delayed",
    sheetDescSuffix: "survey observations straight into your own spreadsheet model.",
    sheetOpen: "Open Google Sheet",
    sheetDownload: "Download CSV",
    proTitle: "Pro Web Calculator",
    proBadge: "Wallet-Gated",
    proDesc: "Real-time XBT wallet-gated arbitrage calculator with zero delay.",
    proBullet1: "Full real-time P10–P90 distribution matrix & P25 bargain scanner",
    proBullet2: "Live delivered vs. posted efficiency & RPI reliability telemetry",
    proBullet3: "Interactive break-even XBT/BTC, spread %, and net daily profit engine",
    proLaunch: "Launch Pro Calculator",
  },
  es: {
    navHashIndex: "Índice Hash",
    navPoolDashboard: "Panel del Pool",
    navDocs: "Docs",
    navProCalculator: "Calculadora Pro",
    spotBarDelayed: "Retraso",
    spotBarLive: "En vivo",
    spotBarNet: "Red",
    heroTitle: "Arc Hash Index",
    heroSubtitle:
      "Tarifas de alquiler Blake2b (xbt_blake2b) comparadas frente al hashprice de Bitcoin XBT.",
    regimeRentHash: "Régimen Rent Hash",
    regimeNeutral: "Régimen Neutral",
    regimeBuySpot: "Régimen Buy Spot",
    kpiP50Label: "Tarifa P50",
    kpiHashpriceLabel: "Hashprice",
    kpiNetworkYieldLabel: "Rendimiento de Red",
    kpiSpreadLabel: "Spread vs. Rendimiento",
    kpiUtilLabel: "Tasa de Utilización",
    chartTitle: "Hashprice vs. Tarifa P50",
    chartSubtitle: "Retraso de 30 min · Mediana del libro de órdenes XBT (Blake2b)",
    sheetTitle: "Feed CSV en Vivo para Google Sheets",
    sheetDescPrefix: "Importa observaciones retrasadas de",
    sheetDescSuffix: "directamente a tu hoja de cálculo.",
    sheetOpen: "Abrir Google Sheet",
    sheetDownload: "Descargar CSV",
    proTitle: "Calculadora Web Pro",
    proBadge: "Acceso por Wallet",
    proDesc: "Calculadora de arbitraje XBT en tiempo real sin retraso.",
    proBullet1: "Matriz P10–P90 en tiempo real y escáner de ofertas P25",
    proBullet2: "Telemetría en vivo de eficiencia entregada y confiabilidad RPI",
    proBullet3: "Cálculo interactivo de break-even XBT/BTC, spread % y ganancia diaria",
    proLaunch: "Abrir Calculadora Pro",
  },
  fr: {
    navHashIndex: "Indice Hash",
    navPoolDashboard: "Tableau du Pool",
    navDocs: "Docs",
    navProCalculator: "Calculateur Pro",
    spotBarDelayed: "Différé",
    spotBarLive: "En direct",
    spotBarNet: "Réseau",
    heroTitle: "Arc Hash Index",
    heroSubtitle:
      "Taux de location Blake2b (xbt_blake2b) comparés au hashprice Bitcoin XBT.",
    regimeRentHash: "Régime Rent Hash",
    regimeNeutral: "Régime Neutre",
    regimeBuySpot: "Régime Buy Spot",
    kpiP50Label: "Taux P50",
    kpiHashpriceLabel: "Hashprice",
    kpiNetworkYieldLabel: "Rendement Réseau",
    kpiSpreadLabel: "Spread vs. Rendement",
    kpiUtilLabel: "Taux d'Utilisation",
    chartTitle: "Hashprice vs. Taux P50",
    chartSubtitle: "Délai de 30 min · Médiane du carnet d'ordres XBT (Blake2b)",
    sheetTitle: "Flux CSV en Direct Google Sheets",
    sheetDescPrefix: "Importez les observations différées",
    sheetDescSuffix: "directement dans votre feuille de calcul.",
    sheetOpen: "Ouvrir Google Sheet",
    sheetDownload: "Télécharger CSV",
    proTitle: "Calculateur Web Pro",
    proBadge: "Accès par Wallet",
    proDesc: "Calculateur d'arbitrage XBT en temps réel sans délai.",
    proBullet1: "Matrice P10–P90 en direct et scanner d'offres P25",
    proBullet2: "Télémétrie d'efficacité réelle et fiabilité RPI en direct",
    proBullet3: "Seuil de rentabilité XBT/BTC, spread % et profit net quotidien",
    proLaunch: "Lancer le Calculateur Pro",
  },
};
