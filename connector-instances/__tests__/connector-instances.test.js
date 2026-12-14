/*
 * Copyright (c) 2026 xiayu
 * Contact: 126240622+xiayu1987@users.noreply.github.com
 * SPDX-License-Identifier: MIT
 */
import test from "node:test";
import assert from "node:assert/strict";
import { BUILTIN_CONNECTOR_INSTANCES } from "../src/index.js";
import { generateKeyPairSync } from "node:crypto";
import {
  normalizeConnectorParameters,
  projectConnectorInstanceDefinition,
} from "@noobot/connector-protocol";
import * as definitions from "../src/definitions.js";

test("MySQL trusted public key uses the catalog parameter and form projection contract", () => {
  const { publicKey } = generateKeyPairSync("rsa", {
    modulusLength: 2048,
    publicKeyEncoding: { type: "spki", format: "pem" },
    privateKeyEncoding: { type: "pkcs8", format: "pem" },
  });
  const definition = projectConnectorInstanceDefinition(definitions.MYSQL_DEFINITION);
  const field = definition.fields.find((item) => item.name === "serverPublicKey");
  assert.equal(field.kind, "multiline");
  assert.equal(field.required, false);
  assert.equal(field.secret, false);
  const parameters = {
    host: "127.0.0.1",
    username: "reader",
    password: "synthetic-test-password",
    database: "test_db",
  };
  assert.equal(
    Object.hasOwn(
      normalizeConnectorParameters(definitions.MYSQL_DEFINITION, parameters),
      "serverPublicKey",
    ),
    false,
  );
  const normalized = normalizeConnectorParameters(definitions.MYSQL_DEFINITION, {
    ...parameters,
    serverPublicKey: publicKey,
    allowPublicKeyRetrieval: true,
  });
  assert.equal(normalized.serverPublicKey, publicKey.trim());
  assert.equal(Object.hasOwn(normalized, "allowPublicKeyRetrieval"), false);
});

test("built-in connector instances have unique definitions and complete lifecycle methods", () => {
  assert.deepEqual(
    new Set(BUILTIN_CONNECTOR_INSTANCES.map((item) => item.definition)),
    new Set(Object.values(definitions)),
  );
  assert.equal(
    new Set(BUILTIN_CONNECTOR_INSTANCES.map((item) => item.definition.instanceType)).size,
    BUILTIN_CONNECTOR_INSTANCES.length,
  );
  for (const instance of BUILTIN_CONNECTOR_INSTANCES) {
    assert.ok(instance.definition.operations.length > 0);
    for (const method of ["create", "health", "access", "dispose"]) {
      assert.equal(typeof instance[method], "function");
    }
  }
});
