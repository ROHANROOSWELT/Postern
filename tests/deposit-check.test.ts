import { describe, expect, it } from "vitest";
import {
  checkMainnetDeposit,
  explainBlendRefusal,
  isStellarAddress,
} from "../src/adapters/mainnet-blend.js";

const LENDER = "GAAZI4TCR3TY5OJHCTJC2A4QSY6CJWJH5IAJTGKIN2ER7LBNVKOCCWN7";
const POOL = "CBAKAZUEJBAFA2DCGBRS2WKJT3FNIMJBHTFL76AY7XMAVEINQNNIQWAO";

describe("Mainnet deposit check", () => {
  it("accepts account and contract addresses only", () => {
    expect(isStellarAddress(LENDER)).toBe(true);
    expect(isStellarAddress(POOL)).toBe(true);
    expect(isStellarAddress(LENDER.slice(0, -1))).toBe(false);
    expect(isStellarAddress(`${LENDER.slice(0, -1)}A`)).toBe(false);
    expect(isStellarAddress("")).toBe(false);
  });

  it("rejects a bad address before any network call", async () => {
    await expect(checkMainnetDeposit("not-an-address")).rejects.toThrow(/G or C/u);
  });

  it("explains Blend's refusals and names codes it does not know", () => {
    const error = (code: number) => `HostError: Error(Contract, #${code})\nEvent log`;
    expect(explainBlendRefusal(error(1207))).toMatch(/utilization limit/u);
    expect(explainBlendRefusal(error(1205))).toMatch(/loan/u);
    expect(explainBlendRefusal(error(1206))).toMatch(/status/u);
    expect(explainBlendRefusal(error(10))).toMatch(/enough cash/u);
    expect(explainBlendRefusal(error(4242))).toBe("Blend refused with error #4242.");
    expect(explainBlendRefusal("HostError: something else")).toBe("Blend refused the withdrawal.");
  });
});
