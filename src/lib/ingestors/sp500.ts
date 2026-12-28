export interface Sp500Company {
  symbol: string;
  sector: string;
}

// Follows index changes: https://github.com/datasets/s-and-p-500-companies
const LIST_URL =
  "https://raw.githubusercontent.com/datasets/s-and-p-500-companies/main/data/constituents.csv";

// Preserve the list's effective date so a dated import uses the correct membership.
export const BUNDLED_SP500_DATE = "2026-12-28";
// Copy by GICS sector, with one share class per company.
const BUNDLED_LIST: Record<string, string> = {
  "Communication Services":
    "GOOGL APP T CHTR CMCSA ECHO FOXA LYV META NFLX NWSA OMC RDDT SKYD TMUS TTWO TKO VZ DIS",
  "Consumer Discretionary":
    "ABNB AMZN APTV AZO BBY BKNG CCL CVNA CMG DRI DECK DPZ DASH DHI EBAY EXPE F GRMN GM GPC HAS HLT " +
    "HD LVS LEN LOW LULU MAR MCD MGM NKE NCLH NVR ORLY PHM RL ROST RCL SN SBUX TPR TSLA TJX TSCO ULTA " +
    "WSM WYNN YUM",
  "Consumer Staples":
    "MO ADM BF.B BG CASY CHD CLX KO CL STZ COST DG DLTR EL GIS HSY HRL KDP KMB KHC KR MKC MDLZ MNST " +
    "PEP PM PG SJM SYY TGT TSN VYLR WMT",
  "Energy":
    "APA BKR LNG CVX COP DVN FANG EOG EQT EXE XOM HAL KMI MPC OXY OKE PSX SLB TRGP TPL VLO WMB",
  "Financials":
    "AFL ALL AXP AIG AMP AON APO ACGL ARES AJG AIZ BAC BRK.B BLK BX XYZ BNY BRO COF CBOE SCHW CB CINF " +
    "C CFG CME COIN CPAY ERIE EG FDS FIS FITB FISV BEN GPN GL GS HIG HBAN IBKR ICE IVZ JKHY JPM KEY " +
    "KKR L MTB MRSH MA MET MCO MS MSCI NDAQ NTRS PYPL PNC PFG PGR PRU RJF RF HOOD RKT SPGI STT SYF " +
    "TROW TRV TFC USB V WRB WFC WTW",
  "Health Care":
    "ABT ABBV A ALGN AMGN BAX BDX BIIB BSX BMY CAH COR CNC CRL CI COO CVS DHR DVA DXCM EW ELV GEHC " +
    "GILD HCA HSIC HUM IDXX ILMN INCY PODD ISRG IQV JNJ LH LLY MCK MDT MRK MTD MRNA PFE DGX REGN RMD " +
    "RVTY ROIV SOLV STE SYK TMO UNH UHS VEEV VRTX VTRS WAT WST ZBH ZTS",
  "Industrials":
    "MMM AOS ALLE AME ADP AXON BE BA BR CHRW CARR CAT CTAS FIX CPRT CSX CMI DE DAL DOV DD ETN EME EMR " +
    "EFX EXPD FAST FDX FDXF FERG FTV GE GEV GNRC GD HONA HON HWM HUBB HII IEX ITW IR JBHT J JCI LHX " +
    "LDOS LII LMT MAS NDSN NSC NOC ODFL OTIS PCAR PH PAYX PNR PWR RSG ROK ROL RTX SNA LUV SWK TXT TT " +
    "TDG UBER UNP UAL UPS URI VLTO VRSK VRT GWW WAB WM XYL",
  "Information Technology":
    "ACN ADBE AMD AKAM APH ADI AAPL AMAT ANET ADSK AVGO CDNS CDW CIEN CSCO CTSH COHR GLW CRWD DDOG " +
    "DELL P FFIV FICO FSLR FLEX FTNT IT GEN GDDY HPE HPQ IBM INTC INTU JBL KEYS KLAC LRCX LITE MRVL " +
    "MCHP MU MSFT MPWR MSI NTAP NVDA NXPI OKTA ON ORCL PLTR PANW PTC Q QCOM ROP CRM SNDK STX NOW SWKS " +
    "SMCI SNPS TEL TDY TER TXN TRMB TWLO TYL VRSN WDC WDAY ZBRA",
  "Materials":
    "APD ALB AMCR AVY BALL CF CRH DOW ECL FCX IFF IP LIN LYB MLM NEM NUE PKG PPG SHW SW STLD VMC",
  "Real Estate":
    "AMT BXP CPT CBRE CSGP CCI DLR EQIX ESS EXR FRT DOC HST INVH IRM KIM MAA PLD PSA O REG SBAC SPG " +
    "UDR VTR VICI VMRK WELL WY",
  "Utilities":
    "LNT AEE AEP AWK ATO CNP CMS ED CEG D DTE DUK EIX ETR EVRG ES EXC FE NEE NI NRG PCG PNW PPL PEG " +
    "SRE SO VST WEC XEL",
};

export const GICS_SECTORS = Object.keys(BUNDLED_LIST);

export function bundledSp500Companies(): Sp500Company[] {
  return Object.entries(BUNDLED_LIST).flatMap(([sector, symbols]) =>
    symbols.split(" ").map((symbol) => ({ symbol, sector })),
  );
}

function splitCsvLine(line: string): string[] {
  const cells: string[] = [];
  let cell = "";
  let quoted = false;
  for (const ch of line) {
    if (ch === '"') quoted = !quoted;
    else if (ch === "," && !quoted) {
      cells.push(cell);
      cell = "";
    } else cell += ch;
  }
  cells.push(cell);
  return cells;
}

/** Reads the public list. Companies with two share classes (such as GOOGL and GOOG) count once. */
export function parseSp500Csv(csvText: string): Sp500Company[] {
  const [header, ...lines] = csvText.trim().split(/\r?\n/);
  const columns = splitCsvLine(header);
  const symbolCol = columns.indexOf("Symbol");
  const sectorCol = columns.indexOf("GICS Sector");
  const cikCol = columns.indexOf("CIK");
  if (symbolCol < 0 || sectorCol < 0 || cikCol < 0) return [];

  const seen = new Set<string>();
  const companies: Sp500Company[] = [];
  for (const line of lines) {
    const cells = splitCsvLine(line);
    const symbol = cells[symbolCol]?.trim();
    const sector = cells[sectorCol]?.trim();
    const cik = cells[cikCol]?.trim();
    if (!symbol || !/^[A-Z][A-Z0-9.-]{0,14}$/.test(symbol) || !sector || !cik || seen.has(cik)) continue;
    seen.add(cik);
    companies.push({ symbol, sector });
  }
  return companies;
}

export async function loadSp500Companies(): Promise<Sp500Company[]> {
  try {
    const res = await fetch(LIST_URL, { signal: AbortSignal.timeout(10_000) });
    if (res.ok) {
      const companies = parseSp500Csv(await res.text());
      const looksComplete =
        companies.length === 500 &&
        new Set(companies.map((c) => c.symbol)).size === companies.length &&
        companies.every((c) => GICS_SECTORS.includes(c.sector)) &&
        GICS_SECTORS.every((sector) => companies.some((c) => c.sector === sector));
      if (looksComplete) return companies;
    }
  } catch {
    // Fall through to the bundled copy
  }
  return bundledSp500Companies();
}
