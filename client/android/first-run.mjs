/*
 * Copyright (c) 2026 xiayu
 * Contact: 126240622+xiayu1987@users.noreply.github.com
 * SPDX-License-Identifier: MIT
 */
import { isObjectLike } from "@noobot/shared/value";
import { sortModelsByReleaseDate } from "@noobot/model-protocol";
import fs from "node:fs";
import path from "@noobot/path-resolver";
import http from "node:http";
import { randomUUID } from "node:crypto";
import { once } from "node:events";
import {
  createClientModelOptions,
  applyPrimaryModelReferencesToConfigFile,
  collectConfigTemplateKeys,
  listBuiltinConfigParams,
  synchronizeConfigParamsDocument,
} from "@noobot/agent-config-protocol";

function publish(file, data) {
  const tmp = `${file}.${randomUUID()}.tmp`;
  try {
    fs.writeFileSync(tmp, data, { mode: 0o600, flag: "wx" });
    fs.renameSync(tmp, file);
  } catch (error) {
    fs.rmSync(tmp, { force: true });
    throw error;
  }
}

function present(file) {
  return fs.statSync(file, { throwIfNoEntry: false }) !== undefined;
}

function clearCommittedJournal(journal) {
  try {
    fs.unlinkSync(journal);
  } catch (error) {
    console.error("Android setup committed, journal cleanup pending next launch", error.code);
  }
}

function recoverSetup(journal, params, config) {
  if (!present(journal)) return;
  if (present(config)) return clearCommittedJournal(journal);
  const previous = JSON.parse(fs.readFileSync(journal, "utf8"));
  if (previous === null) fs.rmSync(params, { force: true });
  else publish(params, previous);
  fs.unlinkSync(journal);
}

function allowedModels(template, builtins) {
  const options = createClientModelOptions(template.providers, "conversation");
  return sortModelsByReleaseDate(options).flatMap((option) => {
    const { alias } = option;
    const provider = template.providers[alias];
    const keys = Array.from(collectConfigTemplateKeys(provider.api_key));
    const addresses = Array.from(collectConfigTemplateKeys(provider.base_url));
    if (keys.length !== 1 || addresses.length !== 1 || keys[0] === addresses[0]) return [];
    const [key] = keys;
    const [address] = addresses;
    const url = builtins.find((item) => item.key === address)?.defaultValue;
    const choice = { ...option, url: typeof url === "string" ? url : "" };
    return [{ alias, key, address, choice }];
  });
}

export async function firstRun(root, loadTemplate, notifySetup) {
  const config = path.join(root, "global.config.json");
  const workspace = path.join(root, "workspace");
  const params = path.join(workspace, "config-params.json");
  const journal = path.join(root, ".setup-rollback");
  recoverSetup(journal, params, config);
  if (present(config) || (present(workspace) && fs.readdirSync(workspace).length)) return config;
  const template = loadTemplate();
  const builtins = listBuiltinConfigParams();
  const models = allowedModels(template, builtins);
  if (!models.length) throw new Error("No configurable conversation models");
  const nonce = randomUUID();
  const setup = JSON.stringify({
    models: models.map(({ choice }) => choice),
    selected: template.default_provider,
    nonce,
  });
  let done = false;
  const server = http.createServer();
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  const host = `127.0.0.1:${server.address().port}`;
  const origin = `http://${host}`;

  await new Promise((resolve, reject) => {
    server.on("request", async (req, res) => {
      const reply = (status) => {
        res.writeHead(status, { "Cache-Control": "no-store" });
        res.end();
      };
      if (
        req.method !== "POST" ||
        req.url !== "/setup" ||
        req.headers.host !== host ||
        req.headers.origin !== origin ||
        req.headers["x-setup"] !== nonce
      )
        return reply(403);
      let body;
      try {
        if (!(Number(req.headers["content-length"]) <= 16384)) return reply(413);
        let raw = "";
        for await (const chunk of req.setEncoding("utf8")) raw += chunk;
        body = JSON.parse(raw);
        if (!body || !isObjectLike(body)) return reply(400);
      } catch {
        return reply(400);
      }
      const values = setupFields(body, models);
      if (!values) return reply(400);
      const { user, code, language, model, key, address } = values;
      if (done) return reply(409);
      try {
        if (present(config)) return reply(409);
        const next = structuredClone(template);
        next.workspace_root = workspace;

        next.security.execution_isolation.mode = "host";
        Object.assign(next.super_admin, { user_id: user, connect_code: code });
        next.preferences = { ...next.preferences, language };
        applyPrimaryModelReferencesToConfigFile(next, model.alias);
        fs.mkdirSync(next.workspace_root, { recursive: true });
        const previous = present(params) ? fs.readFileSync(params, "utf8") : null;
        const document = previous === null ? {} : JSON.parse(previous);
        const catalog = synchronizeConfigParamsDocument({
          document,
          keys: [...collectConfigTemplateKeys(next), ...builtins.map((item) => item.key)],
        });
        catalog.values[model.key] = key;
        catalog.values[model.address] = address;
        publish(journal, JSON.stringify(previous));
        publish(params, JSON.stringify(catalog));
        publish(config, JSON.stringify(next));
      } catch (error) {
        console.error("Android setup failed", error.code ?? error.name);
        try {
          recoverSetup(journal, params, config);
        } catch (failure) {
          done = true;
          reject(failure);
        }
        return reply(500);
      }
      done = true;
      clearCommittedJournal(journal);
      reply(204);
      resolve();
    });
    publish(path.join(root, "ready"), `${origin}/\nsetup:${setup}`);
    notifySetup();
  }).finally(() => {
    server.close();
    fs.rmSync(path.join(root, "ready"), { force: true });
  });
  return config;
}

export function androidProfile(config) {
  const userId = config?.superAdmin?.userId;
  const connectCode = config?.superAdmin?.connectCode;
  if (!validAccount(userId, connectCode))
    throw new Error("Invalid Android administrator configuration");
  return { userId, connectCode };
}

function validAccount(user, code) {
  return (
    typeof user === "string" &&
    /^[a-zA-Z0-9_-]{1,64}$/.test(user) &&
    typeof code === "string" &&
    code.trim().length > 0 &&
    code.trim() !== "change-your-connect-code"
  );
}

function setupFields(body, models) {
  const field = (name) => (typeof body[name] === "string" ? body[name].trim() : "");
  const user = field("user"),
    code = field("code"),
    language = field("language");
  const model = models.find((item) => item.alias === field("model"));
  const key = field("key"),
    address = field("address");
  if (
    !validAccount(user, code) ||
    user === "admin" ||
    !["zh-CN", "en-US"].includes(language) ||
    !model ||
    !key
  )
    return null;
  try {
    const url = new URL(address);
    if (!["http:", "https:"].includes(url.protocol) || url.username || url.password) return null;
  } catch {
    return null;
  }
  return { user, code, language, model, key, address };
}
