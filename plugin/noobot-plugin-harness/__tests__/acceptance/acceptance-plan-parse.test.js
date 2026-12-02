/*
 * Copyright (c) 2026 xiayu
 * Contact: 126240622+xiayu1987@users.noreply.github.com
 * SPDX-License-Identifier: MIT
 */
import test from "node:test";
import assert from "node:assert/strict";

import { buildAcceptanceReport } from "../../src/capabilities/handlers/acceptance/report-builder.js";
import { buildPlanChecklistSystemContent } from "../../src/capabilities/handlers/shared/plan/checklist-context.js";
import {
  applyPhaseAcceptanceReportToPlanStatus,
  resolvePlanAcceptanceForChecklistItem,
} from "../../src/capabilities/handlers/shared/plan/acceptance-status.js";
import { createChecklistItem } from "../../src/capabilities/handlers/shared/checklist-utils.js";
import { appendPhaseAcceptanceReport } from "../../src/capabilities/handlers/acceptance/validation-runner-prompts.js";

test("acceptance report checklist includes first-level sub plans from planText", () => {
  const report = buildAcceptanceReport({
    bucket: {
      planAcceptanceStatusByPlanId: {},
      planText: ["1. 主计划一", "1.1 子计划一", "1.2 子计划二", "2. 主计划二"].join("\n"),
    },
    state: { locale: "zh-CN", signals: {} },
  });
  assert.equal("taskChecklist" in report, false);
  assert.equal("planText" in report.plan, false);
  const checklist = report.finalPlanChecklist;
  assert.equal(checklist.length, 4);
  assert.deepEqual(checklist[0], {
    ...createChecklistItem({ mainId: 1, task: "主计划一" }),
    status: "pending",
    statusSource: "signal",
    planAcceptance: undefined,
    modelAcceptance: undefined,
  });
  assert.equal(checklist[0].index, "1");
  assert.equal(checklist[1].index, "1.1");
  assert.equal(checklist[1].isMainStep, false);
  assert.equal(checklist[1].mainStepIndex, 1);
  assert.equal(checklist[2].index, "1.2");
  assert.equal(checklist[3].index, "2");
});

test("summary checklist context preserves complete plan sub-plans from planText", () => {
  const content = buildPlanChecklistSystemContent({
    locale: "zh-CN",
    planText: ["1. 主计划一", "1.1 子计划一", "2. 主计划二", "2.1 子计划二一"].join("\n"),
    bucket: { planAcceptanceStatusByPlanId: {} },
  });
  assert.match(String(content), /当前完整计划清单/);
  assert.match(String(content), /^1\.1 子计划一/m);
  assert.match(String(content), /^2\.1 子计划二一/m);
});

test("plan checklist context includes planning-model current task goal from bucket", () => {
  const content = buildPlanChecklistSystemContent({
    locale: "zh-CN",
    planText: "1. 分析需求\n1.1 梳理约束",
    bucket: { planAcceptanceStatusByPlanId: {}, currentTaskGoal: "计划模型提炼的当前任务目标" },
  });
  assert.match(String(content), /当前任务目标/);
  assert.match(String(content), /计划模型提炼的当前任务目标/);
  assert.match(String(content), /任务清单/);
  assert.match(String(content), /^1\.1 梳理约束/m);
});

test("phase acceptance status is written back to complete plan checklist context", () => {
  const bucket = {
    planAcceptanceStatusByPlanId: {},
    planText: ["1. 主计划一", "1.1 子计划一", "2. 主计划二"].join("\n"),
  };
  const reportEntry = {
    type: "phase",
    acceptedAt: "2026-01-01T00:00:00.000Z",
    planText: bucket.planText,
    content: "UPDATE A1 plan=1 status=pass risk=low evidence=done [通过]",
  };
  bucket.phaseAcceptanceReports = [reportEntry];
  const applied = applyPhaseAcceptanceReportToPlanStatus(bucket, reportEntry);
  assert.equal(applied.applied, true);

  const content = buildPlanChecklistSystemContent({
    locale: "zh-CN",
    planText: bucket.planText,
    bucket,
  });
  assert.match(String(content), /^1\. 主计划一 \[acceptance:completed, source:phase_acceptance\]/m);

  const report = buildAcceptanceReport({ bucket, state: { locale: "zh-CN", signals: {} } });
  assert.equal(report.finalPlanChecklist[0].status, "completed");
  assert.equal(report.finalPlanChecklist[0].statusSource, "plan_acceptance_status");
});

test("sub-plan acceptance resolves its parent only through mainStepIndex", () => {
  const bucket = { planAcceptanceStatusByPlanId: { 1: { planId: "1", status: "pass" } } };
  const item = createChecklistItem({ mainId: 1, subIndex: 7, task: "子计划" });
  assert.deepEqual(item, { index: "1.7", mainStepIndex: 1, isMainStep: false, task: "子计划" });
  assert.equal(resolvePlanAcceptanceForChecklistItem(bucket, item)?.status, "pass");
  assert.equal(
    resolvePlanAcceptanceForChecklistItem(bucket, {
      index: "1.7",
      isMainStep: false,
      parentIndex: 1,
    }),
    null,
  );
  assert.equal(resolvePlanAcceptanceForChecklistItem(bucket, { id: "1", isMainStep: true }), null);
});

