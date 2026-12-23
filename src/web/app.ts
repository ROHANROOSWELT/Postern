import { Address, Keypair, nativeToScVal } from "@stellar/stellar-sdk";
import { DEMO_POOL_WASM_HASH, DEMO_POSTERN_ID } from "../demo-network.js";
import {
  buildExit,
  cancelExit,
  createTestnetServer,
  deployContract,
  fundTestnetAccount,
  invokeContract,
  randomBytes32Hex,
  readContract,
  signExit,
  tryLand,
  type SignedExitBundle,
} from "../sdk/index.js";

const stroops = 10_000_000n;
const params = new URLSearchParams(location.search);
const posternId = params.get("postern") ?? DEMO_POSTERN_ID;
const fixtureHash = params.get("poolWasm") ?? DEMO_POOL_WASM_HASH;
const xlm = "CDLZFC3SYJYDZT7K67VZ75HPJVIEUVNIXF47ZG2FB2RMQQVU2HHGCYSC";
const server = createTestnetServer();
const explorer = "https://stellar.expert/explorer/testnet";
const storageKey = "postern-demo-exits-v1";
const addr = (value: string) => Address.fromString(value).toScVal();
const amountValue = (amount: bigint) => nativeToScVal(amount, { type: "i128" });

function element<T extends HTMLElement>(id: string): T {
  const value = document.getElementById(id);
  if (!value) throw new Error(`Missing element ${id}`);
  return value as T;
}
const form = element<HTMLFormElement>("exit-form");
const terms = element<HTMLFieldSetElement>("terms");
const status = element("status");
const start = element<HTMLButtonElement>("start");
const drain = element<HTMLButtonElement>("drain");
const repay = element<HTMLButtonElement>("repay");
const watch = element<HTMLInputElement>("watch");
const list = element("exit-list");

interface Session {
  lender: Keypair;
  borrower: Keypair;
  relayer: Keypair;
  pool: string;
}
type ExitState = "open" | "landed" | "cancelled" | "expired" | "used" | "refused";

interface ExitRow {
  bundle: SignedExitBundle;
  amount: string;
  state: ExitState;
  hash?: string;
}
let session: Session | undefined;
let rows: ExitRow[] = [];
try {
  const saved: unknown = JSON.parse(localStorage.getItem(storageKey) ?? "[]");
  if (Array.isArray(saved)) {
    rows = saved.filter((row): row is ExitRow =>
      row?.bundle?.network === "testnet" && typeof row.bundle.authEntryXdr === "string" &&
      typeof row.amount === "string" && typeof row.state === "string");
  }
} catch {
  // A disabled or stale browser store does not prevent a new demo.
}
let busy = false;
let watching = false;
let lastLedger = 0;
let poolCash = 0n;
let position = 0n;
let debt = 0n;

function format(amount: bigint): string {
  const whole = (amount / stroops).toLocaleString("en-US");
  const fraction = (amount % stroops).toString().padStart(7, "0").replace(/0+$/u, "");
  return fraction ? `${whole}.${fraction}` : whole;
}

function parseAmount(value: FormDataEntryValue | null, label: string): bigint {
  const decimal = String(value ?? "").trim();
  if (!/^\d{1,10}(\.\d{1,7})?$/u.test(decimal)) {
    throw new Error(`${label} must have up to seven decimal places.`);
  }
  const [whole = "0", part = ""] = decimal.split(".");
  const amount = BigInt(whole) * stroops + BigInt(part.padEnd(7, "0"));
  if (amount <= 0n) throw new Error(`${label} must be positive.`);
  return amount;
}

function message(text: string, problem = false) {
  status.textContent = text;
  status.classList.toggle("error", problem);
}

function stash() {
  try {
    localStorage.setItem(storageKey, JSON.stringify(rows));
  } catch {
    message("Browser storage is unavailable. Use Download to save your signed exit.", true);
  }
}

