import { test } from "@playwright/test";
import { runPresentationDeltaUtilityTests } from "@/lib/presentation-delta.test";
import { runPresentationChainUtilityTests } from "@/lib/presentation-slide-chain.test";

test("presentation deltas reconstruct diagrams and apply operations in order", () => {
  runPresentationDeltaUtilityTests();
});

test("presentation slide migration preserves each slide in both directions", () => {
  runPresentationChainUtilityTests();
});
