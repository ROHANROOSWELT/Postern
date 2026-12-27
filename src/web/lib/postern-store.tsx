import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from "react";
import { Address, Keypair, nativeToScVal, xdr } from "@stellar/stellar-sdk";
import { DEMO_POOL_WASM_HASH, DEMO_POSTERN_ID, DEMO_TOKEN_ID } from "../../demo-network.js";
import {
  BLEND_V2_1_TESTNET_POOL_ID,
  BlendRequestType,
  buildBlendExit,
  discoverBlendV21Reserves,
  encodeBlendRequest,
  type DiscoveredBlendReserve,
} from "../../adapters/blend.js";
import {
  buildExit,
  cancelExit,
  createTestnetServer,
  deployContract,
  fundTestnetAccount,
  hexToBytes,
  inspectBundleOffline,
  invokeContract,
  prepareExitTransaction,
  randomBytes32Hex,
  readContract,
  resolveTargetWasmHash,
  signExit,
  tryLand,
  type SignedExitBundle,
} from "../../sdk/index.js";
import {
  connectFreighter,
  createFreighterAuthSigner,
  deployContractWithFreighter,
  detectFreighter,
  fetchTestnetXlmBalance,
  invokeContractWithFreighter,
  restoreFreighterConnection,
  submitExitWithFreighter,
  type ConnectedWallet,
} from "@/lib/wallet";
import {
  fetchCloudExitStatus,
  fetchRelayerHealth,
  registerExitWithCloudRelayer,
  triggerCloudRelayerLand,
  type CloudRelayerHealth,
} from "@/lib/relayer-client";

export const STROOPS = 10_000_000n;
export const XLM_TOKEN_ID =
  "CDLZFC3SYJYDZT7K67VZ75HPJVIEUVNIXF47ZG2FB2RMQQVU2HHGCYSC";
const KNOWN_TOKEN_SYMBOLS: Record<string, string> = {
  [XLM_TOKEN_ID]: "XLM",
  CAQCFVLOBK5GIULPNZRGATJJMIZL5BSP7X5YJVMGCPTUEPFM4AVSRCJU: "USDC",
  CAZAQB3D7KSLSNOSQKYD2V4JP5V2Y3B4RDJZRLBFCCIXDCTE3WHSY3UE: "wETH",
  CAP5AMC2OHNVREO66DFIN6DHJMPOBAJ2KCDDIMFBR7WWJH5RZBFM3UEI: "wBTC",
  [DEMO_TOKEN_ID]: "PUSD",
  CAY664VTM7FM6G2NUEIHD4KUXMNM5LJUYG6GEPBTOFPMWWL3GEMMHPBV: "PUSD",
};

export function symbolForToken(tokenId: string): string {
  return KNOWN_TOKEN_SYMBOLS[tokenId] ?? "TOKEN";
}
export const EXPLORER_URL = "https://stellar.expert/explorer/testnet";
const STORAGE_KEY = "postern-demo-exits-v1";
const WALLET_POOL_STORAGE_KEY = "postern-wallet-pool-v1";

export type PageRoute = "console" | "embed" | "attack" | "mainnet" | "exits" | "protocol";
export type ExitState =
  | "open"
  | "landed"
  | "cancelled"
  | "expired"
  | "used"
  | "refused";

export interface DemoSession {
  lender: Keypair;
  borrower: Keypair;
  relayer: Keypair;
  pool: string;
}

export interface OnChainPool {
  kind: "fixture" | "blend-v2.1";
  contractId: string;
  tokenId: string;
  tokenSymbol: string;
  wasmHashHex: string;
  isExternalRef: boolean;
  totalDeposits: bigint;
  totalBorrowed: bigint;
  utilizationPct?: number;
  withdrawRequestType?: BlendRequestType.Withdraw | BlendRequestType.WithdrawCollateral;
}

export interface ExitRow {
  bundle: SignedExitBundle;
  amount: string;
  state: ExitState;
  hash?: string;
  createdAt?: number;
}

export interface PreflightProbe {
  ready: boolean;
  reason?: string;
  checkedLedger: number;
}

export interface ActivityEvent {
  id: string;
  timestamp: number;
  tone: "info" | "success" | "warn" | "error";
  title: string;
  detail?: string;
  txHash?: string;
}

export interface LiquidityPoint {
  t: number;
  cash: number;
  debt: number;
  position: number;
}

export interface SignExitFormValues {
  mode: "wait" | "early";
  amount: string;
  floor: string;
  trigger: string;
  expiry: string;
}

export function formatXlm(amount: bigint): string {
  const neg = amount < 0n;
  const abs = neg ? -amount : amount;
  const whole = (abs / STROOPS).toLocaleString("en-US");
  const fraction = (abs % STROOPS)
    .toString()
    .padStart(7, "0")
    .replace(/0+$/u, "");
  return `${neg ? "-" : ""}${fraction ? `${whole}.${fraction}` : whole}`;
}

export function toXlmNumber(amount: bigint): number {
  return Number(amount) / Number(STROOPS);
}

export function parseXlmAmount(raw: string, label: string): bigint {
  const decimal = raw.trim();
  if (!/^\d{1,10}(\.\d{1,7})?$/u.test(decimal)) {
    throw new Error(`${label} must have up to seven decimal places.`);
  }
  const [whole = "0", part = ""] = decimal.split(".");
  const amount = BigInt(whole) * STROOPS + BigInt(part.padEnd(7, "0"));
  if (amount <= 0n) throw new Error(`${label} must be positive.`);
  return amount;
}

export function shortAddress(value: string, head = 6, tail = 5): string {
  if (value.length <= head + tail + 2) return value;
  return `${value.slice(0, head)}…${value.slice(-tail)}`;
}

