import { appendFile, writeFile } from 'node:fs/promises';
import { closedAt, ledgerArchiveUrl, readArchivedLedger } from "./stellar-archive.mjs";
import { Networks, StrKey, TransactionBuilder, scValToNative } from "@stellar/stellar-sdk";

const pool = "CBAKAZUEJBAFA2DCGBRS2WKJT3FNIMJBHTFL76AY7XMAVEINQNNIQWAO";
const asset = "CCW67TSZV3SSS2HXMBQ5JFGCKJNXKZM7UQUWUZPUTHXSTZLEO7SJMI75";
const poolHash = Buffer.from(StrKey.decodeContract(pool));
const assetHash = Buffer.from(StrKey.decodeContract(asset));
const addressIs = (address, bytes) =>
  address?.type === "scAddressTypeContract" && bytes.equals(address.contractId.value);
const hex = bytes => Buffer.from(bytes).toString('hex');
const success = (type) => type === "txSuccess" || type === "txFeeBumpInnerSuccess";
const from = Number(process.argv[2]);
const to = Number(process.argv[3]);
const path = process.argv[4];
if (!Number.isInteger(from) || !Number.isInteger(to) || from < 1 || to <= from || !path) {
  throw new Error("Usage: node scripts/market/scan-blend-window.mjs START_LEDGER END_LEDGER_EXCLUSIVE OUTPUT.ndjson");
}

function envelopeOperations(envelope) {
  if (envelope.type === 'envelopeTypeTx') return envelope.v1.tx.operations;
  if (envelope.type === 'envelopeTypeTxFeeBump') return envelope.feeBump.tx.innerTx.v1.tx.operations;
  return [];
}
function directRequests(envelope) {
  for (const {body} of envelopeOperations(envelope)) {
    if (body.type !== 'invokeHostFunction') continue;
    const fn=body.invokeHostFunctionOp.hostFunction;
    if (fn.type!=='hostFunctionTypeInvokeContract') continue;
    const call=fn.invokeContract;
    if (!addressIs(call.contractAddress,poolHash)) continue;
    const method=call.functionName.toString();
    if (!['submit','submit_with_allowance'].includes(method) || call.args.length<4) continue;
    const requests=scValToNative(call.args[3]);
    if (!Array.isArray(requests)) continue;
    const withdrawals=requests.filter(r=>r?.address===asset && (r.request_type===1 || r.request_type===3));
    if (withdrawals.length>0) return withdrawals.map(r=>({type:r.request_type,amount:String(r.amount)}));
  }
  return null;
}
function isTargetDiagnostic({event}) {
  return event.contractId && poolHash.equals(event.contractId.value);
}
function activity(meta) {
  const number=meta.ledgerHeader.header.ledgerSeq;
  const utc = closedAt(meta);
  const txCandidates=new Map();
  for(const phase of meta.txSet.value.phases) {
    const envelopes=phase.type==='v0Components'
      ? phase.value.flatMap(component=>component.value.txs)
      : phase.value.executionStages.flat(2);
    for(const envelope of envelopes) {
      const requests=directRequests(envelope);
      if (!requests) continue;
      const tx=TransactionBuilder.fromXDR(envelope,Networks.PUBLIC);
      txCandidates.set(hex(tx.hash()),requests);
    }
  }
  const records=[];
  let order=0;
  for(const processing of meta.txProcessing) {
    order+=1;
    const txHash=hex(processing.result.transactionHash.value);
    const status=processing.result.result.result.type;
    const pending=txCandidates.get(txHash);
    const txMeta=processing.txApplyProcessing.value;
    if(pending) {
      const diagnostics=(txMeta.diagnosticEvents??[]).filter(isTargetDiagnostic);
      const contractErrorCodes=[];
      for (const {event} of diagnostics) {
        const [topic,error]=event.body.value.topics;
        if (topic?.type==='scvSymbol' && topic.sym.toString()==='error' &&
            error?.type==='scvError' && error.error.type==='sceContract') {
          contractErrorCodes.push(error.error.contractCode);
        }
      }
      records.push({type:'direct-usdc-withdrawal',number,utc,order,txHash,status,requests:pending,contractErrorCodes:[...new Set(contractErrorCodes)]});
      txCandidates.delete(txHash);
    }
    if (!success(status)) continue;
    for(const operation of txMeta.operations) {
      for(const change of operation.changes) {
        if(change.type==='ledgerEntryRemoved') continue;
        const entry=change.value.data;
        if(entry.type!=='contractData') continue;
        const {contract,key,val}=entry.contractData;
        if (!addressIs(contract,assetHash) || key.type!=='scvVec') continue;
        const [kind,owner]=key.vec??[];
        if(kind?.type!=='scvSymbol' || kind.sym.toString()!=='Balance' ||
           owner?.type!=='scvAddress' || !addressIs(owner.address,poolHash)) continue;
        const state=scValToNative(val);
        if (typeof state?.amount==='bigint') {
          records.push({type:'pool-usdc-balance',number,utc,order,txHash,entryChange:change.type,amount:String(state.amount)});
        }
      }
    }
  }
  if (txCandidates.size) records.push({type:'unmatched',number,utc,txHashes:[...txCandidates.keys()]});
  return {number,utc,records};
}
async function retry(n) {
  let last;
  for(let attempt=1;attempt<=3;attempt++){
    try { return activity(await readArchivedLedger(n)); }
    catch(error){last=error; await new Promise(r=>setTimeout(r,attempt*750));}
  }
  return {number:n,error:String(last),url:ledgerArchiveUrl(n)};
}
await writeFile(path, "", { flag: "wx" });
let next=from;
let count=0;
const rate = 8;
let nextRequest=Date.now();
let counts={};
await Promise.all(Array.from({length:18},async()=>{
  while(next<to) {
    const n=next++;
    const time=Math.max(Date.now(),nextRequest);
    nextRequest=time+1000/rate;
    if(time>Date.now()) await new Promise(r=>setTimeout(r,time-Date.now()));
    const r=await retry(n);
    if(r.error || r.records.length) {
      await appendFile(path,JSON.stringify(r)+'\n');
      if(r.error) {
        counts.error=(counts.error??0)+1;
        if (counts.error<8) console.error(r);
      } else {
        for(const row of r.records) {
          const key=['direct-usdc-withdrawal'].includes(row.type)?row.status:row.type;
          counts[key]=(counts[key]??0)+1;
          if(row.status?.includes('Failed') || row.status==='txFailed') console.log('Failure',row);
        }
      }
    }
    if(++count%150===0) console.log(`${count}/${to-from}`,counts);
  }
}));
console.log('complete', count, counts);
if (counts.error || counts.unmatched) process.exitCode = 1;
