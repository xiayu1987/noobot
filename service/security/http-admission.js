/*
 * Copyright (c) 2026 xiayu
 * Contact: 126240622+xiayu1987@users.noreply.github.com
 * SPDX-License-Identifier: MIT
 */
import { QUANTITY_THRESHOLDS } from "@noobot/shared/quantity-thresholds";
import { TIME_THRESHOLDS } from "@noobot/shared/time-thresholds";
import { ipKeyGenerator } from "express-rate-limit";
import { text } from "@noobot/shared/value";

function resolveHttpAdmissionPolicies() {
  const windowMs = TIME_THRESHOLDS.service.httpAdmissionWindowMs;
  return Object.freeze({
    connection: Object.freeze({ limit: QUANTITY_THRESHOLDS.service.httpConnectionLimit, windowMs }),
    mutation: Object.freeze({ limit: QUANTITY_THRESHOLDS.service.httpMutationLimit, windowMs }),
    read: Object.freeze({ limit: QUANTITY_THRESHOLDS.service.httpReadLimit, windowMs }),
  });
}

const SESSION_DISPLAY_REQUEST_PATH =
  /^\/internal\/session\/[^/]+\/[^/]+\/(detail-start|display-page|display-resources|message-content-page|artifact-page|display-artifact-page)\/?$/iu;
const SNAPSHOT_RELEASE_PAGES = new Set(["display-page", "artifact-page", "display-artifact-page"]);

function requestClass(req = {}) {
  if (req.path === "/health") return "exempt";
  if (req.path === "/internal/connect") return "connection";
  const method = String(req.method || "GET").toUpperCase();
  if (["GET", "HEAD", "OPTIONS"].includes(method)) return "read";
  if (method === "POST" || method === "DELETE") {
    const page = SESSION_DISPLAY_REQUEST_PATH.exec(req.path)?.[1];
    if (page && (method === "POST" || SNAPSHOT_RELEASE_PAGES.has(page.toLowerCase()))) {
      return "read";
    }
  }
  return "mutation";
}

export function createHttpAdmissionOptions({
  resolveAuthByApiKey = () => null,
  policies = resolveHttpAdmissionPolicies(),
} = {}) {
  const windowDurations = new Set(Object.values(policies).map((policy) => policy.windowMs));
  if (windowDurations.size !== 1) {
    throw new Error("HTTP admission classes must use one shared fixed-window duration");
  }

  function identityFor(req, category) {
    const address = String(req.ip || req.socket?.remoteAddress || "unknown").trim();
    const networkIdentity = address === "unknown" ? address : ipKeyGenerator(address);
    if (category === "connection") return `network:${networkIdentity}`;
    const auth = resolveAuthByApiKey(req);
    if (auth) req.auth = auth;
    const userId = text(auth?.userId);
    return userId ? `user:${userId}` : `network:${networkIdentity}`;
  }

  return Object.freeze({
    windowMs: [...windowDurations][0],
    limit(req) {
      const category = requestClass(req);
      const policy = policies[category];
      if (!policy) throw new Error(`HTTP admission policy is missing for ${category}`);
      return policy.limit;
    },
    keyGenerator(req) {
      const category = requestClass(req);
      return `${category}:${identityFor(req, category)}`;
    },
    skip: (req) => requestClass(req) === "exempt",
    standardHeaders: "draft-8",
    legacyHeaders: false,
    handler(_req, res) {
      const retryAfterSeconds = Number(res.getHeader("Retry-After") || 1);
      res.status(429).json({ ok: false, error: "rate_limit_exceeded", retryAfterSeconds });
    },
  });
}