function download(bundle: SignedExitBundle) {
  const link = document.createElement("a");
  const url = URL.createObjectURL(new Blob([JSON.stringify(bundle, null, 2)], { type: "application/json" }));
  link.href = url;
  link.download = `postern-${bundle.terms.ticketHex.slice(0, 12)}.json`;
  link.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

const labels: Record<ExitState, string> = {
  open: "Waiting",
  landed: "Landed",
  cancelled: "Cancelled",
  expired: "Expired",
  used: "Already executed",
  refused: "Refused",
};

function render() {
  start.hidden = session !== undefined;
  start.disabled = busy;
  drain.hidden = repay.hidden = !session;
  drain.disabled = busy || poolCash === 0n;
  repay.disabled = busy || debt === 0n;
  terms.disabled = busy || !session || position === 0n;
  element("position").textContent = session ? format(position) : "—";
  element("cash").textContent = session ? format(poolCash) : "—";
  const open = rows.filter((row) => row.state === "open");
  element("open-count").textContent = `${open.length} open in this browser`;

  const out = document.createDocumentFragment();
  if (rows.length === 0) {
    const empty = document.createElement("p");
    empty.className = "empty";
    empty.textContent = "Signed exits will appear here.";
    out.append(empty);
  }
  for (const row of rows) {
    const wrapper = document.createElement("div");
    wrapper.className = "exit-row";
    const copy = document.createElement("div");
    const heading = document.createElement("p");
    heading.textContent = `${labels[row.state]} · ${format(BigInt(row.amount))} XLM exit`;
    const detail = document.createElement("p");
    detail.className = "details";
    const trigger = row.bundle.terms.cashBelow;
    const mode = trigger === null ? "" : ` · Cash below ${format(BigInt(trigger))} XLM`;
    detail.textContent = `Floor ${format(BigInt(row.bundle.terms.minGain))} XLM${mode} · Through ledger ${row.bundle.terms.validUntil}`;
    copy.append(heading, detail);
    const actions = document.createElement("div");
    actions.className = "row-actions";
    const file = document.createElement("button");
    file.type = "button";
    file.textContent = "Download";
    file.addEventListener("click", () => download(row.bundle));
    actions.append(file);
    if (row.hash && /^[0-9a-f]{64}$/u.test(row.hash)) {
      const view = document.createElement("a");
      view.textContent = "View transaction ↗";
      view.href = `${explorer}/tx/${row.hash}`;
      view.rel = "noopener noreferrer";
      view.target = "_blank";
      actions.append(view);
    }
    if (row.state === "open" && session?.lender.publicKey() === row.bundle.signer) {
      const cancel = document.createElement("button");
      cancel.type = "button";
      cancel.textContent = "Cancel";
      cancel.disabled = busy;
      cancel.addEventListener("click", () => void run("Cancelling exit…", async () => {
        if (!session) return;
        const receipt = await cancelExit(server, session.lender, row.bundle.posternId, row.bundle.terms.ticketHex);
        if (receipt.status !== "SUCCESS") throw new Error("Cancellation did not land. You can retry.");
        row.state = "cancelled";
        row.hash = receipt.txHash;
        stash();
        message("Exit cancelled on testnet.");
      }));
      actions.append(cancel);
    }
    wrapper.append(copy, actions);
    out.append(wrapper);
  }
  list.replaceChildren(out);
}

async function refresh(current: Session) {
  [poolCash, position, debt] = await Promise.all([
    readContract<bigint>(server, current.pool, "cash", [], current.relayer.publicKey()),
    readContract<bigint>(server, current.pool, "deposit_of", [addr(current.lender.publicKey())], current.relayer.publicKey()),
    readContract<bigint>(server, current.pool, "borrowed_of", [addr(current.borrower.publicKey())], current.relayer.publicKey()),
  ]);
}

async function run(label: string, action: () => Promise<void>) {
  if (busy) return;
  busy = true;
  message(label);
  render();
  try {
    await action();
  } catch (cause) {
    const firstLine = String(cause instanceof Error ? cause.message : cause).split("\n")[0];
    message(firstLine ?? "Testnet request failed.", true);
  } finally {
    busy = false;
    render();
  }
}

async function poolCall(actor: Keypair, pool: string, func: string, amount: bigint) {
  const receipt = await invokeContract(server, actor, pool, func, [addr(actor.publicKey()), amountValue(amount)]);
  if (receipt.status !== "SUCCESS") throw new Error(`Pool ${func} did not land. Check testnet before retrying.`);
}

start.addEventListener("click", () => void run("Funding disposable accounts and deploying the demo pool…", async () => {
  const lender = Keypair.random();
  const borrower = Keypair.random();
  const relayer = Keypair.random();
  await Promise.all([lender, borrower, relayer].map((key) => fundTestnetAccount(key.publicKey())));
  const { contractId: pool } = await deployContract(server, relayer, fixtureHash, [addr(xlm), addr(relayer.publicKey())]);
  message("Supplying 1,000 testnet XLM and draining the demo pool…");
  await poolCall(lender, pool, "deposit", 1000n * stroops);
  await poolCall(borrower, pool, "deposit", 500n * stroops);
  await poolCall(borrower, pool, "borrow", 1500n * stroops);
  const created = { lender, borrower, relayer, pool };
  await refresh(created);
  session = created;
  const link = element<HTMLAnchorElement>("pool-link");
  link.href = `${explorer}/contract/${pool}`;
  link.hidden = false;
  message("The pool is empty. Sign a Wait exit, then click Repay pool.");
}));

form.addEventListener("change", () => {
  const early = new FormData(form).get("mode") === "early";
  element("trigger-field").hidden = !early;
  element("mode-note").textContent = early
    ? "The exit can land only below your cash trigger. Similar triggers can accelerate a run."
    : "The exit can land as soon as the pool can pay the minimum.";
});

form.addEventListener("submit", (event) => {
  event.preventDefault();
  if (!session) return;
  // Capture inputs before run() disables the fieldset.
  const formData = new FormData(form);
  void run("Signing exit terms with the disposable lender…", async () => {
    const current = session;
    if (!current) return;
    const amount = parseAmount(formData.get("amount"), "Withdrawal");
    const minGain = parseAmount(formData.get("floor"), "Minimum payout");
    const early = formData.get("mode") === "early";
    const cashBelow = early ? parseAmount(formData.get("trigger"), "Cash trigger") : null;
    const lifetime = Number(formData.get("expiry"));
    if (amount > position || minGain > amount) throw new Error("Use a withdrawal within the position and a floor at or below it.");
    if (!Number.isInteger(lifetime) || lifetime < 5 || lifetime > 17280) throw new Error("Expiry must be from 5 to 17,280 ledgers.");
    if (cashBelow !== null && cashBelow <= amount) throw new Error("For this pool, set an early trigger above your withdrawal amount.");
    const ledger = await server.getLatestLedger();
    const signer = current.lender.publicKey();
    const built = buildExit({
      posternId,
      signer,
      target: current.pool,
      func: "withdraw",
      args: [addr(signer), amountValue(amount)],
      terms: { token: xlm, minGain, cashBelow, code: fixtureHash, validUntil: ledger.sequence + lifetime, ticket: randomBytes32Hex() },
    });
    const bundle = await signExit(built, current.lender);
    rows.unshift({ bundle, amount: amount.toString(), state: "open" });
    stash();
    message(early ? "Early exit signed. Borrow to bring pool cash below your trigger." : "Wait exit signed. The watcher will retry after liquidity returns.");
  });
});

drain.addEventListener("click", () => void run("Borrowing from the demo pool…", async () => {
  if (!session) return;
  const partial = rows.some((row) => row.state === "open" && row.bundle.target === session?.pool && row.bundle.terms.cashBelow !== null);
  const amount = partial && poolCash > 400n * stroops ? 400n * stroops : poolCash;
  if (amount === 0n) return;
  await poolCall(session.borrower, session.pool, "borrow", amount);
  await refresh(session);
  message(`Pool cash is now ${format(poolCash)} XLM.`);
}));

repay.addEventListener("click", () => void run("Repaying the demo pool…", async () => {
  if (!session || debt === 0n) return;
  await poolCall(session.borrower, session.pool, "repay", debt);
  await refresh(session);
  message(`Pool cash is now ${format(poolCash)} XLM.`);
}));

async function watchLedger() {
  if (busy || watching || !watch.checked || !session || !rows.some((row) => row.state === "open")) return;
  const current = session;
  watching = true;
  try {
    const ledger = (await server.getLatestLedger()).sequence;
    if (ledger <= lastLedger) return;
    lastLedger = ledger;
    for (const row of rows.filter(({ state }) => state === "open")) {
      if (row.bundle.posternId !== posternId) continue;
      const result = await tryLand(server, current.relayer, row.bundle);
      if (result.status === "landed") {
        row.state = "landed";
        row.hash = result.txHash;
        message(`Exit landed. Lender received ${format(result.gain)} testnet XLM.`);
      } else if (result.status === "cancelled" || result.status === "expired") {
        row.state = result.status;
      } else if (result.status === "already_used") {
        row.state = "used";
      } else if (result.status === "preflight_rejected" && !result.retryable) {
        row.state = "refused";
      }
    }
    stash();
    await refresh(current);
  } catch {
    message("The watcher will reconnect on the next ledger. Signed exits remain available for download.", true);
  } finally {
    watching = false;
    render();
  }
}
render();
window.setInterval(() => void watchLedger(), 4500);