test("sub-plan 1.10 keeps its own planId and never collides with 1.1", () => {
  const planText = ["1. 主计划一", "1.1 子计划一", "1.10 子计划十"].join("\n");
  const bucket = {
    planText,
    planAcceptanceStatusByPlanId: { "1.10": { planId: "1.10", status: "pass" } },
  };
  const report = buildAcceptanceReport({ bucket, state: { locale: "zh-CN", signals: {} } });
  const sub1 = report.finalPlanChecklist.find((item) => item.index === "1.1");
  const sub10 = report.finalPlanChecklist.find((item) => item.index === "1.10");
  assert.equal(sub1.index, "1.1");
  assert.equal(sub10.index, "1.10");
  assert.equal(sub1.status, "pending");
  assert.equal(sub10.status, "completed");
  assert.equal(sub10.statusSource, "plan_acceptance_status");
});

test("plan acceptance status reader rejects a bucket without a plain status map", () => {
  assert.throws(
    () => resolvePlanAcceptanceForChecklistItem({}, { index: "1" }),
    /planAcceptanceStatusByPlanId must be a plain object/,
  );
});

test("plan checklist reads the current task goal only from the bucket", () => {
  const content = buildPlanChecklistSystemContent({
    planText: "1. 第一步",
    bucket: { planAcceptanceStatusByPlanId: {} },
    currentTaskGoal: "调用方传入的目标",
  });
  assert.equal(content.includes("调用方传入的目标"), false);
  assert.throws(() => buildPlanChecklistSystemContent({ planText: "1. 第一步" }), TypeError);
});

test("phase status projection uses the report snapshot and preserves distinct sub-plan IDs", () => {
  const bucket = {
    planText: "1. Changed plan",
    planAcceptanceStatusByPlanId: {
      1.1: { planContent: "Old content", status: "fail" },
    },
  };
  const report = {
    acceptedAt: "2026-01-01T00:00:00.000Z",
    planText: "1. Snapshot plan\n1.1 First child\n1.10 Tenth child\n2. Second plan",
    content: [
      "UPDATE A1 plan=1.1 status=pass risk=low evidence=first [Done]",
      "UPDATE A2 plan=1.10 status=warn risk=medium evidence=tenth [Review]",
      "UPDATE A3 plan=2 status=fail risk=high evidence=second [Pending]",
    ].join("\n"),
  };
  assert.deepEqual(applyPhaseAcceptanceReportToPlanStatus(bucket, report), {
    applied: true,
    count: 3,
  });
  const map = bucket.planAcceptanceStatusByPlanId;
  assert.equal(map["1.1"].planContent, "First child");
  assert.equal(map["1.1"].taskStatus, "completed");
  assert.equal(map["1.10"].planContent, "Tenth child");
  assert.equal(map["1.10"].taskStatus, "in_progress");
  assert.equal(map["2"].planContent, "Second plan");
  assert.equal(map["2"].taskStatus, "pending");
  assert.equal(map["1.1"].acceptedAt, report.acceptedAt);
});

test("phase status projection rejects missing report facts without reading current plan or old status", () => {
  const bucket = {
    planText: "1. Current plan",
    planAcceptanceStatusByPlanId: { 1: { status: "fail", planContent: "Old plan" } },
  };
  const before = structuredClone(bucket);
  const report = {
    acceptedAt: "2026-01-01T00:00:00.000Z",
    planText: "1. Snapshot plan",
    content: "UPDATE A1 plan=1 status=pass risk=low evidence=done [Done]",
  };
  assert.throws(
    () => applyPhaseAcceptanceReportToPlanStatus(bucket, { ...report, planText: undefined }),
    /report planText must be a string/,
  );
  assert.throws(
    () => applyPhaseAcceptanceReportToPlanStatus(bucket, { ...report, acceptedAt: "" }),
    /report acceptedAt must be a non-empty string/,
  );
  assert.throws(
    () => applyPhaseAcceptanceReportToPlanStatus(bucket, { ...report, planText: "" }),
    /references unknown plan 1/,
  );
  assert.deepEqual(bucket, before);
});

test("unknown phase plan IDs fail before any status or report is written", () => {
  const bucket = {
    planText: "1. Current plan",
    planAcceptanceStatusByPlanId: { 1: { status: "fail" } },
    phaseAcceptanceReports: [],
    lastPhaseAcceptanceReport: null,
  };
  const before = structuredClone(bucket);
  assert.throws(
    () =>
      appendPhaseAcceptanceReport(
        bucket,
        [
          "UPDATE A1 plan=1 status=pass risk=low evidence=done [Done]",
          "UPDATE A2 plan=2 status=pass risk=low evidence=unknown [Done]",
        ].join("\n"),
      ),
    /references unknown plan 2/,
  );
  assert.deepEqual(bucket, before);
});
