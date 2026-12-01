/*
 * Copyright (c) 2026 xiayu
 * Contact: 126240622+xiayu1987@users.noreply.github.com
 * SPDX-License-Identifier: MIT
 */
import { dedupeTextList } from "@noobot/memory-protocol/text";
import { buildDailyExperiencePrompt } from "../prompts/builders.js";
import { appendParseErrorLog } from "../parsers/error-logger.js";
import {
  normalizeDomainSummaryOutput,
  parseDailyExperienceOutput,
} from "@noobot/memory-protocol/experience/summary-output";
import { appendDailyDomainResults } from "./daily/appender.js";
import { saveWeeklyDomainSummary } from "./weekly/saver.js";
import { runWeeklySummaryIfNeeded } from "./weekly/runner.js";
import { saveMonthlyDomainSummary } from "./monthly/saver.js";
import { runMonthlySummaryIfNeeded } from "./monthly/runner.js";
import { mergeStageDocumentsByDomain } from "./stage-documents.js";
import { saveYearlyDomainSummary } from "./yearly/saver.js";
import { runYearlySummaryIfNeeded } from "./yearly/runner.js";
import { readExperienceFields } from "./fields-reader.js";
import {
  readExperienceModel as readExperienceModelFile,
  writeExperienceModel as writeExperienceModelFile,
  upsertExperienceModelEntries as upsertExperienceModelEntriesInMemory,
} from "./model/index.js";
import {
  normalizeExperienceMetadata,
  parseExperienceMetadataText,
  renderExperienceMetadataText,
} from "@noobot/memory-protocol/experience/metadata";
import { text } from "@noobot/shared/value";

export class ExperienceManager {
  constructor(storage) {
    this.storage = storage;
  }

  async readMetadata(basePath) {
    const metadataPath = this.storage.experienceMetadataPath(basePath);
    if (!(await this.storage.fileExists(metadataPath))) return normalizeExperienceMetadata(null);
    return parseExperienceMetadataText(await this.storage.readText(metadataPath, ""));
  }

  async writeMetadata(basePath, metadata = null) {
    const metadataPath = this.storage.experienceMetadataPath(basePath);
    await this.storage.ensureDir(this.storage.experienceDir(basePath));
    await this.storage.writeText(metadataPath, renderExperienceMetadataText(metadata));
  }

  async appendParseErrorLog({
    basePath = "",
    stage = "",
    rawContent = "",
    candidate = "",
    error = "",
  } = {}) {
    await appendParseErrorLog({
      storage: this.storage,
      basePath,
      stage,
      rawContent,
      candidate,
      error,
    });
  }

  async readExperienceFields(basePath = "", locale) {
    const { fields, fieldsError } = await readExperienceFields(this.storage, basePath, locale);
    if (fieldsError) {
      await this.appendParseErrorLog({
        basePath,
        stage: "experience_fields",
        rawContent: "",
        error: `experience fields invalid, using builtin fields: ${fieldsError.message}`,
      });
    }
    return fields;
  }

  async parseDaily(rawContent, { basePath = "", fields } = {}) {
    const diagnostics = [];
    const results = parseDailyExperienceOutput(rawContent, {
      fields,
      onParseError: (payload) => diagnostics.push(payload),
    });
    for (const payload of diagnostics) await this.appendParseErrorLog({ basePath, ...payload });
    return results;
  }

  async normalizeDomainSummary(
    schemaKey,
    rawContent,
    fallbackDomainName = "",
    { basePath = "", fields } = {},
  ) {
    const diagnostics = [];
    const result = normalizeDomainSummaryOutput({
      schemaKey,
      rawContent,
      fallbackDomainName,
      fields,
      onParseError: (payload) => diagnostics.push(payload),
    });
    for (const payload of diagnostics) await this.appendParseErrorLog({ basePath, ...payload });
    return result;
  }

  async mergeStageDocuments(stage, periodDir, periodKeys) {
    return mergeStageDocumentsByDomain({ storage: this.storage, stage, periodDir, periodKeys });
  }

  async listDateDirs(basePath = "") {
    const lessonsDir = this.storage.dailySummaryDir(basePath);
    const entries = await this.storage.safeReadDirEntries(lessonsDir);
    return entries
      .filter((entry) => entry.isDirectory())
      .map((entry) => text(entry.name))
      .filter((key) => /^\d{4}-\d{2}-\d{2}$/.test(key))
      .sort();
  }

  async listWeekDirs(basePath = "") {
    const weeklyDir = this.storage.weeklySummaryDir(basePath);
    const entries = await this.storage.safeReadDirEntries(weeklyDir);
    return entries
      .filter((entry) => entry.isDirectory())
      .map((entry) => text(entry.name))
      .filter((key) => /^\d{4}-W\d{2}$/.test(key))
      .sort();
  }

  async listMonthDirs(basePath = "") {
    const monthlyDir = this.storage.monthlySummaryDir(basePath);
    const entries = await this.storage.safeReadDirEntries(monthlyDir);
    return entries
      .filter((entry) => entry.isDirectory())
      .map((entry) => text(entry.name))
      .filter((key) => /^\d{4}-\d{2}$/.test(key))
      .sort();
  }

  async readExperienceModel(basePath = "") {
    return readExperienceModelFile(this.storage, basePath);
  }

  async upsertExperienceModelEntries(basePath = "", entries = []) {
    const model = await this.readExperienceModel(basePath);
    const { changed, model: nextModel } = upsertExperienceModelEntriesInMemory(model, entries);
    if (!changed) return false;
    return writeExperienceModelFile(this.storage, basePath, nextModel);
  }

