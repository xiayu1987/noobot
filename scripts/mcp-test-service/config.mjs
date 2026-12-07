/*
 * Copyright (c) 2026 xiayu
 * Contact: 126240622+xiayu1987@users.noreply.github.com
 * SPDX-License-Identifier: MIT
 */
export const MCP_TEST_SERVICE = Object.freeze({
  name: "e2e_mcp",
  port: 8080,
  hostname: "noobot-mcp-test",
  path: "/mcp",
});

export const WEATHER_FIXTURE_PATH = "/fixtures/weather";

export const DOCKER_TEST_SERVICE_ORIGIN = `http://${MCP_TEST_SERVICE.hostname}:${MCP_TEST_SERVICE.port}`;

export function protocolTestServiceConfig(weather, origin) {
  const { name, path } = MCP_TEST_SERVICE;
  return {
    mcp_servers: {
      [name]: {
        type: "streamableHttp",
        name,
        description: "MCP protocol test service",
        prompt: "Use echo to return the supplied text unchanged.",
        isActive: true,
        baseUrl: new URL(path, origin).href,
        headers: {},
      },
    },
    services: {
      weather_service: {
        ...weather,
        endpoints: {
          get_weather: {
            ...weather.endpoints.get_weather,
            url: new URL(WEATHER_FIXTURE_PATH, origin).href,
          },
        },
      },
    },
  };
}