export function downloadBundleFile(bundle: SignedExitBundle) {
  const link = document.createElement("a");
  const url = URL.createObjectURL(
    new Blob([JSON.stringify(bundle, null, 2)], { type: "application/json" }),
  );
  link.href = url;
  link.download = `postern-${bundle.terms.ticketHex.slice(0, 12)}.json`;
  link.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

function readInitialRows(): ExitRow[] {
  try {
    const saved: unknown = JSON.parse(localStorage.getItem(STORAGE_KEY) ?? "[]");
    if (Array.isArray(saved)) {
      return saved.filter(
        (row): row is ExitRow =>
          row?.bundle?.network === "testnet" &&
          typeof row.bundle.authEntryXdr === "string" &&
          typeof row.amount === "string" &&
          typeof row.state === "string",
      );
    }
  } catch {
    // Ignore storage issues.
  }
  return [];
}

function readSavedWalletPool(): string | null {
  try {
    const val = localStorage.getItem(WALLET_POOL_STORAGE_KEY);
    return val && /^C[A-Z2-7]{55}$/u.test(val) ? val : null;
  } catch {
    return null;
  }
}

function readRouteFromHash(): PageRoute {
  const raw = window.location.hash.replace(/^#\/?/u, "").toLowerCase();
  if (raw === "embed" || raw === "portfolio" || raw === "blend") return "embed";
  if (raw === "attack" || raw === "break" || raw === "drill") return "attack";
  if (raw === "mainnet" || raw === "pools" || raw === "inspector") return "mainnet";
  if (raw === "exits" || raw === "verifier") return "exits";
  if (raw === "protocol" || raw === "architecture") return "protocol";
  return "console";
}

function friendlyPreflightReason(raw: string): string {
  if (raw.includes("GainBelowFloor") || raw.includes("#10")) {
    return "Pool payout is below your minimum floor — repay pool first.";
  }
  if (raw.includes("CashNotBelowThreshold") || raw.includes("#8")) {
    return "Pool cash is still above your early-exit trigger.";
  }
  if (raw.includes("Error(Contract, #3)") || raw.includes("InsufficientLiquidity")) {
    return "Pool doesn't have enough cash yet — repay the pool first.";
  }
  if (raw.includes("Error(Contract, #2)") || raw.includes("InsufficientDeposit")) {
    return "Your deposited balance is lower than this withdrawal amount.";
  }
  if (raw.includes("CodeHashMismatch") || raw.includes("#7")) {
    return "Target pool code hash changed — blocked by CAP-85 check.";
  }
  if (raw.includes("TicketCancelled") || raw.includes("#4")) {
    return "This exit ticket was cancelled on-chain.";
  }
  if (raw.includes("TicketAlreadyUsed") || raw.includes("#5")) {
    return "This exit ticket was already executed.";
  }
  return raw.split("\n")[0] || "Exit conditions are not met on-chain yet.";
}

interface PosternContextValue {
  route: PageRoute;
  setRoute: (route: PageRoute) => void;
  posternId: string;
  fixtureHash: string;

  // Wallet & mode (when wallet !== null, demo mode disappears completely)
  isWalletMode: boolean;
  freighterDetected: boolean;
  wallet: ConnectedWallet | null;
  walletBalance: number | null;
  walletConnecting: boolean;
  walletModalOpen: boolean;
  setWalletModalOpen: (open: boolean) => void;
  connectWallet: () => Promise<void>;
  disconnectWallet: () => void;
  refreshWalletStatus: () => Promise<void>;
  fundConnectedWallet: () => Promise<void>;

  // Pure on-chain pool (Wallet Mode)
  onChainPool: OnChainPool | null;
  discoveredBlendReserves: DiscoveredBlendReserve[];
  selectBlendReserve: (assetId: string) => void;
  deployOnChainPool: () => Promise<void>;
  loadBlendV21Pool: () => Promise<void>;
  loadOnChainPool: (contractId: string) => Promise<void>;
  clearOnChainPool: () => void;
  refreshOnChainPool: () => Promise<void>;
  walletDeposit: (amountStr: string) => Promise<void>;
  walletBorrow: (amountStr: string) => Promise<void>;
  walletRepay: (amountStr?: string) => Promise<void>;
  submitExitOnChain: (ticketHex: string) => Promise<void>;
  relayExitViaCloud: (ticketHex: string) => Promise<void>;
  cloudRelayer: CloudRelayerHealth | null;
  activeTicketHex: string | null;
  readyProbes: Record<string, PreflightProbe>;

  // Disposable Demo Mode (only accessible when wallet === null)
  demoSession: DemoSession | undefined;
  createDemoPosition: () => Promise<void>;
  demoBorrow: () => Promise<void>;
  demoRepay: () => Promise<void>;

  // Shared active telemetry (100% live RPC values, zero mocks)
  activePoolId: string | null;
  activeTokenSymbol: string;
  rows: ExitRow[];
  poolCash: bigint;
  position: bigint;
  debt: bigint;
  latestLedger: number;
  busy: boolean;
  busyLabel: string;
  watching: boolean;
  autoSubmit: boolean;
  setAutoSubmit: (next: boolean) => void;
  statusMessage: string;
  statusError: boolean;
  activity: ActivityEvent[];
  history: LiquidityPoint[];
  inspectedBundle: SignedExitBundle | null;
  setInspectedBundle: (bundle: SignedExitBundle | null) => void;
  inspectInVerifier: (bundle: SignedExitBundle) => void;
  signExitOrder: (values: SignExitFormValues) => Promise<void>;
  cancelExitOrder: (ticketHex: string) => Promise<void>;
  clearInactiveExits: () => void;
}

const PosternContext = createContext<PosternContextValue | null>(null);

const addr = (value: string) => Address.fromString(value).toScVal();
const amountValue = (amount: bigint) => nativeToScVal(amount, { type: "i128" });

export function PosternProvider({ children }: { children: ReactNode }) {
  const searchParams = useMemo(() => new URLSearchParams(window.location.search), []);
  const posternId = searchParams.get("postern") ?? DEMO_POSTERN_ID;
  const fixtureHash = searchParams.get("poolWasm") ?? DEMO_POOL_WASM_HASH;
  const server = useMemo(() => createTestnetServer(), []);

  const [route, setRouteState] = useState<PageRoute>(readRouteFromHash);

  // Wallet state
  const [freighterDetected, setFreighterDetected] = useState<boolean>(false);
  const [wallet, setWallet] = useState<ConnectedWallet | null>(null);
  const [walletBalance, setWalletBalance] = useState<number | null>(null);
  const [walletConnecting, setWalletConnecting] = useState<boolean>(false);
  const [walletModalOpen, setWalletModalOpen] = useState<boolean>(false);

  // Pure on-chain state (Wallet Mode)
  const [onChainPool, setOnChainPool] = useState<OnChainPool | null>(null);
  const [discoveredBlendReserves, setDiscoveredBlendReserves] = useState<
    DiscoveredBlendReserve[]
  >([]);
  const [readyProbes, setReadyProbes] = useState<Record<string, PreflightProbe>>({});
  const [activeTicketHex, setActiveTicketHex] = useState<string | null>(null);
  const [cloudRelayer, setCloudRelayer] = useState<CloudRelayerHealth | null>(null);

  // Disposable Demo state (only when wallet === null)
  const [demoSession, setDemoSession] = useState<DemoSession | undefined>(undefined);

  // Shared live chain telemetry (ZERO mocks — starts empty)
  const [rows, setRows] = useState<ExitRow[]>(readInitialRows);
  const [poolCash, setPoolCash] = useState<bigint>(0n);
  const [position, setPosition] = useState<bigint>(0n);
  const [debt, setDebt] = useState<bigint>(0n);
  const [latestLedger, setLatestLedger] = useState<number>(0);
  const [busy, setBusy] = useState<boolean>(false);
  const [busyLabel, setBusyLabel] = useState<string>("");
  const [watching, setWatching] = useState<boolean>(false);
  const [autoSubmit, setAutoSubmit] = useState<boolean>(true);
  const [statusMessage, setStatusMessage] = useState<string>(
    "Connect Freighter (Stellar Testnet) for 100% on-chain execution, or use 1-Click Demo without a wallet.",
  );
  const [statusError, setStatusError] = useState<boolean>(false);
  const [inspectedBundle, setInspectedBundle] =
    useState<SignedExitBundle | null>(null);
  const [activity, setActivity] = useState<ActivityEvent[]>([
    {
      id: "boot-1",
      timestamp: Date.now(),
      tone: "info",
      title: "Connected to Soroban Testnet RPC",
      detail: `Wrapper ${shortAddress(posternId, 8, 6)}`,
    },
  ]);
  const [history, setHistory] = useState<LiquidityPoint[]>([]);

  const busyRef = useRef(busy);
  busyRef.current = busy;
  const watchingRef = useRef(watching);
  watchingRef.current = watching;
  const autoSubmitRef = useRef(autoSubmit);
  autoSubmitRef.current = autoSubmit;
  const demoRef = useRef(demoSession);
  demoRef.current = demoSession;
  const walletRef = useRef(wallet);
  walletRef.current = wallet;
  const onChainPoolRef = useRef(onChainPool);
  onChainPoolRef.current = onChainPool;
  const discoveredBlendRef = useRef(discoveredBlendReserves);
  discoveredBlendRef.current = discoveredBlendReserves;
  const cloudRelayerRef = useRef(cloudRelayer);
  cloudRelayerRef.current = cloudRelayer;
  const rowsRef = useRef(rows);
  rowsRef.current = rows;
  const lastLedgerRef = useRef(0);

  const pushActivity = useCallback(
    (
      tone: ActivityEvent["tone"],
      title: string,
      detail?: string,
      txHash?: string,
    ) => {
      setActivity((prev) =>
        [
          {
            id: `${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
            timestamp: Date.now(),
            tone,
            title,
            detail,
            txHash,
          },
          ...prev,
        ].slice(0, 36),
      );
    },
    [],
  );

  const setStatus = useCallback((text: string, error = false) => {
    setStatusMessage(text);
    setStatusError(error);
  }, []);

  const persistRows = useCallback(
    (next: ExitRow[]) => {
      setRows(next);
      rowsRef.current = next;
      try {
        localStorage.setItem(STORAGE_KEY, JSON.stringify(next));
      } catch {
        setStatus(
          "Browser storage unavailable. Download signed exits for a portable copy.",
          true,
        );
      }
    },
    [setStatus],
  );

  const setRoute = useCallback((next: PageRoute) => {
    setRouteState(next);
    const targetHash = `#/${next}`;
    if (window.location.hash !== targetHash) {
      window.location.hash = targetHash;
    }
    window.scrollTo({ top: 0, behavior: "smooth" });
  }, []);

  useEffect(() => {
    const onHash = () => setRouteState(readRouteFromHash());
    window.addEventListener("hashchange", onHash);
    return () => window.removeEventListener("hashchange", onHash);
  }, []);

  // Poll live testnet ledger sequence
  useEffect(() => {
    let active = true;
    const fetchLedger = async () => {
      try {
        const res = await server.getLatestLedger();
        if (active && res.sequence > 0) {
          setLatestLedger(res.sequence);
        }
      } catch {
        // Keep last known ledger.
      }
    };
    void fetchLedger();
    const timer = window.setInterval(() => void fetchLedger(), 7000);
    return () => {
      active = false;
      window.clearInterval(timer);
    };
  }, [server]);

  const runAction = useCallback(
    async (label: string, action: () => Promise<void>) => {
      if (busyRef.current) return;
      setBusy(true);
      busyRef.current = true;
      setBusyLabel(label);
      setStatus(label, false);
      try {
        await action();
      } catch (cause) {
        const firstLine =
          String(cause instanceof Error ? cause.message : cause).split("\n")[0] ||
          "Testnet request failed.";
        setStatus(firstLine, true);
        pushActivity("error", "On-chain operation failed", firstLine);
      } finally {
        setBusy(false);
        busyRef.current = false;
        setBusyLabel("");
      }
    },
    [pushActivity, setStatus],
  );

  // Read REAL on-chain state for a wallet-mode pool (supports automatic Blend v2.1 reserve discovery + LendingFixture — ZERO mocks)
  const fetchOnChainPoolState = useCallback(
    async (
      contractId: string,
      walletAddress: string,
      resetHistory = false,
      preferredAssetId?: string,
    ) => {
      // Detect Blend v2.1 pool (official Testnet Blend v2.1 pool or any contract without fixture `token()`)
      let isBlendV21 = contractId === BLEND_V2_1_TESTNET_POOL_ID;
      let tokenRaw: string | null = null;
      if (!isBlendV21) {
        try {
          tokenRaw = await readContract<string>(server, contractId, "token", [], walletAddress);
        } catch {
          isBlendV21 = true;
        }
      }

      let poolObj: OnChainPool;
      let nextCash: bigint;
      let nextPosition: bigint;
      let nextDebt: bigint;
      let totalBorrowed: bigint;

      if (isBlendV21) {
        const reserves = await discoverBlendV21Reserves(server, walletAddress, contractId);
        if (reserves.length === 0) {
          throw new Error("No Blend v2.1 reserves found on this contract.");
        }
        setDiscoveredBlendReserves(reserves);
        discoveredBlendRef.current = reserves;

        const chosenAsset =
          preferredAssetId ??
          (onChainPoolRef.current?.kind === "blend-v2.1" &&
          onChainPoolRef.current.contractId === contractId
            ? onChainPoolRef.current.tokenId
            : undefined);
        const activeReserve =
          (chosenAsset ? reserves.find((r) => r.assetId === chosenAsset) : undefined) ??
          reserves[0]!;

        nextCash = activeReserve.poolCash;
        nextPosition = activeReserve.position;
        nextDebt = activeReserve.liabilities;
        totalBorrowed = activeReserve.totalBorrowed;

        poolObj = {
          kind: "blend-v2.1",
          contractId,
          tokenId: activeReserve.assetId,
          tokenSymbol: activeReserve.symbol,
          wasmHashHex: activeReserve.wasmHashHex,
          isExternalRef: activeReserve.isExternalRef,
          totalDeposits: activeReserve.totalSupply,
          totalBorrowed: activeReserve.totalBorrowed,
          utilizationPct: activeReserve.utilizationPct,
          withdrawRequestType: activeReserve.withdrawRequestType,
        };
      } else {
        setDiscoveredBlendReserves([]);
        discoveredBlendRef.current = [];
        const resolved = await resolveTargetWasmHash(server, contractId);
        const [cashRes, posRes, debtRes, totalDepositsRes, totalBorrowedRes] =
          await Promise.all([
            readContract<bigint>(server, contractId, "cash", [], walletAddress),
            readContract<bigint>(
              server,
              contractId,
              "deposit_of",
              [addr(walletAddress)],
              walletAddress,
            ),
            readContract<bigint>(
              server,
              contractId,
              "borrowed_of",
              [addr(walletAddress)],
              walletAddress,
            ),
            readContract<bigint>(
              server,
              contractId,
              "total_deposits",
              [],
              walletAddress,
            ).catch(() => 0n),
            readContract<bigint>(
              server,
              contractId,
              "total_borrowed",
              [],
              walletAddress,
            ).catch(() => 0n),
          ]);

        const tokenId = String(tokenRaw);
        const tokenSymbol = symbolForToken(tokenId);
        nextCash = cashRes;
        nextPosition = posRes;
        nextDebt = debtRes;
        totalBorrowed = totalBorrowedRes;

        poolObj = {
          kind: "fixture",
          contractId,
          tokenId,
          tokenSymbol,
          wasmHashHex: resolved.wasmHashHex,
          isExternalRef: resolved.isExternalRef,
          totalDeposits: totalDepositsRes,
          totalBorrowed: totalBorrowedRes,
        };
      }

      setOnChainPool(poolObj);
      onChainPoolRef.current = poolObj;
      setPoolCash(nextCash);
      setPosition(nextPosition);
      setDebt(nextDebt);

      const point: LiquidityPoint = {
        t: Date.now(),
        cash: toXlmNumber(nextCash),
        debt: toXlmNumber(totalBorrowed > 0n ? totalBorrowed : nextDebt),
        position: toXlmNumber(nextPosition),
      };
      setHistory((prev) =>
        resetHistory ? [point] : [...prev.slice(-19), point],
      );

      const bal = await fetchTestnetXlmBalance(walletAddress);
      setWalletBalance(bal);

      try {
        localStorage.setItem(WALLET_POOL_STORAGE_KEY, contractId);
      } catch {
        // Ignore storage write issues.
      }
      return { poolObj, nextCash, nextPosition, nextDebt };
    },
    [server],
  );

  // Detect Freighter and silently restore connected wallet + last on-chain pool
  const refreshWalletStatus = useCallback(async () => {
    const installed = await detectFreighter();
    setFreighterDetected(installed);
    if (!installed) return;
    const restored = await restoreFreighterConnection();
    if (restored) {
      // Wallet connected -> clear any disposable demo session immediately
      setDemoSession(undefined);
      demoRef.current = undefined;
      setWallet(restored);
      walletRef.current = restored;
      const bal = await fetchTestnetXlmBalance(restored.address);
      setWalletBalance(bal);

      if (restored.isTestnet && bal !== null) {
        const savedPool = readSavedWalletPool() ?? BLEND_V2_1_TESTNET_POOL_ID;
        try {
          const { poolObj } = await fetchOnChainPoolState(savedPool, restored.address, true);
          setStatus(
            poolObj.kind === "blend-v2.1"
              ? `Connected ${shortAddress(restored.address)} · Auto-discovered ${discoveredBlendRef.current.length} live Blend v2.1 reserves.`
              : `Connected ${shortAddress(restored.address)} on Stellar Testnet · Pool ${shortAddress(savedPool)} synced on-chain.`,
          );
        } catch {
          setStatus(
            `Connected ${shortAddress(restored.address)} on Stellar Testnet. Connect Live Blend v2.1 or deploy an isolated pool.`,
          );
        }
      }
    }
  }, [fetchOnChainPoolState, setStatus]);

  useEffect(() => {
    void refreshWalletStatus();
  }, [refreshWalletStatus]);

  // Silently probe optional Cloud Relayer (Azure backend via Vercel HTTPS proxy, or local npm run relayer)
  useEffect(() => {
    let active = true;
    const probe = async () => {
      const health = await fetchRelayerHealth();
      if (active) {
        setCloudRelayer(health);
        cloudRelayerRef.current = health;
      }
    };
    void probe();
    const timer = window.setInterval(() => void probe(), 30_000);
    return () => {
      active = false;
      window.clearInterval(timer);
    };
  }, []);

  const connectWallet = useCallback(async () => {
    setWalletConnecting(true);
    try {
      const connected = await connectFreighter();
      setFreighterDetected(true);
      // Clear any demo state so wallet mode is 100% pure on-chain
      setDemoSession(undefined);
      demoRef.current = undefined;
      setPoolCash(0n);
      setPosition(0n);
      setDebt(0n);
      setHistory([]);
      setOnChainPool(null);
      onChainPoolRef.current = null;

      setWallet(connected);
      walletRef.current = connected;
      const bal = await fetchTestnetXlmBalance(connected.address);
      setWalletBalance(bal);

      if (!connected.isTestnet) {
        setStatus(
          `Freighter connected on ${connected.network}. Switch Freighter to Stellar Testnet to transact on-chain.`,
          true,
        );
        pushActivity(
          "warn",
          "Wallet connected on wrong network",
          `${shortAddress(connected.address)} (${connected.network}) — switch to Testnet`,
        );
      } else {
        setWalletModalOpen(false);
        const targetPool = readSavedWalletPool() ?? BLEND_V2_1_TESTNET_POOL_ID;
        if (bal !== null) {
          try {
            const { poolObj } = await fetchOnChainPoolState(targetPool, connected.address, true);
            setStatus(
              poolObj.kind === "blend-v2.1"
                ? `Freighter connected (${shortAddress(connected.address)}) · Auto-discovered ${discoveredBlendRef.current.length} live Blend v2.1 reserves.`
                : `Freighter connected (${shortAddress(connected.address)}) · On-chain pool ${shortAddress(targetPool)} loaded.`,
            );
          } catch {
            setStatus(
              `Freighter connected (${shortAddress(connected.address)}). Connect Live Blend v2.1 or deploy an isolated pool.`,
            );
          }
        } else {
          setStatus(
            `Freighter connected (${shortAddress(connected.address)}). Fund via Friendbot to activate on Testnet.`,
          );
        }
        pushActivity(
          "success",
          "Freighter wallet connected · On-chain mode active",
          `${shortAddress(connected.address)} on Stellar Testnet`,
        );
      }
    } catch (err) {
      const msg =
        err instanceof Error ? err.message : "Failed to connect Freighter.";
      setStatus(msg, true);
      pushActivity("error", "Wallet connection failed", msg);
    } finally {
      setWalletConnecting(false);
    }
  }, [fetchOnChainPoolState, pushActivity, setStatus]);

  const disconnectWallet = useCallback(() => {
    setWallet(null);
    walletRef.current = null;
    setWalletBalance(null);
    setOnChainPool(null);
    onChainPoolRef.current = null;
    setDiscoveredBlendReserves([]);
    discoveredBlendRef.current = [];
    setPoolCash(0n);
    setPosition(0n);
    setDebt(0n);
    setHistory([]);
    setReadyProbes({});
    setWalletModalOpen(false);
    setStatus("Wallet disconnected.");
    pushActivity("info", "Disconnected Freighter wallet");
  }, [pushActivity, setStatus]);

  const fundConnectedWallet = useCallback(async () => {
    const activeWallet = walletRef.current;
    if (!activeWallet) return;
    await runAction("Requesting 10,000 Testnet XLM from Friendbot…", async () => {
      await fundTestnetAccount(activeWallet.address);
      const bal = await fetchTestnetXlmBalance(activeWallet.address);
      setWalletBalance(bal);
      setStatus(
        `Funded ${shortAddress(activeWallet.address)} on Stellar Testnet (${(bal ?? 10000).toLocaleString()} XLM).`,
      );
      pushActivity(
        "success",
        "Account funded on Stellar Testnet via Friendbot",
        shortAddress(activeWallet.address),
      );
    });
  }, [pushActivity, runAction, setStatus]);

  // Pure on-chain Freighter Pool Deployment (ZERO throwaway keys)
  const deployOnChainPool = useCallback(async () => {
    const activeWallet = walletRef.current;
    if (!activeWallet || !activeWallet.isTestnet) {
      setWalletModalOpen(true);
      return;
    }
    await runAction(
      "Approve Soroban pool deployment transaction in Freighter…",
      async () => {
        const bal = await fetchTestnetXlmBalance(activeWallet.address);
        if (bal === null) {
          throw new Error(
            "Your Testnet account is not funded yet. Click Friendbot Faucet in the wallet menu first.",
          );
        }
        const { contractId, txHash, ledger } = await deployContractWithFreighter(
          server,
          activeWallet.address,
          fixtureHash,
          [addr(XLM_TOKEN_ID), addr(activeWallet.address)],
        );
        await fetchOnChainPoolState(contractId, activeWallet.address, true);
        setStatus(
          `On-chain XLM pool deployed at ${shortAddress(contractId)} (ledger #${ledger}). Deposit XLM to create your position.`,
        );
        pushActivity(
          "success",
          "Deployed on-chain LendingFixture via Freighter",
          shortAddress(contractId, 8, 6),
          txHash,
        );
      },
    );
  }, [fetchOnChainPoolState, fixtureHash, pushActivity, runAction, server, setStatus]);

  // Load any existing on-chain Stellar Testnet pool contract ID
  const loadOnChainPool = useCallback(
    async (contractIdRaw: string) => {
      const activeWallet = walletRef.current;
      if (!activeWallet || !activeWallet.isTestnet) {
        setWalletModalOpen(true);
        return;
      }
      const contractId = contractIdRaw.trim();
      if (!/^C[A-Z2-7]{55}$/u.test(contractId)) {
        setStatus("Enter a valid Soroban contract ID (56 characters starting with C).", true);
        return;
      }
      await runAction(`Reading on-chain state for ${shortAddress(contractId)}…`, async () => {
        const { poolObj, nextCash, nextPosition } = await fetchOnChainPoolState(
          contractId,
          activeWallet.address,
          true,
        );
        setStatus(
          `Loaded ${poolObj.kind === "blend-v2.1" ? "live Blend v2.1" : "on-chain"} pool ${shortAddress(poolObj.contractId)} · Cash ${formatXlm(nextCash)} ${poolObj.tokenSymbol} · Your deposit ${formatXlm(nextPosition)} ${poolObj.tokenSymbol}.`,
        );
        pushActivity(
          "info",
          poolObj.kind === "blend-v2.1"
            ? "Connected to unmodified Blend v2.1 pool"
            : "Loaded on-chain pool contract",
          `${shortAddress(poolObj.contractId)} · Wasm ${poolObj.wasmHashHex.slice(0, 10)}…`,
        );
      });
    },
    [fetchOnChainPoolState, pushActivity, runAction, setStatus],
  );

  const loadBlendV21Pool = useCallback(async () => {
    await loadOnChainPool(BLEND_V2_1_TESTNET_POOL_ID);
  }, [loadOnChainPool]);

  const selectBlendReserve = useCallback(
    (assetId: string) => {
      const reserve = discoveredBlendRef.current.find((r) => r.assetId === assetId);
      if (!reserve) return;
      const poolObj: OnChainPool = {
        kind: "blend-v2.1",
        contractId: reserve.poolId,
        tokenId: reserve.assetId,
        tokenSymbol: reserve.symbol,
        wasmHashHex: reserve.wasmHashHex,
        isExternalRef: reserve.isExternalRef,
        totalDeposits: reserve.totalSupply,
        totalBorrowed: reserve.totalBorrowed,
        utilizationPct: reserve.utilizationPct,
        withdrawRequestType: reserve.withdrawRequestType,
      };
      setOnChainPool(poolObj);
      onChainPoolRef.current = poolObj;
      setPoolCash(reserve.poolCash);
      setPosition(reserve.position);
      setDebt(reserve.liabilities);
      setStatus(
        `Selected Blend v2.1 ${reserve.symbol} reserve (${reserve.utilizationPct.toFixed(1)}% utilized) · Your position: ${formatXlm(reserve.position)} ${reserve.symbol}.`,
      );
    },
    [setStatus],
  );

  const clearOnChainPool = useCallback(() => {
    setOnChainPool(null);
    onChainPoolRef.current = null;
    setDiscoveredBlendReserves([]);
    discoveredBlendRef.current = [];
    setPoolCash(0n);
    setPosition(0n);
    setDebt(0n);
    setHistory([]);
    try {
      localStorage.removeItem(WALLET_POOL_STORAGE_KEY);
    } catch {
      // Ignore storage issues.
    }
    setStatus("Select Live Blend v2.1 Pool or deploy an isolated test pool.");
  }, [setStatus]);

  const refreshOnChainPool = useCallback(async () => {
    const activeWallet = walletRef.current;
    const pool = onChainPoolRef.current;
    if (!activeWallet || !pool) return;
    await runAction("Syncing live balances from Stellar Testnet RPC…", async () => {
      const { nextCash, nextPosition } = await fetchOnChainPoolState(
        pool.contractId,
        activeWallet.address,
        false,
      );
      setStatus(
        `Synced on-chain · Cash ${formatXlm(nextCash)} ${pool.tokenSymbol} · Your position ${formatXlm(nextPosition)} ${pool.tokenSymbol}.`,
      );
    });
  }, [fetchOnChainPoolState, runAction, setStatus]);

  // 100% On-Chain Freighter Deposit / Borrow / Repay
  const walletDeposit = useCallback(
    async (amountStr: string) => {
      const activeWallet = walletRef.current;
      const pool = onChainPoolRef.current;
      if (!activeWallet || !pool) return;
      await runAction(
        pool.kind === "blend-v2.1"
          ? "Approve Blend v2.1 Supply transaction in Freighter…"
          : "Approve deposit transaction in Freighter…",
        async () => {
          const amount = parseXlmAmount(amountStr, "Deposit amount");
          const receipt =
            pool.kind === "blend-v2.1"
              ? await invokeContractWithFreighter(
                  server,
                  activeWallet.address,
                  pool.contractId,
                  "submit",
                  [
                    addr(activeWallet.address),
                    addr(activeWallet.address),
                    addr(activeWallet.address),
                    xdr.ScVal.scvVec([
                      encodeBlendRequest({
                        address: pool.tokenId,
                        amount,
                        requestType: BlendRequestType.Supply,
                      }),
                    ]),
                  ],
                )
              : await invokeContractWithFreighter(
                  server,
                  activeWallet.address,
                  pool.contractId,
                  "deposit",
                  [addr(activeWallet.address), amountValue(amount)],
                );
          if (receipt.status !== "SUCCESS") {
            throw new Error("Deposit transaction failed on-chain.");
          }
          const { nextCash, nextPosition } = await fetchOnChainPoolState(
            pool.contractId,
            activeWallet.address,
          );
          setStatus(
            `${pool.kind === "blend-v2.1" ? "Supplied" : "Deposited"} ${formatXlm(amount)} ${pool.tokenSymbol} on-chain. Position: ${formatXlm(nextPosition)} · Pool cash: ${formatXlm(nextCash)}.`,
          );
          pushActivity(
            "success",
            `${pool.kind === "blend-v2.1" ? "Supplied to Blend v2.1" : "Deposited"} ${formatXlm(amount)} ${pool.tokenSymbol} via Freighter`,
            `Ledger #${receipt.ledger}`,
            receipt.txHash,
          );
        },
      );
    },
    [fetchOnChainPoolState, pushActivity, runAction, server, setStatus],
  );

  const walletBorrow = useCallback(
    async (amountStr: string) => {
      const activeWallet = walletRef.current;
      const pool = onChainPoolRef.current;
      if (!activeWallet || !pool) return;
      await runAction("Approve borrow transaction in Freighter…", async () => {
        const amount = parseXlmAmount(amountStr, "Borrow amount");
        if (amount > poolCash) {
          throw new Error("Borrow amount exceeds current pool cash.");
        }
        const receipt = await invokeContractWithFreighter(
          server,
          activeWallet.address,
          pool.contractId,
          "borrow",
          [addr(activeWallet.address), amountValue(amount)],
        );
        if (receipt.status !== "SUCCESS") {
          throw new Error("Borrow transaction failed on-chain.");
        }
        const { nextCash } = await fetchOnChainPoolState(
          pool.contractId,
          activeWallet.address,
        );
        setStatus(
          `Borrowed ${formatXlm(amount)} ${pool.tokenSymbol} on-chain. Pool cash is now ${formatXlm(nextCash)} ${pool.tokenSymbol}.`,
        );
        pushActivity(
          "warn",
          `Borrowed ${formatXlm(amount)} ${pool.tokenSymbol} via Freighter`,
          `Pool cash now ${formatXlm(nextCash)} ${pool.tokenSymbol}`,
          receipt.txHash,
        );
      });
    },
    [fetchOnChainPoolState, poolCash, pushActivity, runAction, server, setStatus],
  );

  const walletRepay = useCallback(
    async (amountStr?: string) => {
      const activeWallet = walletRef.current;
      const pool = onChainPoolRef.current;
      if (!activeWallet || !pool || debt === 0n) return;
      await runAction("Approve repay transaction in Freighter…", async () => {
        const amount = amountStr
          ? parseXlmAmount(amountStr, "Repay amount")
          : debt;
        const capped = amount > debt ? debt : amount;
        const receipt = await invokeContractWithFreighter(
          server,
          activeWallet.address,
          pool.contractId,
          "repay",
          [addr(activeWallet.address), amountValue(capped)],
        );
        if (receipt.status !== "SUCCESS") {
          throw new Error("Repay transaction failed on-chain.");
        }
        const { nextCash } = await fetchOnChainPoolState(
          pool.contractId,
          activeWallet.address,
        );
        setStatus(
          `Repaid ${formatXlm(capped)} ${pool.tokenSymbol} on-chain. Pool cash restored to ${formatXlm(nextCash)} ${pool.tokenSymbol}.`,
        );
        pushActivity(
          "success",
          `Repaid ${formatXlm(capped)} ${pool.tokenSymbol} via Freighter`,
          `Pool cash now ${formatXlm(nextCash)} ${pool.tokenSymbol}`,
          receipt.txHash,
        );
      });
    },
    [debt, fetchOnChainPoolState, pushActivity, runAction, server, setStatus],
  );

  const submitExitOnChain = useCallback(
    async (ticketHex: string) => {
      const activeWallet = walletRef.current;
      if (!activeWallet || !activeWallet.isTestnet) {
        setWalletModalOpen(true);
        return;
      }
      setActiveTicketHex(ticketHex);
      try {
        await runAction("Checking on-chain conditions & submitting exit…", async () => {
          const targetRow = rowsRef.current.find(
            (r) => r.bundle.terms.ticketHex === ticketHex,
          );
          if (!targetRow) return;
          const result = await submitExitWithFreighter(
            server,
            activeWallet.address,
            targetRow.bundle,
          );
          if (result.status === "landed") {
            const updated = rowsRef.current.map((r) =>
              r.bundle.terms.ticketHex === ticketHex
                ? { ...r, state: "landed" as const, hash: result.txHash }
                : r,
            );
            persistRows(updated);
            setReadyProbes((prev) => {
              const next = { ...prev };
              delete next[ticketHex];
              return next;
            });
            setStatus(
              `Exit landed on ledger #${result.ledger}. Received ${formatXlm(result.gain)} directly into your wallet.`,
            );
            pushActivity(
              "success",
              `Exit landed on-chain · +${formatXlm(result.gain)}`,
              `Ledger #${result.ledger}`,
              result.txHash,
            );
            if (onChainPoolRef.current) {
              await fetchOnChainPoolState(
                onChainPoolRef.current.contractId,
                activeWallet.address,
              );
            }
          } else if (
            result.status === "cancelled" ||
            result.status === "expired" ||
            result.status === "already_used"
          ) {
            const nextState: ExitState =
              result.status === "already_used" ? "used" : result.status;
            persistRows(
              rowsRef.current.map((r) =>
                r.bundle.terms.ticketHex === ticketHex
                  ? { ...r, state: nextState }
                  : r,
              ),
            );
            setStatus(result.reason, true);
          } else if (result.status === "preflight_rejected") {
            const friendly = friendlyPreflightReason(result.reason);
            if (!result.retryable) {
              persistRows(
                rowsRef.current.map((r) =>
                  r.bundle.terms.ticketHex === ticketHex
                    ? { ...r, state: "refused" as const }
                    : r,
                ),
              );
            } else {
              setReadyProbes((prev) => ({
                ...prev,
                [ticketHex]: {
                  ready: false,
                  reason: friendly,
                  checkedLedger: latestLedger,
                },
              }));
            }
            setStatus(friendly, true);
            pushActivity("warn", "Cannot land yet (0 gas spent)", friendly);
          } else {
            setStatus(result.reason, true);
          }
        });
      } finally {
        setActiveTicketHex(null);
      }
    },
    [fetchOnChainPoolState, latestLedger, persistRows, pushActivity, runAction, server, setStatus],
  );

  const relayExitViaCloud = useCallback(
    async (ticketHex: string) => {
      if (!cloudRelayerRef.current) return;
      setActiveTicketHex(ticketHex);
      try {
        await runAction("Requesting Cloud Relayer to submit exit…", async () => {
          const targetRow = rowsRef.current.find(
            (r) => r.bundle.terms.ticketHex === ticketHex,
          );
          if (!targetRow) return;
          const res = await triggerCloudRelayerLand(targetRow.bundle);
          if (res.state === "landed" && res.txHash) {
            persistRows(
              rowsRef.current.map((r) =>
                r.bundle.terms.ticketHex === ticketHex
                  ? { ...r, state: "landed" as const, hash: res.txHash ?? undefined }
                  : r,
              ),
            );
            const gainBig = res.gain ? BigInt(res.gain) : 0n;
            setStatus(
              `Cloud Relayer landed your exit on ledger #${res.ledger ?? ""}! +${formatXlm(gainBig)} sent directly to your wallet.`,
            );
            pushActivity(
              "success",
              `Relayed on-chain by Cloud Agent · +${formatXlm(gainBig)}`,
              `Fee paid by ${shortAddress(res.relayerPublicKey)}`,
              res.txHash,
            );
            if (onChainPoolRef.current && walletRef.current) {
              await fetchOnChainPoolState(
                onChainPoolRef.current.contractId,
                walletRef.current.address,
              );
            }
          } else if (
            res.state === "cancelled" ||
            res.state === "expired" ||
            res.state === "used" ||
            res.state === "refused"
          ) {
            persistRows(
              rowsRef.current.map((r) =>
                r.bundle.terms.ticketHex === ticketHex
                  ? { ...r, state: res.state as ExitState }
                  : r,
              ),
            );
            setStatus(friendlyPreflightReason(res.lastReason ?? res.state), true);
          } else {
            const friendly = friendlyPreflightReason(
              res.lastReason ?? "Waiting for pool liquidity to meet your floor.",
            );
            setReadyProbes((prev) => ({
              ...prev,
              [ticketHex]: {
                ready: false,
                reason: friendly,
                checkedLedger: latestLedger,
              },
            }));
            setStatus(`Cloud Relayer holding (0 gas spent): ${friendly}`, true);
          }
        });
      } finally {
        setActiveTicketHex(null);
      }
    },
    [fetchOnChainPoolState, latestLedger, persistRows, pushActivity, runAction, setStatus],
  );

  // Disposable Demo Mode helpers (strictly disabled once wallet is connected)
  const refreshDemoPool = useCallback(
    async (current: DemoSession) => {
      const [nextCash, nextPosition, nextDebt] = await Promise.all([
        readContract<bigint>(
          server,
          current.pool,
          "cash",
          [],
          current.relayer.publicKey(),
        ),
        readContract<bigint>(
          server,
          current.pool,
          "deposit_of",
          [addr(current.lender.publicKey())],
          current.relayer.publicKey(),
        ),
        readContract<bigint>(
          server,
          current.pool,
          "borrowed_of",
          [addr(current.borrower.publicKey())],
          current.relayer.publicKey(),
        ),
      ]);
      setPoolCash(nextCash);
      setPosition(nextPosition);
      setDebt(nextDebt);
      setHistory((prev) => [
        ...prev.slice(-19),
        {
          t: Date.now(),
          cash: toXlmNumber(nextCash),
          debt: toXlmNumber(nextDebt),
          position: toXlmNumber(nextPosition),
        },
      ]);
      return { nextCash, nextPosition, nextDebt };
    },
    [server],
  );

  const demoPoolCall = useCallback(
    async (actor: Keypair, pool: string, func: string, amount: bigint) => {
      const receipt = await invokeContract(server, actor, pool, func, [
        addr(actor.publicKey()),
        amountValue(amount),
      ]);
      if (receipt.status !== "SUCCESS") {
        throw new Error(`Pool ${func} did not land. Check testnet before retrying.`);
      }
      return receipt;
    },
    [server],
  );

  const createDemoPosition = useCallback(async () => {
    if (walletRef.current) return;
    await runAction(
      "Funding disposable accounts & deploying isolated Testnet demo pool…",
      async () => {
        const lender = Keypair.random();
        const borrower = Keypair.random();
        const relayer = Keypair.random();
        await Promise.all(
          [lender, borrower, relayer].map((k) =>
            fundTestnetAccount(k.publicKey()),
          ),
        );
        setStatus("Deploying isolated LendingFixture contract on Testnet…");
        const { contractId: pool, txHash } = await deployContract(
          server,
          relayer,
          fixtureHash,
          [addr(XLM_TOKEN_ID), addr(relayer.publicKey())],
        );
        pushActivity("info", "Deployed demo pool", shortAddress(pool, 8, 6), txHash);
        setStatus("Supplying 1,000 XLM and draining pool to 0 XLM…");
        await demoPoolCall(lender, pool, "deposit", 1000n * STROOPS);
        await demoPoolCall(borrower, pool, "deposit", 500n * STROOPS);
        await demoPoolCall(borrower, pool, "borrow", 1500n * STROOPS);
        const created: DemoSession = { lender, borrower, relayer, pool };
        setDemoSession(created);
        demoRef.current = created;
        setHistory([]);
        await refreshDemoPool(created);
        setStatus(
          "Demo pool live at 0 XLM cash. Sign a Wait exit, then click Repay pool.",
        );
        pushActivity("success", "Disposable demo pool active (1,000 XLM supplied)");
      },
    );
  }, [demoPoolCall, fixtureHash, pushActivity, refreshDemoPool, runAction, server, setStatus]);

  const demoBorrow = useCallback(async () => {
    const current = demoRef.current;
    if (!current || walletRef.current) return;
    await runAction("Borrowing liquidity from the demo pool…", async () => {
      const hasEarly = rowsRef.current.some(
        (row) =>
          row.state === "open" &&
          row.bundle.target === current.pool &&
          row.bundle.terms.cashBelow !== null,
      );
      const amount =
        hasEarly && poolCash > 400n * STROOPS ? 400n * STROOPS : poolCash;
      if (amount === 0n) return;
      const receipt = await demoPoolCall(current.borrower, current.pool, "borrow", amount);
      const { nextCash } = await refreshDemoPool(current);
      setStatus(`Borrowed ${formatXlm(amount)} XLM. Pool cash is now ${formatXlm(nextCash)} XLM.`);
      pushActivity("warn", `Demo borrower drew ${formatXlm(amount)} XLM`, undefined, receipt.txHash);
    });
  }, [demoPoolCall, poolCash, pushActivity, refreshDemoPool, runAction, setStatus]);

  const demoRepay = useCallback(async () => {
    const current = demoRef.current;
    if (!current || debt === 0n || walletRef.current) return;
    await runAction("Repaying borrower debt into the demo pool…", async () => {
      const receipt = await demoPoolCall(current.borrower, current.pool, "repay", debt);
      const { nextCash } = await refreshDemoPool(current);
      setStatus(`Repaid pool debt. Pool cash restored to ${formatXlm(nextCash)} XLM.`);
      pushActivity("success", `Demo borrower repaid ${formatXlm(debt)} XLM`, undefined, receipt.txHash);
    });
  }, [debt, demoPoolCall, pushActivity, refreshDemoPool, runAction, setStatus]);

  // Shared Exit Signing (100% Freighter in Wallet Mode; Demo Keypair only when disconnected)
  const signExitOrder = useCallback(
    async (values: SignExitFormValues) => {
      const activeWallet = walletRef.current;
      const livePool = onChainPoolRef.current;
      const demo = demoRef.current;

      const isWallet = Boolean(activeWallet);
      await runAction(
        isWallet
          ? "Approve SorobanAuthorizationEntry signature in Freighter…"
          : "Signing SorobanAuthorizationEntry with disposable lender…",
        async () => {
          const amount = parseXlmAmount(values.amount, "Withdrawal");
          const minGain = parseXlmAmount(values.floor, "Minimum payout");
          const early = values.mode === "early";
          const cashBelow = early
            ? parseXlmAmount(values.trigger, "Cash trigger")
            : null;
          const lifetime = Number(values.expiry);

          if (amount > position || minGain > amount) {
            throw new Error(
              "Use a withdrawal within your deposited position and a floor at or below it.",
            );
          }
          if (!Number.isInteger(lifetime) || lifetime < 5 || lifetime > 17280) {
            throw new Error("Expiry must be between 5 and 17,280 ledgers.");
          }
          if (cashBelow !== null && cashBelow <= amount) {
            throw new Error(
              "Set the early-exit cash trigger above your withdrawal amount.",
            );
          }

          const ledger = await server.getLatestLedger();
          setLatestLedger(ledger.sequence);

          if (activeWallet) {
            if (!activeWallet.isTestnet) {
              throw new Error("Switch Freighter to Stellar Testnet before signing.");
            }
            if (!livePool) {
              throw new Error("Deploy or load an on-chain pool first.");
            }
            const signerAddr = activeWallet.address;
            const built =
              livePool.kind === "blend-v2.1"
                ? buildBlendExit({
                    posternId,
                    poolId: livePool.contractId,
                    signer: signerAddr,
                    asset: livePool.tokenId,
                    amount,
                    minGain,
                    cashBelow,
                    code: livePool.wasmHashHex,
                    validUntil: ledger.sequence + lifetime,
                    ticket: randomBytes32Hex(),
                    requestType: livePool.withdrawRequestType ?? BlendRequestType.Withdraw,
                    label: early
                      ? `Blend v2.1 Early exit (${formatXlm(amount)} ${livePool.tokenSymbol})`
                      : `Blend v2.1 Wait exit (${formatXlm(amount)} ${livePool.tokenSymbol})`,
                  })
                : buildExit({
                    posternId,
                    signer: signerAddr,
                    target: livePool.contractId,
                    func: "withdraw",
                    args: [addr(signerAddr), amountValue(amount)],
                    terms: {
                      token: livePool.tokenId,
                      minGain,
                      cashBelow,
                      code: livePool.wasmHashHex,
                      validUntil: ledger.sequence + lifetime,
                      ticket: randomBytes32Hex(),
                    },
                    label: early
                      ? `Early trigger exit (${formatXlm(amount)} ${livePool.tokenSymbol})`
                      : `Wait-for-cash exit (${formatXlm(amount)} ${livePool.tokenSymbol})`,
                    adapter: "lending-fixture",
                  });
            const bundle = await signExit(
              built,
              createFreighterAuthSigner(signerAddr),
            );
            const check = inspectBundleOffline(bundle);
            if (!check.valid || !check.signatureVerified) {
              throw new Error(
                `Freighter signature verification failed: ${check.errors[0] ?? "invalid Ed25519 signature"}`,
              );
            }
            persistRows([
              { bundle, amount: amount.toString(), state: "open", createdAt: Date.now() },
              ...rowsRef.current,
            ]);

            // Auto-arm on the 24/7 Cloud Relayer when online & Watch is enabled
            if (cloudRelayerRef.current && autoSubmitRef.current) {
              try {
                const relayed = await registerExitWithCloudRelayer(bundle);
                if (relayed?.state === "landed" && relayed.txHash) {
                  persistRows(
                    rowsRef.current.map((r) =>
                      r.bundle.terms.ticketHex === bundle.terms.ticketHex
                        ? { ...r, state: "landed" as const, hash: relayed.txHash ?? undefined }
                        : r,
                    ),
                  );
                  const gainBig = relayed.gain ? BigInt(relayed.gain) : amount;
                  setStatus(
                    `Cloud Relayer landed your exit immediately! +${formatXlm(gainBig)} ${livePool.tokenSymbol} settled to your wallet.`,
                  );
                  pushActivity(
                    "success",
                    `Landed by Cloud Relayer · +${formatXlm(gainBig)} ${livePool.tokenSymbol}`,
                    `Fee paid by ${shortAddress(relayed.relayerPublicKey)}`,
                    relayed.txHash,
                  );
                  await fetchOnChainPoolState(livePool.contractId, signerAddr);
                  return;
                }
                setStatus(
                  "Exit signed with Freighter & armed on 24/7 Cloud Relayer! It will land automatically once pool cash returns.",
                );
                pushActivity(
                  "success",
                  `Signed & armed on Cloud Relayer · ${formatXlm(amount)} ${livePool.tokenSymbol}`,
                  `Relayer ${shortAddress(cloudRelayerRef.current.relayerPublicKey)} watching every ledger`,
                );
                return;
              } catch {
                // Fall back seamlessly to local watcher if cloud relayer call fails
              }
            }

            setStatus(
              "Exit signed with Freighter! Watcher is probing on-chain preflight; submit on-chain when ready or relay via CLI.",
            );
            pushActivity(
              "success",
              `Signed ${early ? "Early" : "Wait"} exit via Freighter · ${formatXlm(amount)} ${livePool.tokenSymbol}`,
              `Pinned Wasm ${livePool.wasmHashHex.slice(0, 10)}… · Ticket ${bundle.terms.ticketHex.slice(0, 10)}…`,
            );
            return;
          }

          if (!demo) throw new Error("Launch a demo pool first.");
          const signerAddr = demo.lender.publicKey();
          const built = buildExit({
            posternId,
            signer: signerAddr,
            target: demo.pool,
            func: "withdraw",
            args: [addr(signerAddr), amountValue(amount)],
            terms: {
              token: XLM_TOKEN_ID,
              minGain,
              cashBelow,
              code: fixtureHash,
              validUntil: ledger.sequence + lifetime,
              ticket: randomBytes32Hex(),
            },
            label: early
              ? `Early trigger exit (${formatXlm(amount)} XLM)`
              : `Wait-for-cash exit (${formatXlm(amount)} XLM)`,
            adapter: "lending-fixture",
          });
          const bundle = await signExit(built, demo.lender);
          persistRows([
            { bundle, amount: amount.toString(), state: "open", createdAt: Date.now() },
            ...rowsRef.current,
          ]);
          setStatus(
            early
              ? "Early exit signed. Borrow to push cash below your trigger."
              : "Wait exit signed. Watcher will auto-submit once pool cash returns.",
          );
          pushActivity(
            "success",
            `Signed ${early ? "Early" : "Wait"} exit · ${formatXlm(amount)} XLM`,
            `Floor ${formatXlm(minGain)} XLM · Ticket ${bundle.terms.ticketHex.slice(0, 10)}…`,
          );
        },
      );
    },
    [fixtureHash, persistRows, position, posternId, pushActivity, runAction, server, setStatus],
  );

  const cancelExitOrder = useCallback(
    async (ticketHex: string) => {
      await runAction("Submitting durable cancellation on Stellar Testnet…", async () => {
        const activeWallet = walletRef.current;
        const demo = demoRef.current;
        const targetRow = rowsRef.current.find(
          (r) => r.bundle.terms.ticketHex === ticketHex,
        );
        if (!targetRow) return;

        let txHash: string;
        if (activeWallet && activeWallet.isTestnet && activeWallet.address === targetRow.bundle.signer) {
          setStatus("Approve durable cancellation transaction in Freighter…");
          const receipt = await invokeContractWithFreighter(
            server,
            activeWallet.address,
            targetRow.bundle.posternId,
            "cancel",
            [
              addr(activeWallet.address),
              nativeToScVal(hexToBytes(targetRow.bundle.terms.ticketHex), {
                type: "bytes",
              }),
            ],
          );
          if (receipt.status !== "SUCCESS") {
            throw new Error("Freighter cancellation did not land.");
          }
          txHash = receipt.txHash;
        } else if (!activeWallet && demo && demo.lender.publicKey() === targetRow.bundle.signer) {
          const receipt = await cancelExit(
            server,
            demo.lender,
            targetRow.bundle.posternId,
            targetRow.bundle.terms.ticketHex,
          );
          if (receipt.status !== "SUCCESS") {
            throw new Error("Cancellation did not land. You can retry.");
          }
          txHash = receipt.txHash;
        } else {
          throw new Error(
            "Connect the signing Freighter account on Stellar Testnet to cancel this exit.",
          );
        }

        persistRows(
          rowsRef.current.map((r) =>
            r.bundle.terms.ticketHex === ticketHex
              ? { ...r, state: "cancelled" as const, hash: txHash }
              : r,
          ),
        );
        setStatus("Exit durably cancelled on Stellar Testnet.");
        pushActivity(
          "warn",
          "Exit durably cancelled on-chain",
          `Ticket ${ticketHex.slice(0, 10)}… invalidated`,
          txHash,
        );
      });
    },
    [persistRows, pushActivity, runAction, server, setStatus],
  );

  const clearInactiveExits = useCallback(() => {
    persistRows(rowsRef.current.filter((r) => r.state === "open"));
    pushActivity("info", "Cleared inactive exits from local browser ledger");
  }, [persistRows, pushActivity]);

  const inspectInVerifier = useCallback(
    (bundle: SignedExitBundle) => {
      setInspectedBundle(bundle);
      setRoute("exits");
    },
    [setRoute],
  );

  // Ledger-close Watcher:
  // - In Wallet Mode: runs REAL read-only Soroban preflight simulation (`prepareExitTransaction`)
  //   with zero fake keys and flags ready-to-land exits immediately.
  // - In Demo Mode (no wallet): auto-submits via disposable relayer.
  useEffect(() => {
    const watchLedger = async () => {
      if (busyRef.current || watchingRef.current) return;
      const activeWallet = walletRef.current;
      const demo = demoRef.current;
      const openExits = rowsRef.current.filter((row) => row.state === "open");
      if (openExits.length === 0) return;

      if (activeWallet) {
        if (!activeWallet.isTestnet || !autoSubmitRef.current) return;
        setWatching(true);
        watchingRef.current = true;
        try {
          const ledger = (await server.getLatestLedger()).sequence;
          setLatestLedger(ledger);
          if (ledger <= lastLedgerRef.current) return;
          lastLedgerRef.current = ledger;

          const nextProbes: Record<string, PreflightProbe> = {};
          let changed = false;
          const updatedRows = [...rowsRef.current];

          for (const row of openExits) {
            if (row.bundle.posternId !== posternId) continue;

            // Sync with Cloud Relayer first if online (may have already landed autonomously!)
            if (cloudRelayerRef.current) {
              const cloud = await fetchCloudExitStatus(
                row.bundle.terms.ticketHex,
                row.bundle.signer,
              );
              if (cloud && cloud.state !== "watching") {
                const idx = updatedRows.findIndex(
                  (r) => r.bundle.terms.ticketHex === row.bundle.terms.ticketHex,
                );
                if (idx >= 0 && updatedRows[idx]) {
                  updatedRows[idx] = {
                    ...updatedRows[idx],
                    state: cloud.state as ExitState,
                    hash: cloud.txHash ?? updatedRows[idx].hash,
                  };
                  changed = true;
                  if (cloud.state === "landed" && cloud.txHash) {
                    const gainBig = cloud.gain ? BigInt(cloud.gain) : BigInt(row.amount);
                    setStatus(
                      `Cloud Relayer landed your exit on ledger #${cloud.ledger ?? ledger}! +${formatXlm(gainBig)} settled to your wallet.`,
                    );
                    pushActivity(
                      "success",
                      `Auto-landed by Cloud Relayer · +${formatXlm(gainBig)}`,
                      `Fee paid by ${shortAddress(cloud.relayerPublicKey)}`,
                      cloud.txHash,
                    );
                  }
                }
                continue;
              }
            }

            const prep = await prepareExitTransaction(
              server,
              activeWallet.address,
              row.bundle,
            );
            nextProbes[row.bundle.terms.ticketHex] = {
              ready: prep.ok,
              reason: prep.ok
                ? undefined
                : friendlyPreflightReason(
                    prep.errorName
                      ? `#${prep.contractErrorCode} ${prep.errorName}: ${prep.reason}`
                      : prep.reason,
                  ),
              checkedLedger: ledger,
            };
          }
          if (changed) {
            persistRows(updatedRows);
          }
          setReadyProbes(nextProbes);
          if (onChainPoolRef.current) {
            await fetchOnChainPoolState(
              onChainPoolRef.current.contractId,
              activeWallet.address,
              false,
            );
          }
        } catch {
          // Reconnects on next ledger tick.
        } finally {
          setWatching(false);
          watchingRef.current = false;
        }
        return;
      }

      if (!demo || !autoSubmitRef.current) return;
      setWatching(true);
      watchingRef.current = true;
      try {
        const ledger = (await server.getLatestLedger()).sequence;
        setLatestLedger(ledger);
        if (ledger <= lastLedgerRef.current) return;
        lastLedgerRef.current = ledger;

        let changed = false;
        const updatedRows = [...rowsRef.current];
        for (let i = 0; i < updatedRows.length; i++) {
          const row = updatedRows[i];
          if (!row || row.state !== "open" || row.bundle.posternId !== posternId) {
            continue;
          }
          const result = await tryLand(server, demo.relayer, row.bundle);
          if (result.status === "landed") {
            updatedRows[i] = { ...row, state: "landed", hash: result.txHash };
            changed = true;
            setStatus(
              `Exit landed on ledger #${result.ledger}. Lender received ${formatXlm(result.gain)} XLM.`,
            );
            pushActivity(
              "success",
              `Exit landed · +${formatXlm(result.gain)} XLM`,
              `Relayed on ledger #${result.ledger}`,
              result.txHash,
            );
          } else if (result.status === "cancelled" || result.status === "expired") {
            updatedRows[i] = { ...row, state: result.status };
            changed = true;
          } else if (result.status === "already_used") {
            updatedRows[i] = { ...row, state: "used" };
            changed = true;
          } else if (result.status === "preflight_rejected" && !result.retryable) {
            updatedRows[i] = { ...row, state: "refused" };
            changed = true;
          } else if (result.status === "preflight_rejected" && result.retryable) {
            const friendly = friendlyPreflightReason(result.reason);
            const tk = row.bundle.terms.ticketHex;
            setReadyProbes((prev) => {
              const prevEntry = prev[tk];
              if (!prevEntry || prevEntry.reason !== friendly) {
                setStatus(`Pool illiquid — relayer holding (auth preserved, 0 gas spent): ${friendly}`);
                pushActivity("warn", "Refused at 0 cash (auth preserved · 0 gas)", friendly);
              }
              return {
                ...prev,
                [tk]: {
                  ready: false,
                  reason: friendly,
                  checkedLedger: ledger,
                },
              };
            });
          }
        }
        if (changed) persistRows(updatedRows);
        await refreshDemoPool(demo);
      } catch {
        setStatus("Watcher will reconnect on the next ledger.", true);
      } finally {
        setWatching(false);
        watchingRef.current = false;
      }
    };

    const interval = window.setInterval(() => void watchLedger(), 4500);
    return () => window.clearInterval(interval);
  }, [fetchOnChainPoolState, persistRows, posternId, pushActivity, refreshDemoPool, server, setStatus]);

  const isWalletMode = Boolean(wallet);
  const activePoolId = isWalletMode
    ? (onChainPool?.contractId ?? null)
    : (demoSession?.pool ?? null);
  const activeTokenSymbol = isWalletMode
    ? (onChainPool?.tokenSymbol ?? "XLM")
    : "XLM";

  const value = useMemo<PosternContextValue>(
    () => ({
      route,
      setRoute,
      posternId,
      fixtureHash,
      isWalletMode,
      freighterDetected,
      wallet,
      walletBalance,
      walletConnecting,
      walletModalOpen,
      setWalletModalOpen,
      connectWallet,
      disconnectWallet,
      refreshWalletStatus,
      fundConnectedWallet,
      onChainPool,
      discoveredBlendReserves,
      selectBlendReserve,
      deployOnChainPool,
      loadBlendV21Pool,
      loadOnChainPool,
      clearOnChainPool,
      refreshOnChainPool,
      walletDeposit,
      walletBorrow,
      walletRepay,
      submitExitOnChain,
      relayExitViaCloud,
      cloudRelayer,
      activeTicketHex,
      readyProbes,
      demoSession,
      createDemoPosition,
      demoBorrow,
      demoRepay,
      activePoolId,
      activeTokenSymbol,
      rows,
      poolCash,
      position,
      debt,
      latestLedger,
      busy,
      busyLabel,
      watching,
      autoSubmit,
      setAutoSubmit,
      statusMessage,
      statusError,
      activity,
      history,
      inspectedBundle,
      setInspectedBundle,
      inspectInVerifier,
      signExitOrder,
      cancelExitOrder,
      clearInactiveExits,
    }),
    [
      route,
      setRoute,
      posternId,
      fixtureHash,
      isWalletMode,
      freighterDetected,
      wallet,
      walletBalance,
      walletConnecting,
      walletModalOpen,
      connectWallet,
      disconnectWallet,
      refreshWalletStatus,
      fundConnectedWallet,
      onChainPool,
      discoveredBlendReserves,
      selectBlendReserve,
      deployOnChainPool,
      loadBlendV21Pool,
      loadOnChainPool,
      clearOnChainPool,
      refreshOnChainPool,
      walletDeposit,
      walletBorrow,
      walletRepay,
      submitExitOnChain,
      relayExitViaCloud,
      cloudRelayer,
      activeTicketHex,
      readyProbes,
      demoSession,
      createDemoPosition,
      demoBorrow,
      demoRepay,
      activePoolId,
      activeTokenSymbol,
      rows,
      poolCash,
      position,
      debt,
      latestLedger,
      busy,
      busyLabel,
      watching,
      autoSubmit,
      statusMessage,
      statusError,
      activity,
      history,
      inspectedBundle,
      inspectInVerifier,
      signExitOrder,
      cancelExitOrder,
      clearInactiveExits,
    ],
  );

  return (
    <PosternContext.Provider value={value}>{children}</PosternContext.Provider>
  );
}

export function usePostern() {
  const ctx = useContext(PosternContext);
  if (!ctx) throw new Error("usePostern must be used within PosternProvider");
  return ctx;
}