  async collectKnownDomainNames(basePath = "") {
    const model = await this.readExperienceModel(basePath);
    const modelDomains = Object.keys(model || {});
    const metadata = await this.readMetadata(basePath);
    return dedupeTextList([...modelDomains, ...(metadata?.domainNames || [])]);
  }

  async appendDailyDomainResults({
    basePath = "",
    results = [],
    createdAt = "",
    fields,
    locale,
  } = {}) {
    return appendDailyDomainResults({
      storage: this.storage,
      readMetadata: (bp) => this.readMetadata(bp),
      writeMetadata: (bp, metadata) => this.writeMetadata(bp, metadata),
      basePath,
      results,
      createdAt,
      fields,
      locale,
    });
  }

  async saveWeeklyDomainSummary(params = {}) {
    return saveWeeklyDomainSummary({
      storage: this.storage,
      ...params,
    });
  }

  async runWeeklySummaryIfNeeded({
    basePath = "",
    invokeModel = null,
    promptI18n = {},
    abortSignal,
    locale,
  } = {}) {
    const fields = await this.readExperienceFields(basePath, locale);
    return runWeeklySummaryIfNeeded({
      storage: this.storage,
      invokeModel,
      promptI18n,
      fields,
      abortSignal,
      basePath,
      listDateDirs: (bp) => this.listDateDirs(bp),
      mergeDomainText: (bp, dateKeys) =>
        this.mergeStageDocuments("daily", this.storage.dailySummaryDir(bp), dateKeys),
      normalizeWeeklySummary: (raw, fallback, options) =>
        this.normalizeDomainSummary("weekly", raw, fallback, { ...options, fields }),
      saveWeeklySummary: (params) => this.saveWeeklyDomainSummary({ ...params, fields, locale }),
      readMetadata: (bp) => this.readMetadata(bp),
      writeMetadata: (bp, metadata) => this.writeMetadata(bp, metadata),
      readExperienceModel: (bp) => this.readExperienceModel(bp),
      upsertModelEntries: (bp, entries) => this.upsertExperienceModelEntries(bp, entries),
    });
  }

  async saveMonthlyDomainSummary(params = {}) {
    return saveMonthlyDomainSummary({
      storage: this.storage,
      ...params,
    });
  }

  async runMonthlySummaryIfNeeded({
    basePath = "",
    invokeModel = null,
    promptI18n = {},
    abortSignal,
    locale,
  } = {}) {
    const fields = await this.readExperienceFields(basePath, locale);
    return runMonthlySummaryIfNeeded({
      storage: this.storage,
      invokeModel,
      promptI18n,
      fields,
      abortSignal,
      basePath,
      listWeekDirs: (bp) => this.listWeekDirs(bp),
      mergeDomainText: (bp, weekKeys) =>
        this.mergeStageDocuments("weekly", this.storage.weeklySummaryDir(bp), weekKeys),
      normalizeMonthlySummary: (raw, fallback, options) =>
        this.normalizeDomainSummary("monthly", raw, fallback, { ...options, fields }),
      saveMonthlySummary: (params) => this.saveMonthlyDomainSummary({ ...params, fields, locale }),
      readExperienceModel: (bp) => this.readExperienceModel(bp),
      upsertModelEntries: (bp, entries) => this.upsertExperienceModelEntries(bp, entries),
    });
  }

  async saveYearlyDomainSummary(params = {}) {
    return saveYearlyDomainSummary({
      storage: this.storage,
      ...params,
    });
  }

  async runYearlySummaryIfNeeded({
    basePath = "",
    invokeModel = null,
    promptI18n = {},
    abortSignal,
    locale,
  } = {}) {
    const fields = await this.readExperienceFields(basePath, locale);
    return runYearlySummaryIfNeeded({
      storage: this.storage,
      invokeModel,
      promptI18n,
      fields,
      abortSignal,
      basePath,
      listMonthDirs: (bp) => this.listMonthDirs(bp),
      mergeDomainText: (bp, monthKeys) =>
        this.mergeStageDocuments("monthly", this.storage.monthlySummaryDir(bp), monthKeys),
      normalizeYearlySummary: (raw, fallback, options) =>
        this.normalizeDomainSummary("yearly", raw, fallback, { ...options, fields }),
      saveYearlySummary: (params) => this.saveYearlyDomainSummary({ ...params, fields, locale }),
      readExperienceModel: (bp) => this.readExperienceModel(bp),
      upsertModelEntries: (bp, entries) => this.upsertExperienceModelEntries(bp, entries),
    });
  }

  async runDaily({
    basePath = "",
    invokeModel = null,
    promptI18n = {},
    promptPayload = [],
    createdAt = "",
    locale,
  } = {}) {
    if (typeof invokeModel !== "function") return false;
    const knownDomainNames = await this.collectKnownDomainNames(basePath);
    const fields = await this.readExperienceFields(basePath, locale);
    const lessonPrompt = buildDailyExperiencePrompt({
      promptI18n,
      fields,
      knownDomainText: dedupeTextList(knownDomainNames).join(", "),
      shortMemoryItems: promptPayload,
    });
    const output = await invokeModel({
      prompt: lessonPrompt,
      flow: "memory.experience.daily",
      purpose: "memory_experience_daily",
    });
    const normalizedResults = await this.parseDaily(output.text, { basePath, fields });
    const modelEntries = normalizedResults.map((item) => ({
      domain: item?.domain,
    }));
    if (modelEntries.length) {
      await this.upsertExperienceModelEntries(basePath, modelEntries);
    }
    return this.appendDailyDomainResults({
      basePath,
      results: normalizedResults,
      createdAt,
      fields,
      locale,
    });
  }
}
